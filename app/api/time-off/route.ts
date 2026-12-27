import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyPrivyToken } from '@/lib/auth/privy-verify';
import { rateLimit, tooMany } from '@/lib/security/http';
import { kickDispatcher } from '@/lib/automations/kick';
import { daysText, leaveMail as mail, leaveSpan as span, requestLeave } from '@/lib/time/leave-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/time-off — HR → Time & leave (0136).
 *
 *   { action: 'request', workspaceId, data: { type_id, start_date, end_date, half_start, half_end, note, user?, force? } }
 *   { action: 'decide',  id, status: 'approved' | 'rejected', note }
 *   { action: 'cancel',  id }
 *
 * A route rather than three lines in /api/rpc's ALLOWED because each of these
 * tells someone: a request emails the owners/admins, a decision emails the
 * person, an admin withdrawing somebody's leave emails them. Every rule —
 * who may approve, the allowance, overlaps — is in SQL against the VERIFIED
 * Privy id. Email is best-effort: no RESEND_API_KEY, no email, same result.
 */

const STATUS: Record<string, number> = { FORBIDDEN: 403, NOT_FOUND: 404, NOT_A_MEMBER: 403 };

export async function POST(req: Request) {
  const v = await verifyPrivyToken(req);
  if (v.status !== 'verified') {
    return NextResponse.json({ error: v.status === 'unavailable' ? 'Sign-in could not be checked just now. Try again.' : 'Sign in again.' },
      { status: v.status === 'unavailable' ? 503 : 401 });
  }
  const rl = rateLimit(`time-off:${v.userId}`, 30);
  if (!rl.ok) return tooMany(rl.retryAfterS);
  let b: any;
  try { b = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }); }
  const admin = createAdminClient();
  const uuid = (x: any) => (typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x) ? x : null);
  const fail = (m: string) => {
    const code = Object.keys(STATUS).find((k) => m.includes(k));
    return NextResponse.json({ error: m }, { status: code ? STATUS[code] : 400 });
  };

  if (b?.action === 'request') {
    const ws = uuid(b.workspaceId);
    if (!ws) return NextResponse.json({ error: 'No workspace.' }, { status: 400 });
    try { return NextResponse.json({ request: await requestLeave(admin, v.userId, ws, b.data || {}) }); }
    catch (e: any) { return fail(e?.message || 'Could not save the request.'); }
  }

  const id = uuid(b?.id);
  if (!id) return NextResponse.json({ error: 'Request not found.' }, { status: 404 });

  if (b?.action === 'decide') {
    const status = b.status === 'rejected' ? 'rejected' : 'approved';
    const { data, error } = await admin.rpc('decide_leave', { p_privy: v.userId, p_id: id, p_status: status, p_note: String(b.note || '').slice(0, 500) });
    if (error) return fail(error.message);
    const r = data as any;
    await mail(r.email, `Your time off was ${status === 'approved' ? 'approved' : 'declined'}: ${span(r)}`,
      [`Your time off was ${status === 'approved' ? 'approved' : 'declined'}${r.decided_by_name ? ` by ${r.decided_by_name}` : ''}.`,
        `${r.type} · ${span(r)} · ${daysText(r.days)}`, ...(r.decision_note ? [`“${r.decision_note}”`] : [])],
      'Open time off');
    kickDispatcher(admin);
    return NextResponse.json({ request: { id: r.id, status: r.status } });
  }

  if (b?.action === 'cancel') {
    const { data, error } = await admin.rpc('cancel_leave', { p_privy: v.userId, p_id: id });
    if (error) return fail(error.message);
    const r = data as any;
    // Withdrawing your own needs no email; an admin withdrawing yours does.
    if (!r.cancelled_by_owner) {
      await mail(r.email, `Your time off was cancelled: ${span(r)}`,
        ['An admin cancelled your time off.', `${r.type} · ${span(r)}`], 'Open time off');
    }
    kickDispatcher(admin);
    return NextResponse.json({ request: { id: r.id, status: r.status } });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}

import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { verifyPrivyToken } from '@/lib/auth/privy-verify';
import { saveTenantKsefToken } from '@/lib/ksef/service';

export const runtime = 'nodejs';

/**
 * POST /api/ksef/config  Body: { nip, token, environment? }
 * Store a tenant's KSeF credentials (NIP + token). The token is AES-256-GCM
 * encrypted before it touches the DB. Owner/admin only.
 */
export async function POST(req: Request) {
  try {
    const { nip, token, environment } = await req.json();
    // Whose tax credentials these are comes from the token, never the body.
    const v = await verifyPrivyToken(req);
    if (v.status !== 'verified') return NextResponse.json({ error: 'Sign in again.' }, { status: v.status === 'unavailable' ? 503 : 401 });
    if (!nip || !token) {
      return NextResponse.json({ error: 'nip and token are required' }, { status: 400 });
    }

    const admin = createAdminClient();
    // The ACTIVE workspace, like every other screen — not the oldest one.
    const { data: ws } = await admin.rpc('get_my_workspace', { p_privy: v.userId });
    const acct = (ws as any)?.id ? { workspace_id: (ws as any).id as string, role: String((ws as any).role) } : null;

    if (!acct) return NextResponse.json({ error: 'No workspace for this user' }, { status: 403 });
    if (!['owner', 'admin'].includes(acct.role)) {
      return NextResponse.json({ error: 'Only an owner or admin can set KSeF credentials' }, { status: 403 });
    }

    await saveTenantKsefToken(acct.workspace_id, String(nip).replace(/[^0-9]/g, ''), String(token).trim(), environment || 'test');
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    console.error('ksef config error:', e);
    return NextResponse.json({ error: e?.message || 'Failed to save KSeF config' }, { status: 500 });
  }
}

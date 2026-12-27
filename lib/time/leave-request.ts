// Asking for time off — the ONE way a request is made from the server.
//
// The Time off screen (through /api/time-off) and the Copilot's
// `request_time_off` both come here, so the approvers are emailed either way and
// neither road skips a rule. Every rule — the allowance, overlaps, who may ask for
// whom — is in SQL (`request_leave`, 0136) against the verified Privy id.
import { Resend } from 'resend';
import { escapeHtml as esc } from '@/lib/security/html';
import { kickDispatcher } from '@/lib/automations/kick';
import { siteOrigin } from '@/lib/support/token';

const fmt = (d: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));
export const leaveSpan = (r: any) => (r.start_date === r.end_date ? fmt(r.start_date) : `${fmt(r.start_date)} – ${fmt(r.end_date)}`);
export const daysText = (n: number) => `${Number(n)} working day${Number(n) === 1 ? '' : 's'}`;

/** Best-effort: no RESEND_API_KEY, no email, same result. */
export async function leaveMail(to: string | string[], subject: string, lines: string[], cta: string): Promise<void> {
  const list = (Array.isArray(to) ? to : [to]).filter((x) => typeof x === 'string' && /@/.test(x)).slice(0, 20);
  if (!process.env.RESEND_API_KEY || !list.length) return;
  const url = `${siteOrigin()}/time/off`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#18181b;line-height:1.55">
    ${lines.map((l, i) => `<p style="margin:0 0 ${i === 0 ? 12 : 6}px;${i === 0 ? 'font-size:17px' : 'color:#52525b;font-size:14px'}">${esc(l)}</p>`).join('')}
    <p style="margin:20px 0 0"><a href="${url}" style="background:#18181b;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-size:14px">${esc(cta)}</a></p></div>`;
  try {
    await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: process.env.RESEND_FROM || 'RunButter <notifications@runbutter.app>',
      to: list, subject, html, text: `${lines.join('\n')}\n\n${cta}: ${url}\n`,
    });
  } catch { /* best-effort */ }
}

/** Throws the SQL code (OVERLAPS, OVER_ALLOWANCE…) on refusal. */
export async function requestLeave(admin: any, privy: string, workspace: string, data: Record<string, any>) {
  const { data: r, error } = await admin.rpc('request_leave', { p_privy: privy, p_workspace: workspace, p_data: data });
  if (error) throw new Error(error.message);
  if (r.needs_approval && Array.isArray(r.approvers) && r.approvers.length) {
    await leaveMail(r.approvers, `${r.name} asked for time off: ${leaveSpan(r)}`,
      [`${r.name} asked for time off.`, `${r.type} · ${leaveSpan(r)} · ${daysText(r.days)}`, ...(r.note ? [`“${r.note}”`] : [])],
      'Review the request');
  }
  kickDispatcher(admin);   // "when time off is requested" automations
  return { id: r.id as string, status: r.status as string, days: Number(r.days) };
}

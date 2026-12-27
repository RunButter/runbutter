import { NextResponse } from 'next/server';
import { justApplied, loadApplicant } from '@/lib/hr/applicant';
import { notifyNewApplication } from '@/lib/webhooks';
import { rateLimit, clientIp, tooMany } from '@/lib/security/http';

export const runtime = 'nodejs';

/**
 * POST /api/webhooks/applicant  { candidateId, accessToken }
 *
 * Fired by the public application flow so the company's own webhooks (Slack,
 * Discord, Zapier…) hear about a new application. Once per application.
 */
export async function POST(req: Request) {
  const rl = rateLimit(`applicant-hook:${clientIp(req)}`, 20);
  if (!rl.ok) return tooMany(rl.retryAfterS);

  const applicant = await loadApplicant(await req.json().catch(() => null));
  if (!applicant || !justApplied(applicant)) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  if (!rateLimit(`applicant-hook:id:${applicant.id}`, 1, 60 * 60_000).ok) return NextResponse.json({ ok: true, already: true });

  await notifyNewApplication(applicant.id);
  return NextResponse.json({ ok: true });
}

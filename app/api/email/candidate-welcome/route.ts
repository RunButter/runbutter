import { NextResponse } from 'next/server';
import { Resend } from 'resend';
import { createAdminClient } from '@/lib/supabase';
import { justApplied, loadApplicant } from '@/lib/hr/applicant';
import { siteOrigin } from '@/lib/marketing/newsletter-links';
import { escapeHtml as esc, safeColor } from '@/lib/security/html';
import { rateLimit, clientIp, tooMany } from '@/lib/security/http';

export const runtime = 'nodejs';

/**
 * POST /api/email/candidate-welcome  { candidateId, accessToken }
 *
 * "We got your application, here is your assessment." The recipient, every
 * name and the link come from the database: this route used to take all of them
 * from the request, so anyone could send any text and any link to any address
 * from our domain.
 */
export async function POST(req: Request) {
  const rl = rateLimit(`welcome:${clientIp(req)}`, 10);
  if (!rl.ok) return tooMany(rl.retryAfterS);

  const a = await loadApplicant(await req.json().catch(() => null));
  if (!a?.email || !a.position_id || !justApplied(a)) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  if (!process.env.RESEND_API_KEY) return NextResponse.json({ success: true, message: 'Skipped - no API key' });
  if (!rateLimit(`welcome:id:${a.id}`, 1, 60 * 60_000).ok) return NextResponse.json({ success: true, already: true });

  const admin = createAdminClient();
  const [{ data: position }, { data: company }] = await Promise.all([
    admin.from('positions').select('title').eq('id', a.position_id).maybeSingle(),
    admin.from('companies').select('name, brand_color').eq('id', a.company_id).maybeSingle(),
  ]);
  const role = position?.title || 'the role';
  const companyName = company?.name || 'Our Team';
  const color = safeColor(company?.brand_color);
  const link = `${siteOrigin()}/apply/${a.position_id}/assessment?candidateId=${a.id}&token=${a.access_token}`;

  const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: 'runbutter.app <hello@runbutter.app>',
    to: [a.email],
    subject: `Next Steps: Application for ${role} at ${companyName}`,
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
        <h1 style="color: ${color}; text-align: center; margin-bottom: 24px;">Thank you for applying!</h1>
        <p>Hi ${esc(a.full_name || 'there')},</p>
        <p>We've received your application for the <strong>${esc(role)}</strong> position at <strong>${esc(companyName)}</strong>.</p>
        <div style="background-color: #F3F4F6; padding: 20px; border-radius: 8px; margin: 24px 0;">
          <h3 style="margin-top: 0; color: #1F2937;">Next step: complete your assessment</h3>
          <p style="margin-bottom: 20px;">To move forward, please complete our brief, 15-minute personality and skills assessment.</p>
          <a href="${esc(link)}" style="background-color: ${color}; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">Start assessment</a>
        </div>
        <p>This link is unique to you. If you have any questions, reply to this email.</p>
        <p>Best regards,<br/>The ${esc(companyName)} Hiring Team</p>
        <hr style="border: 0; border-top: 1px solid #E5E7EB; margin: 24px 0;" />
        <p style="font-size: 12px; color: #6B7280; text-align: center;">Powered by runbutter.app</p>
      </div>`,
  });
  if (error) {
    console.error('Welcome email error:', error);
    return NextResponse.json({ error: 'Could not send the email' }, { status: 502 });
  }
  return NextResponse.json({ success: true });
}

import { NextResponse } from 'next/server';
import { stripeClient } from '@/lib/billing/stripe';
import { billingCompany } from '@/lib/billing/access';
import { siteOrigin } from '@/lib/marketing/newsletter-links';

export const runtime = 'nodejs';

/**
 * POST /api/billing/portal  { companyId }
 * Stripe's own page for invoices, the card, seats and cancelling. The Plans
 * screen said "cancel anytime" and there was nowhere to do it.
 */
export async function POST(req: Request) {
  const stripe = stripeClient();
  if (!stripe) return NextResponse.json({ error: 'Billing is not configured on this instance.' }, { status: 503 });
  const { companyId } = await req.json().catch(() => ({} as any));
  const who = await billingCompany(req, companyId);
  if ('error' in who) return NextResponse.json({ error: who.error }, { status: who.status });
  if (!who.company.stripe_customer_id) {
    return NextResponse.json({ error: 'This workspace has no Stripe subscription. Contact us to change its plan.' }, { status: 400 });
  }
  try {
    const s = await stripe.billingPortal.sessions.create({
      customer: who.company.stripe_customer_id, return_url: `${siteOrigin()}/settings/plans`,
    });
    return NextResponse.json({ url: s.url });
  } catch (e: any) {
    console.error('billing portal:', e?.message);
    return NextResponse.json({ error: `Stripe error: ${e?.message || 'could not open billing'}` }, { status: 502 });
  }
}

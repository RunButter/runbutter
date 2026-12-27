// Server only. Which plan a Stripe price buys, and what a company already has.
import type Stripe from 'stripe';

/** Current names first, the ATS-era ones as a fallback. */
export const priceIds = () => ({
  team: process.env.NEXT_PUBLIC_STRIPE_TEAM_PRICE_ID || process.env.NEXT_PUBLIC_STRIPE_STARTER_PRICE_ID || '',
  business: process.env.NEXT_PUBLIC_STRIPE_BUSINESS_PRICE_ID || process.env.NEXT_PUBLIC_STRIPE_PRO_PRICE_ID || '',
});

export function planForPrice(priceId: string | null | undefined): 'team' | 'business' | null {
  const ids = priceIds();
  if (priceId && priceId === ids.team) return 'team';
  if (priceId && priceId === ids.business) return 'business';
  return null;
}

/** Statuses that still mean "a paying customer". past_due keeps the plan: Stripe is retrying the card. */
const LIVE = new Set(['active', 'trialing', 'past_due']);
export const isLive = (s: Stripe.Subscription) => LIVE.has(s.status);

/** This company's live subscription, or null. A Stripe error THROWS: "unknown" must not read as "none". */
export async function liveSubscription(stripe: Stripe, customer: string | null | undefined): Promise<Stripe.Subscription | null> {
  if (!customer) return null;
  const list = await stripe.subscriptions.list({ customer, status: 'all', limit: 20 });
  return list.data.find(isLive) ?? null;
}

import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { stripeClient } from '@/lib/billing/stripe';
import { liveSubscription, planForPrice } from '@/lib/billing/plan';
import { createAdminClient } from '@/lib/supabase';
import { PLANS, type SubscriptionPlan } from '@/lib/plans';

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

/**
 * Which plan was bought.
 *
 * THE PRICE FIRST: it is what was actually paid for. Metadata is the fallback
 * for a price this instance no longer lists. When neither says, the CHEAPEST
 * paid tier: the payment definitely happened, so Free would be wrong, and
 * guessing upward is a discount nobody agreed to. The price id is logged,
 * because that is the fact an operator needs to fix the mapping.
 */
function planFrom(priceId: string | undefined, declared: string | undefined): SubscriptionPlan {
    const paid = planForPrice(priceId);
    if (paid) return paid;
    const name = String(declared || '').toLowerCase().trim();
    if (name && name in PLANS && name !== 'free') return name as SubscriptionPlan;
    console.warn(
        `Stripe price "${priceId}" is not mapped to a plan — falling back to Team. ` +
        'Set NEXT_PUBLIC_STRIPE_TEAM_PRICE_ID / NEXT_PUBLIC_STRIPE_BUSINESS_PRICE_ID to the ids of your current products.',
    );
    return 'team';
}

/**
 * A subscription changed or ended.
 *
 * Only checkout was handled before, so cancelling at Stripe stopped the money
 * and kept the plan, forever. The truth is read back from Stripe rather than
 * taken from the event: events arrive out of order, and "is anything still live
 * for this customer?" has the same answer whichever one arrives last.
 */
async function syncSubscription(stripe: Stripe, sub: Stripe.Subscription): Promise<string | null> {
    const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
    const db = createAdminClient();
    const { data: company, error } = await db.from('companies')
        .select('id, plan, subscription_status').eq('stripe_customer_id', customer).limit(1).maybeSingle();
    if (error) return error.message;
    // Unknown customer: checkout has not landed yet (it will set the plan
    // itself), or this customer was replaced by a newer one. Not ours to touch.
    if (!company) return null;
    // Enterprise is agreed by hand, not bought here.
    if (company.plan === 'enterprise') return null;

    const live = await liveSubscription(stripe, customer);
    const plan = live ? planFrom(live.items.data[0]?.price?.id, live.metadata?.plan) : 'free';
    // 'incomplete' is a first payment still being confirmed, not a cancellation.
    if (!live && sub.status === 'incomplete') return null;
    const status = live ? live.status : 'canceled';
    if (company.plan === plan && company.subscription_status === status) return null;
    const { error: upErr } = await db.from('companies').update({ plan, subscription_status: status }).eq('id', company.id);
    return upErr?.message ?? null;
}

export async function POST(req: NextRequest) {
    // Both resolved per request. The client throws if constructed without a key,
    // and Next evaluates this module at build time — so a top-level one made
    // "billing not configured" fail the BUILD rather than the request.
    const stripe = stripeClient();
    if (!stripe || !webhookSecret) {
        // 503, not 400: nothing is wrong with Stripe's request. Stripe retries a
        // 5xx, so events survive an instance that is configured later.
        console.error('Stripe webhook received but billing is not configured (STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET).');
        return NextResponse.json({ error: 'Billing is not configured on this instance.' }, { status: 503 });
    }

    const body = await req.text();
    const signature = req.headers.get('stripe-signature') || '';

    let event: Stripe.Event;

    try {
        event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
    } catch (err: any) {
        console.error(`Webhook signature verification failed: ${err.message}`);
        return NextResponse.json({ error: `Webhook Error: ${err.message}` }, { status: 400 });
    }

    // Handle the event
    if (event.type === 'checkout.session.completed') {
        const session = event.data.object as Stripe.Checkout.Session;
        const companyId = session.metadata?.company_id;

        if (companyId) {
            const supabase = createAdminClient();
            const items = await stripe.checkout.sessions.listLineItems(session.id, { limit: 1 }).catch((e: any) => {
                console.error('Could not read line items:', e?.message);
                return null;
            });
            const plan = planFrom(items?.data[0]?.price?.id, session.metadata?.plan);

            // Update company subscription status
            const { error } = await supabase
                .from('companies')
                .update({
                    plan,
                    subscription_status: 'active',
                    stripe_customer_id: session.customer as string,
                    updated_at: new Date().toISOString(),
                })
                .eq('id', companyId);

            if (error) {
                console.error('Error updating company subscription:', error);
                return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
            }

            console.log(`Company ${companyId} successfully upgraded to ${plan}`);
        }
    }

    if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
        try {
            const failed = await syncSubscription(stripe, event.data.object as Stripe.Subscription);
            if (failed) throw new Error(failed);
        } catch (e: any) {
            // 500 so Stripe retries: a missed cancellation is never noticed.
            console.error('Subscription sync failed:', e?.message);
            return NextResponse.json({ error: 'Subscription sync failed' }, { status: 500 });
        }
    }

    return NextResponse.json({ received: true });
}

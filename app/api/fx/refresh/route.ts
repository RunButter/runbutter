import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { refreshFx } from '@/lib/finance/fx-refresh';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/fx/refresh — pull the European Central Bank's reference rates.
 *
 * ── THE SOURCE IS THE CENTRAL BANK, NOT A RATES API ─────────────────────────
 * Every commercial FX API bills per lookup for numbers the ECB publishes free,
 * unmetered and without a key, because the ECB is who sets them. Same rule as
 * OFAC for sanctions screening and VIES for VAT: go to the primary source and
 * cache it locally. There is also no vendor here to go out of business, change
 * its pricing, or start rate-limiting a self-hoster.
 *
 * ── TWO FEEDS, AND `?days=90` IS THE ONE YOU WANT FIRST ─────────────────────
 * The daily feed is one day. The 90-day feed is what makes historical invoices
 * convertible at all — and since conversion uses the rate on the transaction's
 * OWN date, a fresh install with only today's rates cannot value anything older
 * than today. `?days=all` goes back three years. The built-in scheduler does
 * all of this itself; the route is for hosts without a long-lived process.
 *
 * ── AUTH ────────────────────────────────────────────────────────────────────
 * `CRON_SECRET`, the same one the finance reminders and the Excel sweep use
 * (NOT the service-role `x-cron-secret` — see the two-cron-secrets note in the
 * docs). Rates are public data, so the secret is not protecting them; it is
 * protecting an unauthenticated endpoint that makes an outbound request and
 * writes, which is not a thing to leave open.
 */

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const url = new URL(req.url);
  if (!secret) {
    return NextResponse.json(
      { error: 'CRON_SECRET is not set. This endpoint writes and makes an outbound request, so it refuses to run unauthenticated.' },
      { status: 503 });
  }
  const given = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || url.searchParams.get('key') || '';
  if (given !== secret) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const days = url.searchParams.get('days');
  const feed = days === 'all' ? 'all' : days === '90' ? '90' : 'daily';
  try {
    const r = await refreshFx(createAdminClient(), feed);
    return NextResponse.json({
      ok: r.failed.length === 0, feed, days: r.days, rates_stored: r.stored, latest: r.latest,
      ...(r.failed.length ? { failed: r.failed } : {}),
    }, { status: r.failed.length ? 502 : 200 });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Could not refresh rates.' }, { status: 502 });
  }
}

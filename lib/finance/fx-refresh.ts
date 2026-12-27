import type { SupabaseClient } from '@supabase/supabase-js';
import { parseEcb, ECB_DAILY, ECB_HIST90 } from './ecb';

/** Every reference rate since 1999, same format. Large, so only the last three years are kept. */
const ECB_ALL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml';
const KEEP_DAYS = 1100;

export type FxFeed = 'daily' | '90' | 'all';

/** Pull one ECB feed and store it. Throws with a sentence a person can act on. */
export async function refreshFx(admin: SupabaseClient, feed: FxFeed) {
  let xml: string;
  try {
    const res = await fetch(feed === 'all' ? ECB_ALL : feed === '90' ? ECB_HIST90 : ECB_DAILY, {
      // The ECB serves this to anyone, but an absent User-Agent is the single
      // most common cause of a silent block on a government host.
      headers: { 'User-Agent': 'RunButter/1.0 (+https://runbutter.app)' },
      cache: 'no-store',
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`ECB returned ${res.status}`);
    xml = await res.text();
  } catch (e: any) {
    throw new Error(`Could not get rates from the ECB: ${e?.message || 'network error'}`);
  }
  const floor = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const days = parseEcb(xml).filter((d) => d.day >= floor);
  // Nothing parsed is a failure, never "0 rates updated" — that reads like a
  // quiet success and leaves every conversion unavailable.
  if (!days.length) throw new Error('The ECB feed parsed to no rates. The format may have changed.');

  let stored = 0;
  const failed: string[] = [];
  for (let i = 0; i < days.length; i += 10) {
    await Promise.all(days.slice(i, i + 10).map(async (d) => {
      const { data, error } = await admin.rpc('save_fx_rates', { p_day: d.day, p_rates: d.rates });
      if (error) failed.push(`${d.day}: ${error.message}`);
      else stored += Number(data ?? 0);
    }));
  }
  return { days: days.length, stored, latest: days[0].day, failed };
}

/**
 * What the built-in scheduler calls: the history once, then today's rates. The
 * history matters because an invoice converts at the rate of its OWN date, so a
 * server holding only today's rates can value nothing it already has.
 */
export async function keepFxFresh(admin: SupabaseClient) {
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await admin.from('fx_rates').select('day').lt('day', yearAgo).limit(1);
  if (error) throw new Error(error.message);
  const r = await refreshFx(admin, data?.length ? 'daily' : 'all');
  if (r.failed.length) throw new Error(r.failed[0]);
}

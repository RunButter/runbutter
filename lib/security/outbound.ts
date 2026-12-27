import { isSafeOutboundUrl } from './http';

/**
 * POST to a URL a user saved, checking EVERY hop.
 *
 * `fetch` follows redirects by itself, so checking the address once let a
 * perfectly public URL answer 307 → http://169.254.169.254/ and have the server
 * oblige. Refusing redirects outright is not the fix either: a Google Apps
 * Script webhook runs and THEN answers 302, and reading that as a failure would
 * retry a delivery that worked. So: same semantics as fetch, one check per hop.
 */
export async function postOutbound(
  url: string,
  init: { headers: Record<string, string>; body: string; timeoutMs?: number },
): Promise<Response> {
  const signal = AbortSignal.timeout(init.timeoutMs ?? 15_000);
  const first = new URL(url).origin;
  let current = url;
  let method: 'POST' | 'GET' = 'POST';
  for (let hop = 0; hop < 5; hop++) {
    if (!isSafeOutboundUrl(current)) throw new Error('Blocked: private or unsafe address');
    // The signature proves the payload to the address that was SAVED. It does
    // not travel to a different host.
    const headers = new URL(current).origin === first
      ? init.headers
      : Object.fromEntries(Object.entries(init.headers).filter(([k]) => !/signature|authorization/i.test(k)));
    const res = await fetch(current, method === 'POST'
      ? { method, headers, body: init.body, redirect: 'manual', signal }
      : { method, redirect: 'manual', signal });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!next) return res;
    if (res.status !== 307 && res.status !== 308) method = 'GET';
    current = new URL(next, current).toString();
  }
  throw new Error('Too many redirects');
}

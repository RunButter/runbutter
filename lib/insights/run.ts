/**
 * Execute a validated spec against rows already loaded through `list_records`.
 *
 * WHY IN THE CLIENT RATHER THAN IN SQL. Every alternative means building a
 * query from a field name, and the whole point of `spec.ts` is that no model
 * output ever reaches a query builder. `list_records` is the tenancy-safe read
 * this product already trusts everywhere else; filtering and grouping its
 * result is arithmetic over an array nobody can escape from.
 *
 * The cost is that this aggregates what the object page has already fetched, so
 * it is bounded by whatever `list_records` returns rather than by the table. For
 * the question this feature answers — "how much, grouped by what, right now" —
 * that is the same data the table in front of you is showing, which is the
 * honest scope. A workspace large enough for that to matter needs a real
 * server-side aggregate, and that should be a dedicated RPC with a whitelisted
 * column set, not dynamic SQL.
 *
 * Pure. No imports beyond the spec's types, so it runs identically in a test,
 * a component and a route.
 */

import type { InsightSpec, InsightFilter } from './spec';

/**
 * `n` is how many rows are behind the value, and it is OPTIONAL because not
 * every producer knows. `runSpec` counts the rows it grouped; a bucket that came
 * back already aggregated from SQL (the finance KPIs) has a value and no row
 * count. Missing means unknown, and the chart says nothing rather than "0
 * records" — the same rule as a null DSO.
 */
export interface Bucket { label: string; value: number; n?: number }
export interface InsightResult {
  buckets: Bucket[];
  /** Rows that survived the filters — what the chart is actually made of. */
  rows: any[];
  /** The single figure, for a `number` chart or a headline above a bar chart. */
  total: number;
  truncated: boolean;
  /** The currency the amounts are in, or null when the rows do not say (= the workspace's own). */
  currency: string | null;
  /** Matching rows left out because they are in another currency. */
  otherCurrency: number;
}

const EMPTY_LABEL = 'No value';

const asNumber = (v: any): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** ISO prefix, never `new Date()` — see RecordCalendar for why that matters. */
const day = (v: any): string | null => {
  if (!v) return null;
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
};

const daysAgoKey = (n: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function matches(row: any, f: InsightFilter): boolean {
  const raw = row[f.field];
  const s = raw === null || raw === undefined ? '' : String(raw);

  switch (f.op) {
    case 'is_empty': return s.trim() === '';
    case 'not_empty': return s.trim() !== '';
    case 'eq': return s.toLowerCase() === f.value.toLowerCase();
    case 'neq': return s.toLowerCase() !== f.value.toLowerCase();
    case 'contains': return s.toLowerCase().includes(f.value.toLowerCase());
    case 'gt': case 'gte': case 'lt': case 'lte': {
      // Works for numbers and for dates: an ISO date compares correctly as a
      // string, so one branch covers both without parsing either.
      const a = asNumber(raw);
      const b = asNumber(f.value);
      const [x, y]: [any, any] = a !== null && b !== null ? [a, b] : [day(raw) ?? s, day(f.value) ?? f.value];
      if (x === '' || y === '') return false;
      return f.op === 'gt' ? x > y : f.op === 'gte' ? x >= y : f.op === 'lt' ? x < y : x <= y;
    }
    case 'before': { const d = day(raw); return !!d && !!f.value && d < (day(f.value) || f.value); }
    case 'after': { const d = day(raw); return !!d && !!f.value && d > (day(f.value) || f.value); }
    case 'in_last_days': {
      const d = day(raw);
      const n = asNumber(f.value);
      return !!d && n !== null && d >= daysAgoKey(n);
    }
    default: return true;
  }
}

function aggregate(rows: any[], spec: InsightSpec): number {
  if (spec.metric.fn === 'count' || !spec.metric.field) return rows.length;
  const nums = rows.map((r) => asNumber(r[spec.metric.field!])).filter((n): n is number => n !== null);
  if (nums.length === 0) return 0;
  switch (spec.metric.fn) {
    case 'sum': return nums.reduce((a, b) => a + b, 0);
    case 'avg': return nums.reduce((a, b) => a + b, 0) / nums.length;
    case 'min': return Math.min(...nums);
    case 'max': return Math.max(...nums);
    default: return rows.length;
  }
}

/**
 * Amounts in different currencies are never added together: 100 EUR + 100 PLN is
 * not 200 of anything. Converting needs the rate on each row's date, which lives
 * in SQL, so a chart of money covers the currency most rows use and SAYS how
 * many it left out. `money` is whether the measured column is an amount.
 */
function oneCurrency(rows: any[]): { rows: any[]; currency: string | null; other: number } {
  const by = new Map<string, number>();
  for (const r of rows) { const c = String(r.currency || '').toUpperCase(); by.set(c, (by.get(c) || 0) + 1); }
  if (by.size <= 1) return { rows, currency: [...by.keys()][0] || null, other: 0 };
  const [main] = [...by.entries()].sort((a, b) => b[1] - a[1])[0];
  const kept = rows.filter((r) => String(r.currency || '').toUpperCase() === main);
  return { rows: kept, currency: main || null, other: rows.length - kept.length };
}

/** 2026-08, 2026-10 → 2026-08, 2026-09, 2026-10. Also days (…-05) and years. */
function fillGaps(sorted: Bucket[]): Bucket[] {
  const have = new Map(sorted.map((b) => [b.label, b]));
  const cut = sorted[0].label.length, last = sorted[sorted.length - 1].label;
  const d = new Date(`${(sorted[0].label + '-01-01').slice(0, 10)}T00:00:00Z`);
  const out: Bucket[] = [];
  for (let label = sorted[0].label; label <= last; label = d.toISOString().slice(0, cut)) {
    out.push(have.get(label) ?? { label, value: 0, n: 0 });
    // One mistyped year (0206) must not build a chart of six hundred thousand days.
    if (out.length > 1000) return sorted;
    if (cut === 4) d.setUTCFullYear(d.getUTCFullYear() + 1);
    else if (cut === 7) d.setUTCMonth(d.getUTCMonth() + 1);
    else d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export function runSpec(spec: InsightSpec, allRows: any[], opts: { money?: boolean } = {}): InsightResult {
  const matched = allRows.filter((r) => spec.filters.every((f) => matches(r, f)));
  const cur = opts.money && spec.metric.fn !== 'count' ? oneCurrency(matched) : { rows: matched, currency: null, other: 0 };
  const rows = cur.rows;
  const money = { currency: cur.currency, otherCurrency: cur.other };
  const total = aggregate(rows, spec);

  if (!spec.groupBy) {
    return { buckets: [{ label: 'Total', value: total, n: rows.length }], rows, total, truncated: false, ...money };
  }

  const cut = spec.interval === 'year' ? 4 : spec.interval === 'month' ? 7 : 10;
  const groups = new Map<string, any[]>();
  let dated = true;
  for (const r of rows) {
    // A relation carries its name beside the raw id (0089); a chart of uuids says nothing.
    const v = r[`${spec.groupBy}_label`] ?? r[spec.groupBy];
    const empty = v === null || v === undefined || String(v).trim() === '';
    // A date groups by month (or day, or year), not by timestamp — otherwise
    // every row is its own bucket and the chart is a barcode.
    const d = isDateLike(v) ? day(v)!.slice(0, cut) : null;
    if (!empty && !d) dated = false;
    const key = d ?? (empty ? EMPTY_LABEL : String(v));
    const bucket = groups.get(key);
    if (bucket) bucket.push(r);
    else groups.set(key, [r]);
  }

  let buckets: Bucket[] = [...groups.entries()].map(([label, rs]) => ({
    label, value: aggregate(rs, spec), n: rs.length,
  }));
  let truncated = buckets.length > spec.limit;

  // Time runs left to right whatever the sort says, and when there is too much
  // of it the RECENT end is the part worth keeping.
  if (dated && buckets.some((b) => b.label !== EMPTY_LABEL)) {
    const none = buckets.filter((b) => b.label === EMPTY_LABEL);
    buckets = buckets.filter((b) => b.label !== EMPTY_LABEL).sort((a, b) => a.label.localeCompare(b.label));
    // A month with nothing in it is a zero, not a month that did not happen:
    // skipping it draws a steady line straight over the gap. Only for counts and
    // sums (an average of nothing is not zero) and only where time is an axis.
    if ((spec.chart === 'line' || spec.chart === 'bar') && (spec.metric.fn === 'count' || spec.metric.fn === 'sum')) buckets = fillGaps(buckets);
    truncated = buckets.length > spec.limit;
    if (truncated) buckets = buckets.slice(-spec.limit);
    else if (spec.chart !== 'line') buckets.push(...none);
    return { buckets, rows, total, truncated, ...money };
  }

  buckets.sort(
    spec.sort === 'label_asc' ? (a, b) => a.label.localeCompare(b.label)
      : spec.sort === 'value_asc' ? (a, b) => a.value - b.value
        : (a, b) => b.value - a.value,
  );
  if (truncated) buckets = buckets.slice(0, spec.limit);
  return { buckets, rows, total, truncated, ...money };
}

/** Looks like a date we should collapse to a day. */
const isDateLike = (v: any) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);

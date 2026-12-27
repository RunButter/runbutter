'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { usePrivy } from '@privy-io/react-auth';
import { Loader2, Plus, X, Link2, Check, MessageSquareText } from 'lucide-react';
import PageHeader from '@/components/dashboard/PageHeader';
import DataBadge from '@/components/ui/DataBadge';
import AppLoading from '@/components/ui/AppLoading';
import InsightChart from '@/components/crm/InsightChart';
import { OBJECTS } from '@/lib/crm/registry';
import { getWorkspace, loadRecords } from '@/lib/crm/data';
import { loadCustomObjects, customObjectMap } from '@/lib/crm/custom';
import {
  normalizeSpec, describeSpec, schemaFor, specToQuery, specFromQuery, isNumeric, isDate,
  METRIC_FNS, CHART_KINDS, SORTS, FILTER_OPS, INTERVALS,
  type InsightSpec, type SchemaObject, type FilterOp,
} from '@/lib/insights/spec';
import { runSpec } from '@/lib/insights/run';
import { baseCurrency } from '@/lib/money';
import { publishInsight } from '@/lib/insights/publish';

/**
 * The chart builder.
 *
 * Not in the menu: charts start in the Copilot, which draws them in the
 * conversation, and "Edit or share" opens this with the chart already filled in
 * (the whole spec is in the URL, so a chart is also a bookmark). Every part of the
 * query is a dropdown, so it works with no AI key at all. The rows are read
 * through `list_records` and counted in the browser (`lib/insights/run.ts`).
 */

const OP_LABEL: Record<FilterOp, string> = {
  eq: 'is', neq: 'is not', contains: 'contains', gt: '>', gte: '≥', lt: '<', lte: '≤',
  is_empty: 'is empty', not_empty: 'is set', before: 'before', after: 'after', in_last_days: 'in last N days',
};
const FN_LABEL: Record<string, string> = { count: 'Count', sum: 'Sum of', avg: 'Average of', min: 'Lowest', max: 'Highest' };
const CHART_LABEL: Record<string, string> = { bar: 'Bars', line: 'Line', pie: 'Pie', number: 'Single number', table: 'Table' };
const INTERVAL_LABEL: Record<string, string> = { day: 'per day', month: 'per month', year: 'per year' };
const SORT_LABEL: Record<string, string> = { value_desc: 'Biggest first', value_asc: 'Smallest first', label_asc: 'A → Z' };

const SKIP_TYPES = new Set(['image', 'avatar_url']);
const blank = (object: string, title = 'New chart'): InsightSpec =>
  ({ object, filters: [], groupBy: null, metric: { fn: 'count', field: null }, chart: 'number', sort: 'value_desc', limit: 12, title });

export default function ChartBuilderPage() {
  // useSearchParams needs a Suspense boundary or the static build bails out.
  return <Suspense fallback={<AppLoading />}><ChartBuilder /></Suspense>;
}

function ChartBuilder() {
  const query = useSearchParams()?.toString() ?? '';
  const { ready, authenticated, user } = usePrivy();
  const privy = authenticated && user ? user.id : null;

  const [ws, setWs] = useState<string | null>(null);
  const [custom, setCustom] = useState<Record<string, any>>({});
  const [spec, setSpec] = useState<InsightSpec>(blank('invoices'));
  const [rows, setRows] = useState<any[]>([]);
  const [rowsOf, setRowsOf] = useState('');
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (!privy) return;
    getWorkspace(privy).then(async (w) => {
      if (!w?.id) return;
      setWs(w.id);
      const r = await loadCustomObjects(privy, w.id);
      setCustom(customObjectMap(r.rows));
    });
  }, [privy]);

  // Every object this workspace has, as the validator sees it: names and types.
  // The one on screen also offers the columns its rows really carry.
  const schemas: SchemaObject[] = useMemo(() => {
    const defs = { ...OBJECTS, ...custom } as Record<string, any>;
    return Object.values(defs).map((d: any) => schemaFor(d.slug, d.plural,
      (d.fields || []).filter((f: any) => !SKIP_TYPES.has(f.type)).map((f: any) => ({ key: f.key, label: f.label, type: f.type })),
      d.slug === rowsOf ? rows : [])).filter((o) => o.fields.length);
  }, [custom, rows, rowsOf]);
  const schema = schemas.find((s) => s.slug === spec.object);
  const fieldsOf = (pred: (t: string) => boolean) => (schema?.fields || []).filter((f) => pred(f.type));

  // A chart that arrived in the URL waits for its rows: some of its columns are
  // only known once they are here. `applied` is the last query this page wrote or
  // read, so writing the URL below does not read it back in.
  const applied = useRef('');
  const waiting = useRef<any>(null);
  useEffect(() => {
    if (!query || query === applied.current) return;
    applied.current = query;
    const raw = specFromQuery(new URLSearchParams(query));
    if (!raw) return;
    waiting.current = raw;
    setLink('');
    setSpec(blank(raw.object));   // a new object each time, so the load below runs again
  }, [query]);

  const [loadKey, setLoadKey] = useState(0);
  useEffect(() => { if (waiting.current) setLoadKey((n) => n + 1); }, [spec]);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setLoading(true);
    loadRecords(privy, spec.object).then((r) => {
      if (cancelled) return;
      setRows(r.rows); setRowsOf(spec.object); setLive(r.live); setLoading(false);
    });
    return () => { cancelled = true; };
  }, [ready, privy, spec.object, loadKey]);

  useEffect(() => {
    const raw = waiting.current;
    if (loading || !raw || rowsOf !== raw.object || !schema) return;
    waiting.current = null;
    const next = normalizeSpec(raw, schema);
    if (next) setSpec(next);
  }, [loading, rowsOf, schema]);

  const isMoney = !!spec.metric.field && schema?.fields.find((f) => f.key === spec.metric.field)?.type === 'currency';
  const result = useMemo(() => runSpec(spec, rows, { money: isMoney }), [spec, rows, isMoney]);
  const currency = isMoney ? result.currency || baseCurrency() : false;
  const byDate = !!spec.interval;
  const leftOut = result.otherCurrency
    ? `${result.otherCurrency} record${result.otherCurrency === 1 ? '' : 's'} in other currencies not included` : '';

  // Every edit goes back through the validator, so the screen can never hold a
  // spec the executor would refuse.
  const edit = (patch: Partial<InsightSpec>) => {
    waiting.current = null;
    setLink('');
    const next = normalizeSpec({ ...spec, ...patch }, schemas.find((o) => o.slug === (patch.object ?? spec.object))) ?? spec;
    setSpec(next);
    applied.current = new URLSearchParams(specToQuery(next)).toString();
    window.history.replaceState(null, '', `/insights?${applied.current}`);
  };

  const share = async () => {
    if (!privy || !ws || !schema) return;
    setSharing(true); setError('');
    const r = await publishInsight(privy, ws, {
      title: spec.title, result, chart: spec.chart, currency, query: [describeSpec(spec, schema), leftOut].filter(Boolean).join('. '), days: 30,
    });
    setSharing(false);
    if (r.error) { setError(r.error); return; }
    const url = `${window.location.origin}/i/${r.token}`;
    setLink(url);
    try { await navigator.clipboard?.writeText(url); } catch {}
  };

  const sel = 'h-8 px-2 text-sm rounded-md bg-surface ring-1 ring-subtle shadow-sm outline-none focus:ring-2 focus:ring-accent/30';

  return (
    <div className="flex flex-col h-full">
      <PageHeader title="Chart builder" badge={<DataBadge live={live} />}>
        <button onClick={() => window.dispatchEvent(new CustomEvent('copilot:open', { detail: {} }))}
          className="h-8 px-3 inline-flex items-center gap-1.5 rounded-md text-xs font-medium ring-1 ring-subtle text-secondary hover:bg-surface-hover">
          <MessageSquareText className="w-3.5 h-3.5" /> Ask the Copilot for a chart
        </button>
      </PageHeader>

      <div className="flex-1 overflow-auto page-pad space-y-4">
        {error && <p className="text-sm text-danger">{error}</p>}

        {/* The query, always visible and always editable. */}
        <div className="card-surface p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Measure" className={sel} value={spec.metric.fn}
              onChange={(e) => edit({ metric: { fn: e.target.value as any, field: spec.metric.field || fieldsOf(isNumeric)[0]?.key || null } })}>
              {METRIC_FNS.map((f) => <option key={f} value={f} disabled={f !== 'count' && !fieldsOf(isNumeric).length}>{FN_LABEL[f]}</option>)}
            </select>
            {spec.metric.fn !== 'count' && (
              <select aria-label="Field to measure" className={sel} value={spec.metric.field || ''}
                onChange={(e) => edit({ metric: { fn: spec.metric.fn, field: e.target.value } })}>
                {fieldsOf(isNumeric).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
              </select>
            )}
            <select aria-label="Record type" className={sel} value={spec.object}
              onChange={(e) => edit({ ...blank(e.target.value, spec.title) })}>
              {schemas.map((o) => <option key={o.slug} value={o.slug}>{o.plural}</option>)}
            </select>
            <span className="text-sm text-tertiary">by</span>
            <select aria-label="Group by" className={sel} value={spec.groupBy || ''}
              onChange={(e) => edit({ groupBy: e.target.value || null, chart: !e.target.value ? 'number' : spec.chart !== 'number' ? spec.chart : isDate(schema?.fields.find((f) => f.key === e.target.value)?.type) ? 'line' : 'bar' })}>
              <option value="">Nothing — one total</option>
              {(schema?.fields || []).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </select>
            {byDate && (
              <select aria-label="Interval" className={sel} value={spec.interval} onChange={(e) => edit({ interval: e.target.value as any })}>
                {INTERVALS.map((k) => <option key={k} value={k}>{INTERVAL_LABEL[k]}</option>)}
              </select>
            )}
            <span className="ml-auto" />
            <select aria-label="Chart" className={sel} value={spec.chart} onChange={(e) => edit({ chart: e.target.value as any })}>
              {CHART_KINDS.map((k) => <option key={k} value={k}>{CHART_LABEL[k]}</option>)}
            </select>
            {spec.groupBy && !byDate && (
              <select aria-label="Sort" className={sel} value={spec.sort} onChange={(e) => edit({ sort: e.target.value as any })}>
                {SORTS.map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
              </select>
            )}
          </div>

          {spec.filters.map((f, i) => {
            const t = schema?.fields.find((x) => x.key === f.field)?.type;
            const ops = FILTER_OPS.filter((op) =>
              ['gt', 'gte', 'lt', 'lte'].includes(op) ? isNumeric(t) || isDate(t)
                : ['before', 'after', 'in_last_days'].includes(op) ? isDate(t) : true);
            const set = (patch: any) => edit({ filters: spec.filters.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
            return (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-tertiary w-10">{i === 0 ? 'where' : 'and'}</span>
                <select aria-label="Filter field" className={sel} value={f.field} onChange={(e) => set({ field: e.target.value, op: 'eq', value: '' })}>
                  {(schema?.fields || []).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                </select>
                <select aria-label="Filter operator" className={sel} value={f.op} onChange={(e) => set({ op: e.target.value })}>
                  {ops.map((op) => <option key={op} value={op}>{OP_LABEL[op]}</option>)}
                </select>
                {!['is_empty', 'not_empty'].includes(f.op) && (
                  <input aria-label="Filter value" className={`${sel} w-40`} value={f.value}
                    type={isDate(t) && f.op !== 'in_last_days' ? 'date' : 'text'}
                    onChange={(e) => set({ value: e.target.value })} />
                )}
                <button onClick={() => edit({ filters: spec.filters.filter((_, j) => j !== i) })} aria-label="Remove filter"
                  className="p-1.5 rounded-md text-tertiary hover:text-danger hover:bg-danger/10"><X className="w-3.5 h-3.5" /></button>
              </div>
            );
          })}
          <button onClick={() => schema && edit({ filters: [...spec.filters, { field: schema.fields[0].key, op: 'not_empty', value: '' }] })}
            className="h-7 px-2 inline-flex items-center gap-1 text-xs font-medium text-secondary rounded-md hover:bg-surface-hover">
            <Plus className="w-3.5 h-3.5" /> Filter
          </button>
          {schema && <p className="text-xs text-tertiary">{describeSpec(spec, schema)}</p>}
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center gap-3 mb-3">
            <input aria-label="Chart title" value={spec.title} onChange={(e) => { setLink(''); setSpec((s) => ({ ...s, title: e.target.value.slice(0, 120) })); }}
              className="flex-1 min-w-0 bg-transparent text-base font-medium text-primary outline-none" />
            {live && (link
              ? <button onClick={() => navigator.clipboard?.writeText(link)} className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md ring-1 ring-subtle text-success" title={link}>
                  <Check className="w-3.5 h-3.5" /> Link copied — 30 days
                </button>
              : <button onClick={share} disabled={sharing} className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md ring-1 ring-subtle text-secondary hover:bg-surface-hover disabled:opacity-40"
                  title="Publishes this chart's numbers — not the records behind it — at a private link.">
                  {sharing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />} Share
                </button>)}
          </div>
          {loading ? <AppLoading /> : <InsightChart buckets={result.buckets} kind={spec.chart} currency={currency} total={result.total} />}
          {leftOut && <p className="mt-2 text-xs text-tertiary">{leftOut}.</p>}
          {result.truncated && <p className="mt-2 text-xs text-tertiary">Showing the {byDate ? 'latest' : 'top'} {spec.limit}.</p>}
        </div>
      </div>
    </div>
  );
}

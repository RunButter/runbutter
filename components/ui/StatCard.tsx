import * as React from 'react';
import Link from 'next/link';
import { ArrowUpRight, ArrowDownRight, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

// Premium KPI tile for dashboards. Everything past label/value is optional and
// only shown when the caller passes REAL data — no fabricated trends/sparklines
// (same discipline as the removed fake cognitive score). Built on tokens; when
// `href` is set the whole tile becomes a link with a hover affordance.

export type StatTrend = { dir: 'up' | 'down'; label: string; good?: boolean };

// Real month-over-month momentum from a chronological (oldest→newest) monthly
// series. The LAST point is the current, still-partial month, so it's dropped —
// comparing a mid-month total against a full month would fake a drop. Returns
// the change between the two most recent COMPLETE months, or undefined when
// there isn't enough data or the move is just noise (<0.5%). `upIsGood=false`
// for metrics where a rise is bad (costs).
export function monthlyMomentum(series: number[] | undefined, opts?: { upIsGood?: boolean }): StatTrend | undefined {
  if (!series || series.length < 3) return undefined;
  const complete = series.slice(0, -1);            // drop the partial current month
  const cur = complete[complete.length - 1];
  const prev = complete[complete.length - 2];
  if (!prev) return undefined;                     // can't divide by zero
  const pct = ((cur - prev) / Math.abs(prev)) * 100;
  if (!isFinite(pct) || Math.abs(pct) < 0.5) return undefined;
  const dir: 'up' | 'down' = pct >= 0 ? 'up' : 'down';
  const upIsGood = opts?.upIsGood ?? true;
  return { dir, label: `${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%`, good: dir === 'up' ? upIsGood : !upIsGood };
}

type StatCardProps = {
  label: string;
  value: React.ReactNode;
  sub?: string;
  icon?: LucideIcon;
  /**
   * Value color — ONLY when the number itself carries that meaning, e.g.
   * 'text-danger' on an overdue balance. Not decoration.
   *
   * A dashboard used to pass a different tone per card just to add variety, so
   * "3 candidates" was blue, "3 assessed" green and "0 interviews" amber. None
   * of it meant anything, and six tinted numbers in a grid is the single loudest
   * source of visual noise on a screen. Default is text-primary; leave it there.
   */
  tone?: string;
  trend?: StatTrend;
  /** Raw series for a mini sparkline; drawn only if 2+ points. */
  spark?: number[];
  /** Extra content rendered under the value (e.g. a share bar). */
  footer?: React.ReactNode;
  href?: string;
  className?: string;
};

// Tiny dependency-free sparkline. Uses currentColor so it inherits the tone.
function Sparkline({ data }: { data: number[] }) {
  if (!data || data.length < 2) return null;
  const w = 72, h = 22, pad = 2;
  const min = Math.min(...data), max = Math.max(...data);
  const span = max - min || 1;
  const step = (w - pad * 2) / (data.length - 1);
  const pts = data.map((v, i) => {
    const x = pad + i * step;
    const y = pad + (h - pad * 2) * (1 - (v - min) / span);
    return [x, y] as const;
  });
  const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} fill="none" className="overflow-visible" aria-hidden>
      <path d={d} stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" opacity={0.9} />
      <circle cx={lx} cy={ly} r={1.75} fill="currentColor" />
    </svg>
  );
}

export default function StatCard({
  label, value, sub, tone, trend, spark, footer, href, className,
}: StatCardProps) {
  const interactive = !!href;
  const TrendArrow = trend?.dir === 'up' ? ArrowUpRight : ArrowDownRight;
  // A rise isn't always good (costs up is bad); callers can override via good.
  const trendGood = trend ? (trend.good ?? trend.dir === 'up') : false;

  const inner = (
    <>
      {/* Wraps: on a half-width phone card the trend badge took the label's
          room and "Net profit" read "Net pro…". Now the badge drops a line. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        {/* Icon inline with the label as a quiet glyph — it used to be a boxed
            chip floating top-right, carrying no information the label didn't
            already give, and it shared that slot with the trend badge so a row
            of cards showed a green badge on one and a grey box on the rest.
            Top-right is now real data or nothing.

            The label was small-uppercase-tracking-wider; it is now sentence
            case. Four shouting labels above four large figures competed with
            the numbers they were labelling. This also RELIEVES the width
            problem uppercase created — sentence case is narrower, so
            "Candidates" and "Interviews" no longer depend on the KPI grid
            dropping to two across on a phone to avoid truncating mid-word. */}
        <span className="flex items-center gap-1.5 min-w-0">
          {/* No icon: the label already says what it is (the prop is kept so
              no caller breaks). */}
          <span className="text-xs text-secondary truncate">{label}</span>
        </span>
        {trend && (
          <span className={cn(
            'inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-2xs font-semibold shrink-0',
            trendGood ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'
          )}>
            <TrendArrow className="w-3 h-3" />{trend.label}
          </span>
        )}
      </div>

      {/* The figure gets the whole width. It used to share a row with the
          sparkline and `truncate`, so on a four-across grid "$304,612" rendered
          as "$304,6…" — a number with its last digits cut off is worse than no
          number. The sparkline moves down beside the quiet sub-line, where
          giving way costs nothing. */}
      {/* The figure is black. Colour is kept for BAD news only (a negative
          balance, an overdue total) — a dashboard of green numbers says
          nothing, because when everything is highlighted nothing is. The
          sparkline still carries the tone. */}
      <div className={cn('mt-1.5 text-xl sm:text-2xl font-normal tracking-tight tabular-nums whitespace-nowrap',
        tone && /danger|warning/.test(tone) ? tone : 'text-primary')}>
        {value}
      </div>
      {(sub || (spark && spark.length >= 2)) && (
        // Wraps rather than truncates: on a half-width phone card the sparkline
        // squeezed the sub-line to "Paid i…"; now it drops beneath it instead.
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-h-[22px]">
          <div className="min-w-0 text-xs font-medium text-tertiary truncate">{sub}</div>
          {spark && spark.length >= 2 && (
            <span className={cn('shrink-0', tone || 'text-tertiary')}><Sparkline data={spark} /></span>
          )}
        </div>
      )}

      {footer && <div className="mt-2">{footer}</div>}
    </>
  );

  const base = cn(
    'block card-surface p-4 sm:p-5',
    interactive && 'group hover:ring-strong hover:shadow-elevated transition-all',
    className
  );

  return href ? <Link href={href} className={base}>{inner}</Link> : <div className={base}>{inner}</div>;
}

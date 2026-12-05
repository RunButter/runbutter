import type { FinanceSeriesPoint } from '@/lib/crm/data';

// Lightweight grouped-bar chart (revenue vs costs) rendered as inline SVG — no
// charting dependency, scales to its container, matches the clean shell styling.
const REVENUE = 'hsl(var(--text-primary))';
const COSTS = 'hsl(var(--border-strong))';

const kfmt = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${Math.round(n)}`);

export default function FinanceChart({ series }: { series: FinanceSeriesPoint[] }) {
  // The y labels get their own gutter on the left. They used to sit at the
  // right edge INSIDE the plot, where the last month's bars painted over them.
  const W = 760, H = 260, padTop = 18, padBottom = 30, padX = 8, padL = 40;
  const plotW = W - padL - padX;
  const plotH = H - padTop - padBottom;
  const n = Math.max(series.length, 1);
  const max = Math.max(1, ...series.map((p) => Math.max(p.revenue, p.costs)));

  const groupW = plotW / n;
  const barW = Math.min(24, groupW * 0.3);
  const gap = barW * 0.34;
  const pairW = barW * 2 + gap;
  const yOf = (v: number) => padTop + plotH - (v / max) * plotH;
  const grid = [0, 0.25, 0.5, 0.75, 1];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ height: 'auto' }} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Revenue versus costs by month">
      {/* gridlines + y labels */}
      {grid.map((f) => {
        const y = padTop + plotH * (1 - f);
        return (
          <g key={f}>
            <line x1={padL} y1={y} x2={W - padX} y2={y} stroke="hsl(var(--border-subtle))" strokeWidth={1} />
            <text x={padL - 6} y={y + 3} textAnchor="end" fontSize={9} fill="hsl(var(--text-tertiary))" className="tabular-nums">{kfmt(max * f)}</text>
          </g>
        );
      })}

      {series.map((p, i) => {
        const groupX = padL + i * groupW;
        const pairX = groupX + (groupW - pairW) / 2;
        const rY = yOf(p.revenue), cY = yOf(p.costs);
        const baseY = padTop + plotH;
        return (
          <g key={p.month}>
            <rect x={pairX} y={rY} width={barW} height={Math.max(0, baseY - rY)} rx={3} fill={REVENUE}>
              <title>{`${p.label} · Revenue ${kfmt(p.revenue)}`}</title>
            </rect>
            <rect x={pairX + barW + gap} y={cY} width={barW} height={Math.max(0, baseY - cY)} rx={3} fill={COSTS}>
              <title>{`${p.label} · Costs ${kfmt(p.costs)}`}</title>
            </rect>
            <text x={groupX + groupW / 2} y={H - 10} textAnchor="middle" fontSize={10} fill="hsl(var(--text-tertiary))">{p.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

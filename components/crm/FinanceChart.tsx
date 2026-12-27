'use client';

import { useEffect, useRef, useState } from 'react';
import type { FinanceSeriesPoint } from '@/lib/crm/data';
import { money } from '@/lib/money';

// Lightweight grouped-bar chart (revenue vs costs) rendered as inline SVG — no
// charting dependency, scales to its container, matches the clean shell styling.
const REVENUE = 'hsl(var(--chart-1))';
const COSTS = 'hsl(var(--chart-2))';

const kfmt = (n: number) => money(n, undefined, { compact: true });

export default function FinanceChart({ series }: { series: FinanceSeriesPoint[] }) {
  // The y labels get their own gutter on the left. They used to sit at the
  // right edge INSIDE the plot, where the last month's bars painted over them.
  // Drawn at the container's REAL width, so a label is 11px everywhere. A fixed
  // viewBox scaled the text with the chart: 4px on a phone, 15px on a desktop.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w > 0) setW(w); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = Math.round(Math.min(320, Math.max(190, W * 0.34)));
  const padTop = 18, padBottom = 30, padX = 8, padL = 58;
  const plotW = W - padL - padX;
  const plotH = H - padTop - padBottom;
  const n = Math.max(series.length, 1);
  const max = Math.max(1, ...series.map((p) => Math.max(p.revenue, p.costs)));

  const groupW = plotW / n;
  const barW = Math.min(24, groupW * 0.3);
  const every = Math.ceil(34 / groupW); // month names that would touch are thinned out
  const gap = barW * 0.34;
  const pairW = barW * 2 + gap;
  const yOf = (v: number) => padTop + plotH - (v / max) * plotH;
  const grid = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div ref={box} className="w-full overflow-hidden">
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label="Revenue versus costs by month">
      {/* gridlines + y labels */}
      {grid.map((f) => {
        const y = padTop + plotH * (1 - f);
        return (
          <g key={f}>
            <line x1={padL} y1={y} x2={W - padX} y2={y} stroke="hsl(var(--border-subtle))" strokeWidth={1} />
            <text x={padL - 6} y={y + 4} textAnchor="end" fontSize={11} fill="hsl(var(--text-tertiary))" className="tabular-nums">{kfmt(max * f)}</text>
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
            {(n - 1 - i) % every === 0 && <text x={groupX + groupW / 2} y={H - 10} textAnchor="middle" fontSize={11} fill="hsl(var(--text-tertiary))">{p.label}</text>}
          </g>
        );
      })}
    </svg>
    </div>
  );
}

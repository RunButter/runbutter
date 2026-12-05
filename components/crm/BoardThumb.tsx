'use client';

import type { PreviewNode } from '@/lib/crm/mindmaps';

/**
 * A board drawn small, as SVG, from the preview mind_map_preview computes in SQL.
 * No canvas library and no image: the gallery shows twelve boards and should cost
 * twelve tiny SVGs, not twelve React Flow instances.
 *
 * Stickies keep their colour, frames are hairline boxes, text is a grey line and
 * boxes are white cards — enough to recognise a board at a glance, which is the
 * whole job of a thumbnail.
 */
export default function BoardThumb({ nodes, className = '' }: { nodes?: PreviewNode[]; className?: string }) {
  const list = nodes ?? [];
  if (list.length === 0) {
    return <div className={`wb-dots ${className}`} aria-hidden />;
  }
  const minX = Math.min(...list.map((n) => n.x));
  const minY = Math.min(...list.map((n) => n.y));
  const maxX = Math.max(...list.map((n) => n.x + n.w));
  const maxY = Math.max(...list.map((n) => n.y + n.h));
  const pad = 40;
  const vb = `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`;
  const order = (t: string) => (t === 'frame' ? 0 : t === 'text' ? 2 : 1);

  return (
    <div className={`wb-dots ${className}`} aria-hidden>
      <svg viewBox={vb} preserveAspectRatio="xMidYMid meet" className="w-full h-full">
        {[...list].sort((a, b) => order(a.t) - order(b.t)).map((n, i) => {
          if (n.t === 'frame') {
            return <rect key={i} x={n.x} y={n.y} width={n.w} height={n.h} rx={8}
              fill="hsl(var(--surface-sunken) / 0.6)" stroke="hsl(var(--border-subtle))" strokeWidth={2} />;
          }
          if (n.t === 'text') {
            const big = n.h <= 40 && (n.l ?? '').length < 60 && n.w >= 400;
            return <rect key={i} x={n.x} y={n.y + 4} width={Math.min(n.w, big ? 420 : 160)} height={big ? 14 : 6} rx={3}
              fill={big ? 'hsl(var(--text-primary) / 0.55)' : 'hsl(var(--text-tertiary) / 0.35)'} />;
          }
          if (n.t === 'sticky') {
            return <rect key={i} x={n.x} y={n.y} width={n.w} height={n.h} rx={3}
              fill={`hsl(var(--sticky-${n.c ?? 'yellow'}))`} />;
          }
          return <rect key={i} x={n.x} y={n.y} width={n.w} height={n.h} rx={8}
            fill="hsl(var(--surface))" stroke="hsl(var(--border-strong))" strokeWidth={2} />;
        })}
      </svg>
    </div>
  );
}

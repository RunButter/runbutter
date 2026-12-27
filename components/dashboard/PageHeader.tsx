'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { NAV } from '@/lib/crm/registry';
import { ICON_REGISTRY } from '@/lib/crm/object-icons';

/**
 * The nav entry this page belongs to — LONGEST href match, so /finance/receipts
 * gets Expenses' icon rather than Finance Overview's, the SectionTabs rule.
 * Tabs count as their parent, so every tab of a section wears the same icon.
 */
function navIcon(path: string) {
  let best: { len: number; icon: string } | null = null;
  for (const g of NAV as any[]) for (const it of g.items) {
    for (const href of [it.href, ...((it.tabs ?? []) as { href: string }[]).map((t) => t.href)]) {
      const hit = path === href || path.startsWith(href.endsWith('/') ? href : href + '/');
      if (hit && (!best || href.length > best.len)) best = { len: href.length, icon: it.icon };
    }
  }
  return best ? ICON_REGISTRY[best.icon] : undefined;
}

/** For the few headers that are laid out by hand. Goes inside their <h1>. */
export function NavIcon() {
  const Icon = navIcon(usePathname() || '');
  return Icon ? <Icon className="w-4 h-4 text-tertiary shrink-0" aria-hidden /> : null;
}

// The single page header for every module.
//
// Sits on the CANVAS, not on a white bar with a rule under it. The shell used
// to be a grey rail beside a white page, which read as two panels bolted
// together; now the rail, the header and the page are one surface and the only
// white things are the cards floating on it. A border under the title would put
// the seam straight back.
export default function PageHeader({ title, subtitle, count, badge, children }: {
  title: string;
  /** One short line. Says what the page is for — not a sentence of marketing. */
  subtitle?: string;
  count?: number;
  badge?: ReactNode;
  children?: ReactNode;
}) {
  // ONE GEOMETRY, everything on the centre line. Inside the app the height is
  // 44px whatever the class says (globals.css › main header). The subtitle sits on the same
  // line, quieter, rather than adding a second row that only some pages have.
  //
  // On a phone the row WRAPS (globals.css › header.page-x): the title keeps its
  // line and the actions drop below it, right-aligned, instead of the title
  // shrinking to nothing beside buttons that run off the screen.
  return (
    <header className="h-16 shrink-0 flex items-center gap-3 page-x">
      <div className="min-w-0 max-w-full flex items-center gap-2">
        {/* The page's own nav icon, as in the rail — the header and the rail say
            the same thing, so a glance tells you where you are. */}
        <NavIcon />
        <h1 className="text-md font-medium text-primary truncate">{title}</h1>
        {count !== undefined && (
          <span className="text-2xs font-medium text-tertiary tabular-nums">{count}</span>
        )}
        {badge}
        {subtitle && <p className="hidden md:block text-xs text-tertiary truncate ml-1">{subtitle}</p>}
      </div>
      {children && <div className="ml-auto flex flex-wrap sm:flex-nowrap items-center justify-end gap-1.5 max-w-full sm:shrink-0">{children}</div>}
    </header>
  );
}

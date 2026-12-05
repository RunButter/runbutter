'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { navTabsFor } from '@/lib/crm/registry';

/**
 * The tab strip for a nav entry that folds several screens together
 * (Finance → Overview / KPIs / Forecast). Drawn by the SHELL, not by each page,
 * so a screen that becomes a tab needs no edit and cannot forget the strip —
 * and every tab keeps its own URL, so links and bookmarks still land.
 */
export default function SectionTabs() {
  const pathname = usePathname() || '';
  const hit = navTabsFor(pathname);
  // The LONGEST matching tab is the one you are on: /calendar/booking also
  // starts with /calendar, and lighting both made two tabs look selected.
  const match = (href: string) => pathname === href || pathname.startsWith(href + '/');
  const current = hit?.tabs.filter((t) => match(t.href)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const on = (href: string) => href === current;
  // On a phone the strip scrolls, and the tab you are ON can be the one off the
  // edge (Settings › Integrations › "Telegra…"). Bring it into view on arrival.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>('[aria-current="page"]');
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [pathname]);
  if (!hit) return null;
  return (
    // A toolbar row with a hairline under it, like the page header: tabs are
    // ghost buttons and the current one is a grey lozenge, not a raised pill.
    <nav aria-label={hit.label} className="shrink-0 h-11 flex items-center page-x border-b border-subtle">
      <div ref={strip} className="flex max-w-full overflow-x-auto no-scrollbar items-center gap-1">
        {hit.tabs.map((t) => (
          <Link key={t.href} href={t.href} aria-current={on(t.href) ? 'page' : undefined}
            className={`h-8 px-2.5 inline-flex items-center rounded-md text-sm whitespace-nowrap transition-colors ${
              on(t.href) ? 'bg-surface-hover text-primary font-medium' : 'text-secondary hover:bg-surface-hover hover:text-primary'}`}>
            {t.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

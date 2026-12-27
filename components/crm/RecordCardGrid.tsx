'use client';

import { useMemo, useState } from 'react';
import { CalendarDays, Inbox, Check } from 'lucide-react';
import type { ObjectDef } from '@/lib/crm/types';
import EmptyState from '@/components/ui/EmptyState';
import { FieldValue } from './RecordTable';
import { updateRecord } from '@/lib/crm/data';
import {
  cardGroups, cardCounts, dueBucket, dueText, statusField, isDone, TICK_WORDS, type CardsTab,
} from '@/lib/crm/views';

/**
 * Cards grouped by when they are due — the "what needs me" view, for any object
 * with a date column (and a plain card grid for one without).
 *
 * The checkbox writes the object's own DONE option (paid, done, closed — the first
 * one its form offers, see TICK_WORDS) through update_record. One key, so it is a partial update,
 * which is safe only because of 0088. Objects whose status has no done-like option
 * get no checkbox: a box that cannot mean anything must not be drawn.
 */
export default function RecordCardGrid({ object, rows, dateKey, privy, onOpen, onChanged }: {
  object: ObjectDef;
  rows: any[];
  dateKey?: string;
  privy: string | null;
  onOpen: (r: any) => void;
  onChanged: () => void;
}) {
  const now = useMemo(() => new Date(), []);
  const [tab, setTab] = useState<CardsTab>(() => {
    // Everything finished: open on what there is, not on "Nothing here".
    const c = cardCounts(object, rows, dateKey, now);
    return statusField(object) && rows.length > 0 && c.open === 0 ? 'done' : 'open';
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [doneNow, setDoneNow] = useState<Set<string>>(new Set());

  const primary = object.fields.find((f) => f.primary) || object.fields[0];
  const status = statusField(object);
  const doneOption = useMemo(() => {
    if (!status) return undefined;
    const ff = object.form?.find((f) => f.key === status.key);
    return ff?.options?.find((o) => TICK_WORDS.test(o));
  }, [object, status]);
  const relation = object.fields.find((f) => f.type === 'relation' || f.type === 'avatar' && f !== primary);
  const subtle = object.fields.filter((f) =>
    f !== primary && f !== status && f.key !== dateKey && f !== relation && f.type !== 'image'
    && f.type !== 'relation')
    // An amount is what someone scanning invoices or deals is looking for, so it
    // leads; then whatever the table shows next.
    .sort((a, b) => Number(b.type === 'currency') - Number(a.type === 'currency')).slice(0, 2);

  const counts = useMemo(() => cardCounts(object, rows, dateKey, now), [object, rows, dateKey, now]);
  const groups = useMemo(() => cardGroups(object, rows, dateKey, tab, now), [object, rows, dateKey, tab, now]);

  const tabs: { k: CardsTab; label: string; n: number; on: boolean }[] = [
    { k: 'open', label: status ? 'Open' : 'All', n: status ? counts.open : counts.all, on: true },
    { k: 'due', label: 'Due now', n: counts.due, on: !!dateKey },
    { k: 'upcoming', label: 'Upcoming', n: counts.upcoming, on: !!dateKey },
    { k: 'done', label: 'Done', n: counts.done, on: !!status },
  ];

  const complete = async (r: any) => {
    if (!privy || !status || !doneOption) return;
    setBusy(r.id);
    setDoneNow((s) => new Set(s).add(r.id));
    const { error } = await updateRecord(privy, object.slug, r.id, { [status.key]: doneOption });
    setBusy(null);
    if (error) setDoneNow((s) => { const n = new Set(s); n.delete(r.id); return n; });
    else setTimeout(onChanged, 450);
  };

  if (rows.length === 0) {
    return <EmptyState icon={Inbox} title={`No ${object.plural.toLowerCase()} yet`}
      description={`Add your first ${object.singular.toLowerCase()} with the New button above.`} />;
  }

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="flex items-center gap-1 pb-3" role="tablist" aria-label="Filter">
        {tabs.filter((t) => t.on).map((t) => (
          <button key={t.k} role="tab" aria-selected={tab === t.k} onClick={() => setTab(t.k)}
            className={`h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md text-sm transition-colors ${
              tab === t.k ? 'bg-surface-hover text-primary ring-1 ring-subtle' : 'text-secondary hover:text-primary hover:bg-surface-hover'}`}>
            {t.label}<span className="text-2xs text-tertiary tabular-nums">{t.n}</span>
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 overflow-auto pb-24 space-y-6">
        {groups.every((g) => g.rows.length === 0) && (
          <p className="py-16 text-center text-sm text-tertiary">Nothing here.</p>
        )}
        {groups.filter((g) => g.rows.length).map((g) => (
          <section key={g.key}>
            {g.label && (
              <h3 className={`mb-2 text-xs ${g.key === 'overdue' ? 'text-danger' : 'text-secondary'}`}>
                {g.label} <span className="ml-1 text-tertiary tabular-nums">{g.rows.length}</span>
              </h3>
            )}
            <ul className="grid gap-2.5 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {g.rows.map((r, i) => {
                const b = dateKey ? dueBucket(r[dateKey], now) : 'none';
                const finished = doneNow.has(r.id) || isDone(object, r);
                const when = dateKey ? dueText(r[dateKey], now) : '';
                return (
                  <li key={r.id} className="animate-in fade-in-0 slide-in-from-bottom-1 duration-200 fill-mode-both"
                    style={{ animationDelay: `${Math.min(i, 16) * 15}ms` }}>
                    <div role="button" tabIndex={0} onClick={() => onOpen(r)}
                      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(r); }}
                      className={`h-full rounded-lg bg-surface ring-1 ring-subtle px-3.5 py-3 cursor-pointer hover:ring-strong hover:shadow-card transition-all ${finished ? 'opacity-60' : ''}`}>
                      <div className="flex items-start gap-2.5 min-w-0">
                        {doneOption && privy && (
                          <button onClick={(e) => { e.stopPropagation(); if (!finished) complete(r); }}
                            disabled={busy === r.id || finished}
                            aria-label={finished ? 'Done' : `Mark ${doneOption}`} title={finished ? 'Done' : `Mark ${doneOption}`}
                            className={`mt-0.5 h-4 w-4 shrink-0 rounded-[4px] ring-1 inline-flex items-center justify-center transition-colors ${
                              finished ? 'bg-accent ring-accent text-accent-fg' : 'ring-strong hover:ring-accent bg-surface'}`}>
                            {finished && <Check className="w-3 h-3" strokeWidth={3} />}
                          </button>
                        )}
                        <span className={`min-w-0 flex-1 text-sm text-primary truncate ${finished ? 'line-through decoration-tertiary' : ''}`}>
                          <FieldValue field={primary} row={r} />
                        </span>
                      </div>
                      {subtle.length > 0 && (
                        <p className="mt-1.5 text-xs text-tertiary truncate">
                          {subtle.map((f, k) => r[f.key] !== null && r[f.key] !== undefined && r[f.key] !== ''
                            ? <span key={f.key}>{k > 0 && ' · '}<FieldValue field={f} row={r} /></span> : null)}
                        </p>
                      )}
                      <div className="mt-2.5 flex items-center gap-2 min-w-0 text-xs">
                        {when && (
                          <span className={`inline-flex items-center gap-1 ${b === 'overdue' && !finished ? 'text-danger' : b === 'today' ? 'text-warning' : 'text-secondary'}`}>
                            <CalendarDays className="w-3.5 h-3.5" /> {when}
                          </span>
                        )}
                        {relation && r[relation.key] && (
                          <span className="min-w-0 truncate text-secondary"><FieldValue field={relation} row={r} /></span>
                        )}
                        {status && r[status.key] && (
                          <span className="ml-auto shrink-0"><FieldValue field={status} row={r} /></span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { Trash2, Download, X, Loader2, Inbox, ChevronRight } from 'lucide-react';
import EmptyState from '@/components/ui/EmptyState';
import type { ObjectDef, FieldDef } from '@/lib/crm/types';
import Badge, { toneFor, iconFor } from '@/components/ui/Badge';
import { useDialog } from '@/components/ui/Dialog';
import CompanyLogo from './CompanyLogo';
import { fmtDay } from '@/lib/utils';
import { money, sumByCurrency } from '@/lib/money';

export function FieldValue({ field, row }: { field: FieldDef; row: any }) {
  const v = row[field.key];
  if (field.type === 'image') {
    return v
      ? <img src={String(v)} alt="" className="w-6 h-6 rounded object-cover border border-subtle" />
      : <div className="w-6 h-6 rounded bg-surface-hover border border-subtle" />;
  }
  if (v === null || v === undefined || v === '') return <span className="text-tertiary">—</span>;

  switch (field.type) {
    case 'avatar':
      // CompanyLogo falls back to initials on its own when there's no domain
      // to look up, so every object keeps the same avatar treatment.
      return (
        <div className="flex items-center gap-2 min-w-0">
          <CompanyLogo name={String(v)} domain={row.domain} size={20} />
          <span className="font-medium text-primary truncate">{v}</span>
        </div>
      );
    case 'tags':
      return <Badge tone={toneFor(String(v))} icon={iconFor(String(v))}>{String(v).replace(/_/g, ' ')}</Badge>;
    case 'relation':
      // A custom object stores the link as a uuid and SQL resolves the name
      // beside it (0089). Built-ins already send the name in this column, so
      // the fallback is the normal path for them, not a degraded one.
      return <span className="text-secondary truncate">{row[`${field.key}_label`] ?? v}</span>;
    case 'currency':
      return <span className="font-mono text-primary">{money(v, row.currency)}</span>;
    case 'date':
      return <span className="text-secondary tabular-nums whitespace-nowrap">{fmtDay(v)}</span>;
    case 'number': {
      return <span className="font-mono text-secondary">{Number(v).toLocaleString()}</span>;
    }
    default:
      return <span className="text-secondary truncate">{String(v)}</span>;
  }
}

/*
 * The "Calculate" row: one footer cell per column, clicked to cycle through
 * what that column can honestly summarise. Numbers sum/average/min/max;
 * everything else counts filled or empty cells. Computed over the rows on
 * screen (after search and filters), because a total that disagrees with the
 * visible list is the one number nobody can explain. Remembered per object.
 */
type Calc = '' | 'sum' | 'avg' | 'min' | 'max' | 'filled' | 'empty';
const CALC_LABEL: Record<Calc, string> = { '': 'Calculate', sum: 'Sum', avg: 'Average', min: 'Min', max: 'Max', filled: 'Filled', empty: 'Empty' };
const isNumeric = (f: FieldDef) => f.type === 'currency' || f.type === 'number';
const cycleFor = (f: FieldDef): Calc[] => (isNumeric(f) ? ['', 'sum', 'avg', 'min', 'max'] : ['', 'filled', 'empty']);
const blank = (v: unknown) => v === null || v === undefined || v === '';

function calculate(f: FieldDef, rows: any[], c: Calc): string {
  if (!c) return '';
  if (c === 'filled' || c === 'empty') {
    const n = rows.filter((r) => (c === 'empty') === blank(r[f.key])).length;
    return n.toLocaleString();
  }
  if (f.type === 'currency' && new Set(rows.filter((r) => !blank(r[f.key])).map((r) => r.currency || '')).size > 1) {
    // Different currencies do not add up, average or compare.
    return c === 'sum' ? sumByCurrency(rows.filter((r) => !blank(r[f.key])).map((r) => ({ amount: Number(r[f.key]), currency: r.currency }))) : 'Mixed';
  }
  const nums = rows.filter((r) => !blank(r[f.key])).map((r) => Number(r[f.key])).filter((n) => Number.isFinite(n));
  if (nums.length === 0) return '—';
  const v = c === 'sum' ? nums.reduce((a, b) => a + b, 0)
    : c === 'avg' ? nums.reduce((a, b) => a + b, 0) / nums.length
    : c === 'min' ? Math.min(...nums) : Math.max(...nums);
  if (f.type === 'currency') return money(Math.round(v * 100) / 100, rows.find((r) => r.currency)?.currency);
  return v.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function useCalcs(slug: string) {
  const key = 'rb-calc:' + slug;
  const [calcs, setCalcs] = useState<Record<string, Calc>>({});
  useEffect(() => {
    try { setCalcs(JSON.parse(localStorage.getItem(key) || '{}')); } catch { setCalcs({}); }
  }, [key]);
  const cycle = (f: FieldDef) => setCalcs((prev) => {
    const order = cycleFor(f);
    const next = { ...prev, [f.key]: order[(order.indexOf(prev[f.key] ?? '') + 1) % order.length] };
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  return { calcs, cycle };
}

export default function RecordTable({ object, rows, onRowClick, canDelete, onDeleteSelected, onExportSelected }: {
  object: ObjectDef; rows: any[]; onRowClick?: (row: any) => void;
  canDelete?: boolean;
  onDeleteSelected?: (ids: string[]) => Promise<void>;
  onExportSelected?: (rows: any[]) => void;
}) {
  const { confirm: confirmDialog } = useDialog();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const headRef = useRef<HTMLInputElement>(null);

  // Prune selection to ids still present (after filtering/reload).
  useEffect(() => {
    setSelected((s) => {
      if (s.size === 0) return s;
      const valid = new Set(rows.map((r) => r.id));
      const next = new Set([...s].filter((id) => valid.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [rows]);

  const allSelected = rows.length > 0 && selected.size === rows.length;
  useEffect(() => { if (headRef.current) headRef.current.indeterminate = selected.size > 0 && !allSelected; }, [selected, allSelected]);

  const toggle = (id: string) =>
    setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)));
  const clear = () => setSelected(new Set());

  const selectedRows = rows.filter((r) => selected.has(r.id));

  const doDelete = async () => {
    if (!onDeleteSelected) return;
    if (!await confirmDialog(`Delete ${selected.size} ${selected.size === 1 ? object.singular.toLowerCase() : object.plural.toLowerCase()}? This can’t be undone.`)) return;
    setBusy(true);
    await onDeleteSelected([...selected]);
    setBusy(false);
    clear();
  };

  // A phone gets a list of cards rather than a table to swipe sideways: on a
  // 390px screen a five-column table showed two columns and cut the second
  // mid-word ("Senic…"). Rendered INSTEAD of the table, not beside it, so a
  // long list is not in the DOM twice.
  const phone = usePhone();
  const { calcs, cycle } = useCalcs(object.slug);
  if (phone) return <RecordCards object={object} rows={rows} onRowClick={onRowClick} />;

  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-sm border-separate border-spacing-0">
        <thead>
          <tr>
            <th className="sticky top-0 z-10 bg-surface w-10 px-3 h-9 border-b border-r border-subtle">
              <input ref={headRef} type="checkbox" checked={allSelected} onChange={toggleAll} className="rounded border-strong accent-accent cursor-pointer" />
            </th>
            {object.fields.map((f) => (
              <th key={f.key} style={{ minWidth: f.width }}
                className={`sticky top-0 z-10 bg-surface px-3 h-9 text-xs font-normal text-secondary border-b border-r border-subtle last:border-r-0 whitespace-nowrap ${f.align === 'right' ? 'text-right' : 'text-left'}`}>
                {f.label}
              </th>
            ))}
            {/* Spacer for the row-open chevron below. */}
            {onRowClick && <th className="sticky top-0 z-10 bg-surface w-9 border-b border-subtle" aria-hidden />}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, idx) => {
            const on = selected.has(r.id);
            return (
              <tr key={r.id} onClick={() => onRowClick?.(r)}
                className={`group transition-colors ${onRowClick ? 'cursor-pointer' : ''} ${on ? 'bg-accent/[0.06]' : 'hover:bg-surface-hover'}`}>
                {/* The row number until you reach for the row, then its checkbox —
                    a spreadsheet's left gutter, so a long list is countable at a
                    glance and selection costs no extra column. */}
                <td className="relative px-3 h-10 border-b border-r border-subtle text-center" onClick={(e) => e.stopPropagation()}>
                  <span className={`text-2xs text-tertiary tabular-nums transition-opacity ${on ? 'opacity-0' : 'group-hover:opacity-0'}`}>{idx + 1}</span>
                  <input type="checkbox" checked={on} onChange={() => toggle(r.id)} aria-label="Select row"
                    className={`absolute inset-0 m-auto rounded border-strong accent-accent cursor-pointer transition-opacity ${on ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`} />
                </td>
                {object.fields.map((f) => (
                  <td key={f.key} className={`px-3 h-10 border-b border-r border-subtle last:border-r-0 ${f.align === 'right' ? 'text-right' : ''}`}>
                    <FieldValue field={f} row={r} />
                  </td>
                ))}
                {/* Rows have been clickable all along with nothing to say so —
                    cursor:pointer is invisible until you are already hovering the
                    right place. A chevron that fades in on hover or keyboard
                    focus makes "this opens" discoverable without adding a column
                    of permanent visual noise. */}
                {onRowClick && (
                  <td className="px-2 h-10 border-b border-subtle text-right">
                    <ChevronRight className="w-4 h-4 text-tertiary opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity inline-block" />
                  </td>
                )}
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td colSpan={object.fields.length + (onRowClick ? 2 : 1)}>
                <EmptyState
                  icon={Inbox}
                  title={`No ${object.plural.toLowerCase()} yet`}
                  description={`Add your first ${object.singular.toLowerCase()} with the New button above — or import an existing list.`}
                />
              </td>
            </tr>
          )}
        </tbody>
        {rows.length > 0 && (
          <tfoot className="group/foot">
            <tr>
              <td className="sticky bottom-0 z-10 bg-surface h-9 border-t border-r border-subtle" />
              {object.fields.map((f) => {
                const c = calcs[f.key] ?? '';
                return (
                  <td key={f.key} className={`sticky bottom-0 z-10 bg-surface h-9 px-1.5 border-t border-r border-subtle last:border-r-0 ${f.align === 'right' ? 'text-right' : ''}`}>
                    <button type="button" onClick={() => cycle(f)} title="Click to change the calculation"
                      className={`max-w-full h-7 px-1.5 rounded inline-flex items-center gap-1.5 text-xs transition-all hover:bg-surface-hover ${c ? 'text-primary' : 'text-tertiary opacity-0 group-hover/foot:opacity-100 focus:opacity-100'}`}>
                      <span className="text-2xs text-tertiary">{CALC_LABEL[c]}</span>
                      {c && <span className="tabular-nums font-mono truncate">{calculate(f, rows, c)}</span>}
                    </button>
                  </td>
                );
              })}
              {onRowClick && <td className="sticky bottom-0 z-10 bg-surface border-t border-subtle" aria-hidden />}
            </tr>
          </tfoot>
        )}
      </table>

      {/* Floating bulk-action bar */}
      {selected.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1 bg-surface border border-strong rounded-lg shadow-popover pl-3 pr-1.5 py-1.5 text-sm animate-in fade-in slide-in-from-bottom-2 duration-150">
          <span className="font-medium text-primary tabular-nums">{selected.size} selected</span>
          <button onClick={clear} className="text-tertiary hover:text-primary text-xs ml-1 mr-1">clear</button>
          <span className="w-px h-5 bg-subtle" />
          {onExportSelected && (
            <button onClick={() => onExportSelected(selectedRows)}
              className="h-7 px-2 inline-flex items-center gap-1.5 rounded-md font-medium text-secondary hover:bg-surface-hover hover:text-primary transition-colors"><Download className="w-3.5 h-3.5" /> Export</button>
          )}
          {onDeleteSelected && canDelete && (
            <button onClick={doDelete} disabled={busy}
              className="h-7 px-2 inline-flex items-center gap-1.5 rounded-md font-medium text-danger hover:bg-danger/10 transition-colors disabled:opacity-50">
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Delete
            </button>
          )}
          <button onClick={clear} aria-label="Close" className="h-7 w-7 inline-flex items-center justify-center rounded-md text-tertiary hover:bg-surface-hover"><X className="w-4 h-4" /></button>
        </div>
      )}
    </div>
  );
}

/** Below Tailwind's `sm` (640px). Starts false so the server and the first paint agree. */
function usePhone(): boolean {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const update = () => setPhone(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return phone;
}

/**
 * One card per record: the name on top, then up to three fields that have a
 * value, each with its label — a bare "PL5260…" means nothing without
 * "Tax ID" beside it. Bulk select stays a desktop task: there is no hover on
 * a phone, so the table's fade-in checkboxes were invisible there anyway.
 */
function RecordCards({ object, rows, onRowClick }: { object: ObjectDef; rows: any[]; onRowClick?: (row: any) => void }) {
  const primary = object.fields.find((f) => f.primary) || object.fields[0];
  const rest = object.fields.filter((f) => f !== primary && f.type !== 'image');
  if (rows.length === 0) {
    return (
      <div className="card-surface">
        <EmptyState icon={Inbox} title={`No ${object.plural.toLowerCase()} yet`}
          description={`Add your first ${object.singular.toLowerCase()} with the New button above — or import an existing list.`} />
      </div>
    );
  }
  return (
    // Its own scroll box: the page gives the table a fixed-height area, and the
    // bottom padding keeps the last card clear of the floating Copilot button.
    <ul className="h-full overflow-auto space-y-2 px-3 pt-2 pb-24">
      {rows.map((r) => {
        const shown = rest.filter((f) => r[f.key] !== null && r[f.key] !== undefined && r[f.key] !== '').slice(0, 3);
        return (
          <li key={r.id}>
            <button type="button" onClick={() => onRowClick?.(r)} disabled={!onRowClick}
              className="w-full text-left card-surface px-3.5 py-3 active:bg-surface-hover transition-colors">
              <span className="flex items-center gap-2 min-w-0">
                <span className="min-w-0 flex-1 text-sm"><FieldValue field={primary} row={r} /></span>
                {onRowClick && <ChevronRight className="w-4 h-4 text-tertiary shrink-0" />}
              </span>
              {shown.length > 0 && (
                <span className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  {shown.map((f) => (
                    <span key={f.key} className="contents">
                      <span className="text-tertiary">{f.label}</span>
                      <span className="min-w-0 truncate"><FieldValue field={f} row={r} /></span>
                    </span>
                  ))}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

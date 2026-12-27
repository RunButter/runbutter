'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { rpc } from '@/lib/rpc';
import { getWorkspace, clearWorkspaceCache } from '@/lib/crm/data';
import { CURRENCIES, money } from '@/lib/money';
import Button from '@/components/ui/Button';

/**
 * The currency a company reports in: what totals are added up in, and what a new
 * invoice, expense or deal starts as.
 *
 * Changing it asks ONE question, because the two answers do opposite things to
 * the same rows: "these amounts were always in złoty" fixes the label, "they
 * really are dollars" converts them. Guessing wrong is a factor of four.
 */
export default function CurrencyPicker({ privy, compact }: { privy: string | null; compact?: boolean }) {
  const [ws, setWs] = useState<{ id: string; role: string; base: string } | null>(null);
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (privy) getWorkspace(privy).then((w) => w && setWs({ id: w.id, role: w.role, base: w.base_currency }));
  }, [privy]);
  useEffect(() => {
    if (!next) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setNext(''); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [next]);

  if (!ws) return null;
  const canEdit = ws.role === 'owner' || ws.role === 'admin';

  const apply = async (relabel: boolean) => {
    if (!privy) return;
    setBusy(true); setError('');
    const { error: e } = await rpc('set_workspace_currency', { p_privy: privy, p_workspace: ws.id, p_currency: next, p_relabel: relabel });
    if (e) {
      setBusy(false);
      setError(/could not find|does not exist|PGRST202/i.test(e.message) ? 'Currencies need migration 0142 — run it first.' : e.message);
      return;
    }
    // Every total on screen, and the workspace memo, is in the old one.
    clearWorkspaceCache();
    window.location.reload();
  };

  return (
    <>
      <select value={ws.base} disabled={!canEdit} onChange={(e) => { setError(''); setNext(e.target.value); }}
        aria-label="Reporting currency" title={canEdit ? 'Reporting currency' : 'Only an owner or admin can change the currency'}
        className={`${compact ? 'h-7 px-2 text-xs' : 'h-9 px-3 text-sm w-full'} rounded-md bg-surface ring-1 ring-subtle text-primary tabular-nums disabled:opacity-60`}>
        {[...new Set([ws.base, ...CURRENCIES])].map((c) => <option key={c} value={c}>{c}</option>)}
      </select>

      {next && next !== ws.base && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onClick={() => !busy && setNext('')}>
          <div role="dialog" aria-modal="true" aria-labelledby="cur-title" onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-surface rounded-xl ring-1 ring-subtle shadow-popover p-5">
            <h2 id="cur-title" className="text-base font-medium text-primary">Switch to {next}</h2>
            <p className="mt-1.5 text-sm text-secondary">What are the amounts already entered as {ws.base}?</p>
            <div className="mt-4 space-y-2">
              {[
                { relabel: true, t: `They were ${next} all along`, d: `${money(1000, ws.base)} becomes ${money(1000, next)}. Only the label changes.` },
                { relabel: false, t: `They really are ${ws.base}`, d: `They stay ${ws.base}, and totals convert them at the European Central Bank rate for each date.` },
              ].map((o) => (
                <button key={o.t} disabled={busy} onClick={() => apply(o.relabel)}
                  className="w-full text-left rounded-lg ring-1 ring-subtle px-3.5 py-3 hover:bg-surface-hover disabled:opacity-50">
                  <span className="block text-sm font-medium text-primary">{o.t}</span>
                  <span className="block mt-0.5 text-xs text-tertiary">{o.d}</span>
                </button>
              ))}
            </div>
            {error && <p className="mt-3 text-xs text-danger">{error}</p>}
            <div className="mt-4 flex justify-end"><Button variant="secondary" onClick={() => setNext('')} disabled={busy}>Cancel</Button></div>
          </div>
        </div>
      )}
    </>
  );
}

/** Said wherever a total leaves something out, because a short total looks exactly like a small one. */
export function UnconvertedNote({ n, what = 'invoice or expense' }: { n: number; what?: string }) {
  return (
    <p className="rounded-lg ring-1 ring-warning/30 bg-warning/10 px-3 py-2 text-xs text-secondary">
      {n} {n === 1 ? `${what} is` : `${what.replace(' or ', 's or ')}s are`} in a currency with no exchange rate for that date, so {n === 1 ? 'it is' : 'they are'} not in these totals.{' '}
      <Link href="/finance/kpis" className="underline hover:text-primary">See which currencies</Link>
    </p>
  );
}

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usePrivy } from '@privy-io/react-auth';
import {
  Presentation, Plus, Loader2, Trash2, AlertCircle, Search, LayoutGrid, List, LayoutTemplate, X,
} from 'lucide-react';
import { getWorkspace, loadRecords, type WorkspaceContext } from '@/lib/crm/data';
import {
  loadMindMaps, createWhiteboard, deleteMindMap, type MindMapSummary,
} from '@/lib/crm/mindmaps';
import { BOARD_TEMPLATES, boardTitle, personalise, type BoardTemplate } from '@/lib/whiteboards/templates';
import { useLiveRefresh } from '@/lib/crm/live';
import { useDialog } from '@/components/ui/Dialog';
import EmptyState from '@/components/ui/EmptyState';
import AppLoading from '@/components/ui/AppLoading';
import CompanyLogo from '@/components/crm/CompanyLogo';
import BoardThumb from '@/components/crm/BoardThumb';

/** "3 h ago", "Yesterday", "2 days ago" — then a date. */
function ago(s: string) {
  const d = new Date(s).getTime();
  const m = Math.round((Date.now() - d) / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

const VIEW_KEY = 'rb-boards-view';

export default function WhiteboardsPage() {
  const { confirm: confirmDialog, notify } = useDialog();
  const { ready, authenticated, user } = usePrivy();
  const privy = authenticated && user ? user.id : null;
  const router = useRouter();

  const [ws, setWs] = useState<WorkspaceContext | null>(null);
  const [maps, setMaps] = useState<MindMapSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [picker, setPicker] = useState(false);
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);
  const [company, setCompany] = useState('');

  useEffect(() => { const v = localStorage.getItem(VIEW_KEY); if (v === 'list' || v === 'grid') setView(v); }, []);
  const pickView = (v: 'grid' | 'list') => { setView(v); localStorage.setItem(VIEW_KEY, v); };

  const load = useCallback(async () => {
    if (!privy) { setLoading(false); return; }
    const w = await getWorkspace(privy);
    setWs(w);
    if (w) {
      const { maps: rows, error: err } = await loadMindMaps(privy, w.id);
      setMaps(rows);
      setError(err || '');
    }
    setLoading(false);
  }, [privy]);
  useEffect(() => { if (ready) load(); }, [ready, load]);
  useLiveRefresh(['whiteboards'], load);

  // Companies only when the picker opens: most visits never link a board.
  useEffect(() => {
    if (!picker || !privy || companies.length) return;
    loadRecords(privy, 'companies').then((r) => {
      if (r.live) setCompanies(r.rows.map((x: any) => ({ id: x.id, name: x.name })).filter((x) => x.name)
        .sort((a, b) => a.name.localeCompare(b.name)));
    });
  }, [picker, privy, companies.length]);

  const create = async (t?: BoardTemplate) => {
    if (!privy || !ws) return;
    setCreating(t?.key ?? 'blank');
    const co = companies.find((c) => c.id === company) ?? null;
    const title = t ? boardTitle(t, t.perCustomer ? co?.name : null) : 'Untitled board';
    const graph = t ? personalise(t.build(), t.perCustomer ? co?.name : null) : undefined;
    const { id, error: err } = await createWhiteboard(privy, ws.id, title, graph, t?.perCustomer || !t ? co?.id ?? null : null);
    setCreating(null);
    if (err && !id) { setError(err); return; }
    router.push(`/maps/${id}`);
  };

  const remove = async (m: MindMapSummary) => {
    if (!privy) return;
    if (!await confirmDialog({
      title: `Delete “${m.title}”?`,
      body: 'The board and everything on it is removed permanently.',
      danger: true, confirmLabel: 'Delete',
    })) return;
    const { error: err } = await deleteMindMap(privy, m.id);
    if (err) { notify({ title: 'Could not delete', body: err }); return; }
    setMaps((ms) => ms.filter((x) => x.id !== m.id));
  };

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return maps;
    return maps.filter((m) => m.title.toLowerCase().includes(t) || (m.organization_name ?? '').toLowerCase().includes(t));
  }, [maps, q]);

  const canAct = !!(privy && ws);

  return (
    <>
      <header className="h-11 shrink-0 flex items-center gap-2 page-x border-b border-subtle">
        <Presentation className="w-4 h-4 text-tertiary" />
        <h1 className="text-sm font-medium text-primary">Whiteboards</h1>
        <span className="text-2xs text-tertiary tabular-nums">{maps.length || ''}</span>
      </header>

      <div className="h-12 shrink-0 flex items-center gap-2 page-x">
        <div className="inline-flex rounded-md ring-1 ring-subtle p-0.5" role="group" aria-label="View">
          {([['grid', LayoutGrid], ['list', List]] as const).map(([v, Icon]) => (
            <button key={v} onClick={() => pickView(v)} aria-pressed={view === v} aria-label={`${v} view`}
              className={`h-6 w-7 inline-flex items-center justify-center rounded-[5px] transition-colors ${view === v ? 'bg-surface-hover text-primary' : 'text-tertiary hover:text-primary'}`}>
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
        </div>
        <label className="relative">
          <span className="sr-only">Search boards</span>
          <Search className="w-3.5 h-3.5 text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search boards"
            className="h-8 w-48 sm:w-64 pl-8 pr-2 rounded-md bg-surface ring-1 ring-subtle text-sm text-primary placeholder:text-tertiary outline-none focus:ring-strong" />
        </label>
        {canAct && (
          <div className="ml-auto flex items-center gap-2">
            <button onClick={() => setPicker(true)} className="btn btn-secondary h-8">
              <LayoutTemplate className="w-4 h-4" /> <span className="hidden sm:inline">Templates</span>
            </button>
            <button onClick={() => create()} disabled={!!creating} className="btn btn-primary h-8">
              {creating === 'blank' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} New board
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto page-x pb-8">
        {error && (
          <div className="mb-3 flex items-start gap-2 rounded-lg bg-danger/10 text-danger px-3 py-2 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0 mt-px" /> <span>{error}</span>
          </div>
        )}

        {loading ? (
          <AppLoading />
        ) : !privy ? (
          <EmptyState icon={Presentation} title="Sign in to see your boards" />
        ) : maps.length === 0 ? (
          <EmptyState
            icon={Presentation}
            title="No boards yet"
            description="Plan a renewal, map stakeholders or run a QBR — start from a template or a blank canvas."
            action={
              <div className="flex gap-2">
                <button onClick={() => setPicker(true)} className="btn btn-secondary h-8"><LayoutTemplate className="w-4 h-4" /> Templates</button>
                <button onClick={() => create()} className="btn btn-primary h-8"><Plus className="w-4 h-4" /> New board</button>
              </div>
            }
          />
        ) : shown.length === 0 ? (
          <p className="py-16 text-center text-sm text-tertiary">No board matches “{q}”.</p>
        ) : view === 'grid' ? (
          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {shown.map((m, i) => (
              <Link key={m.id} href={`/maps/${m.id}`}
                className="group relative rounded-xl ring-1 ring-subtle bg-surface overflow-hidden hover:ring-strong hover:shadow-card transition-all animate-in fade-in-0 slide-in-from-bottom-1 duration-300 fill-mode-both"
                style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }}>
                <BoardThumb nodes={m.preview} className="aspect-[16/9] border-b border-subtle" />
                <div className="px-3 py-2.5">
                  <p className="text-sm text-primary truncate">{m.title}</p>
                  <p className="mt-1 flex items-center gap-1.5 text-2xs text-tertiary min-w-0">
                    {m.organization_name
                      ? <><CompanyLogo name={m.organization_name} domain={m.organization_domain ?? undefined} size={14} /><span className="truncate">{m.organization_name}</span></>
                      : <span>No customer</span>}
                    <span aria-hidden>·</span><span className="shrink-0">{ago(m.updated_at)}</span>
                  </p>
                </div>
                <button
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); remove(m); }}
                  aria-label={`Delete ${m.title}`}
                  className="absolute top-2 right-2 h-7 w-7 inline-flex items-center justify-center rounded-md bg-surface ring-1 ring-subtle text-tertiary hover:text-danger opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </Link>
            ))}
          </div>
        ) : (
          <div className="rounded-xl ring-1 ring-subtle divide-y divide-subtle overflow-hidden">
            {shown.map((m) => (
              <Link key={m.id} href={`/maps/${m.id}`} className="group flex items-center gap-3 px-3 h-14 hover:bg-surface-hover transition-colors">
                <BoardThumb nodes={m.preview} className="w-16 h-10 rounded ring-1 ring-subtle shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-primary truncate">{m.title}</p>
                  <p className="text-2xs text-tertiary truncate">{m.organization_name ?? 'No customer'} · {m.node_count} items</p>
                </div>
                <span className="text-2xs text-tertiary shrink-0">{ago(m.updated_at)}</span>
                <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); remove(m); }} aria-label={`Delete ${m.title}`}
                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-tertiary hover:text-danger opacity-0 group-hover:opacity-100 focus:opacity-100">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </Link>
            ))}
          </div>
        )}
      </div>

      {picker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 animate-in fade-in-0 duration-150" onClick={() => setPicker(false)}>
          <div role="dialog" aria-modal="true" aria-label="Board templates" onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-xl bg-surface shadow-elevated ring-1 ring-subtle animate-in zoom-in-95 fade-in-0 duration-200">
            <div className="h-12 shrink-0 flex items-center gap-3 px-4 border-b border-subtle">
              <h2 className="text-sm font-medium text-primary">Board templates</h2>
              <label className="ml-auto flex items-center gap-2 text-2xs text-secondary">
                For customer
                <select value={company} onChange={(e) => setCompany(e.target.value)}
                  className="h-7 max-w-[12rem] rounded-md bg-surface ring-1 ring-subtle px-2 text-xs text-primary">
                  <option value="">None</option>
                  {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <button onClick={() => setPicker(false)} aria-label="Close" className="h-7 w-7 inline-flex items-center justify-center rounded-md text-tertiary hover:text-primary hover:bg-surface-hover">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="min-h-0 overflow-auto"><div className="p-4 grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
              {BOARD_TEMPLATES.map((t) => {
                const g = t.build();
                const preview = g.nodes.map((n: any) => ({
                  t: n.type, x: n.position.x, y: n.position.y,
                  w: n.style?.width ?? 200, h: n.style?.height ?? (n.data?.size === 'title' ? 32 : 120), c: n.data?.color, l: n.data?.label,
                }));
                return (
                  <button key={t.key} onClick={() => create(t)} disabled={!!creating}
                    className="text-left rounded-lg ring-1 ring-subtle overflow-hidden hover:ring-strong hover:shadow-card transition-all disabled:opacity-60">
                    <BoardThumb nodes={preview} className="aspect-[16/9] border-b border-subtle" />
                    <div className="px-3 py-2.5">
                      <p className="text-sm text-primary flex items-center gap-1.5">
                        {creating === t.key && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{t.name}
                      </p>
                      <p className="mt-0.5 text-2xs text-tertiary line-clamp-2">{t.description}</p>
                    </div>
                  </button>
                );
              })}
            </div></div>
          </div>
        </div>
      )}
    </>
  );
}

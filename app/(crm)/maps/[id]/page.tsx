'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useLiveRefresh } from '@/lib/crm/live';
import { usePrivy } from '@privy-io/react-auth';
import { AlertCircle, Presentation, ChevronRight } from 'lucide-react';
import { loadRecords } from '@/lib/crm/data';
import { loadMindMap, saveMindMap, setMindMapCompany, type MindMapGraph } from '@/lib/crm/mindmaps';
import AppLoading from '@/components/ui/AppLoading';

// React Flow measures the DOM on mount and has no server rendering to do, so
// prerendering it only costs a hydration pass and risks a window reference
// during SSR. Loaded on the client, with a placeholder that holds the height so
// the page doesn't jump when it arrives.
const MindMapCanvas = dynamic(() => import('@/components/crm/MindMapCanvas'), {
  ssr: false,
  loading: () => (
    <AppLoading />
  ),
});

const AUTOSAVE_MS = 1200;

export default function MindMapPage() {
  const { ready, authenticated, user } = usePrivy();
  const privy = authenticated && user ? user.id : null;
  const { id } = useParams<{ id: string }>();

  const [title, setTitle] = useState('');
  const renameSaved = useRef('');
  const [initial, setInitial] = useState<MindMapGraph | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState('');
  const [orgId, setOrgId] = useState<string>('');
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);

  const [drawn, setDrawn] = useState(0);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!ready || !privy || !id) return;
    loadMindMap(privy, id).then(({ map, error: err }) => {
      if (err || !map) { setError(err || 'Map not found.'); return; }
      setTitle(map.title);
      renameSaved.current = map.title;
      setInitial(map.graph);
      setDrawn((n) => n + 1);
      setOrgId(map.organization_id ?? '');
      if (map.organization_id && map.organization_name) setCompanies([{ id: map.organization_id, name: map.organization_name }]);
    });
  }, [ready, privy, id, version]);

  // Debounced autosave. Dragging a box fires a change per frame, so saving on
  // every change would be a request per frame; this collapses a drag into one.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<MindMapGraph | null>(null);

  const flush = useCallback(async () => {
    if (!privy || !id || !pending.current) return;
    const graph = pending.current;
    pending.current = null;
    setSaving(true);
    const { error: err } = await saveMindMap(privy, id, graph);
    setSaving(false);
    if (err) {
      setError(err);
      // Keep what failed to save, so the next change (or leaving) retries it.
      pending.current ??= graph;
      return;
    }
    setError('');
    setSavedAt(`Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
  }, [privy, id]);

  // The Copilot changed this board: show it, in place. An autosave still waiting
  // holds the OLD board and would erase what was just drawn, so it is dropped now,
  // before the reload rather than after it.
  useLiveRefresh([`whiteboard:${id}`], useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    pending.current = null;
    setVersion((n) => n + 1);
  }, []));

  const onDirty = useCallback((g: MindMapGraph) => {
    pending.current = g;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, AUTOSAVE_MS);
  }, [flush]);

  // A pending edit must not die with the page. This is best-effort — the browser
  // gives an unload handler no time for a round trip — but it catches the common
  // case of navigating away a beat after the last change.
  useEffect(() => () => { if (timer.current) { clearTimeout(timer.current); flush(); } }, [flush]);

  const commitTitle = async () => {
    const next = title.trim();
    if (!privy || !id || !next || next === renameSaved.current) return;
    const { error: err } = await saveMindMap(privy, id, undefined, next);
    if (err) setError(err);
    else renameSaved.current = next;
  };

  // The customer list loads on first focus of the picker, not with the board.
  const [listed, setListed] = useState(false);
  const loadCompanies = () => {
    if (listed || !privy) return;
    setListed(true);
    loadRecords(privy, 'companies').then((r) => {
      if (r.live) setCompanies(r.rows.map((x: any) => ({ id: x.id, name: x.name })).filter((x) => x.name)
        .sort((a, b) => a.name.localeCompare(b.name)));
    });
  };
  const pickCompany = async (next: string) => {
    if (!privy || !id) return;
    const prev = orgId;
    setOrgId(next);
    const { error: err } = await setMindMapCompany(privy, id, next || null);
    if (err) { setOrgId(prev); setError(err); }
  };

  return (
    <>
      <header className="h-11 shrink-0 flex items-center gap-1.5 page-x border-b border-subtle page-head">
        <Link href="/maps" className="inline-flex items-center gap-1.5 text-sm text-secondary hover:text-primary rounded px-1 -ml-1">
          <Presentation className="w-4 h-4 text-tertiary" /> <span className="hidden sm:inline">Whiteboards</span>
        </Link>
        <ChevronRight className="w-3.5 h-3.5 text-tertiary shrink-0" />
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          aria-label="Board title"
          className="text-sm font-medium text-primary bg-transparent outline-none rounded px-1 hover:bg-surface-hover focus:bg-surface-hover min-w-0 flex-1 max-w-md"
        />
        <label className="ml-auto flex items-center gap-1.5 text-2xs text-tertiary">
          <span className="hidden sm:inline">Customer</span>
          <select value={orgId} onFocus={loadCompanies} onMouseDown={loadCompanies} onChange={(e) => pickCompany(e.target.value)}
            aria-label="Customer this board is about"
            className="h-7 max-w-[11rem] rounded-md bg-surface ring-1 ring-subtle px-2 text-xs text-primary">
            <option value="">None</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </header>

      {error && (
        <div className="mx-6 mt-4 flex items-start gap-2 rounded-lg bg-danger/10 text-danger px-3 py-2 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0 mt-px" /> <span>{error}</span>
        </div>
      )}

      {/* min-h-0 so the canvas can actually take the remaining height inside a
          flex column — without it the child grows and the page scrolls instead. */}
      <div className="flex-1 min-h-0">
        {!ready || (!initial && !error) ? (
          <AppLoading />
        ) : initial ? (
          <MindMapCanvas key={drawn} initial={initial} saving={saving} savedAt={savedAt} onDirty={onDirty} />
        ) : null}
      </div>
    </>
  );
}

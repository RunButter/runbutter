'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useLiveRefresh } from '@/lib/crm/live';
import { notFound, useParams, useRouter } from 'next/navigation';
import { usePrivy } from '@privy-io/react-auth';
import { Plus, Search, Upload, Download, FileText, Table2, Columns3, CalendarDays, Sparkles, MoreHorizontal, LayoutGrid } from 'lucide-react';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { OBJECTS } from '@/lib/crm/registry';
import { loadRecords, getRecord, deleteRecord, getWorkspace } from '@/lib/crm/data';
import { toCSV, downloadCSV } from '@/lib/crm/csv';
import RecordTable from '@/components/crm/RecordTable';
import RecordBoard from '@/components/crm/RecordBoard';
import RecordCalendar from '@/components/crm/RecordCalendar';
import RecordCardGrid from '@/components/crm/RecordCardGrid';
import { boardFields, calendarField, dueField, type ViewKind } from '@/lib/crm/views';
import RecordForm from '@/components/crm/RecordForm';
import RecordDetail from '@/components/crm/RecordDetail';
import SanctionsPanel from '@/components/crm/SanctionsPanel';
import ClientPortalPanel from '@/components/crm/ClientPortalPanel';
import RecordNotes from '@/components/crm/RecordNotes';
import RecordFiles from '@/components/crm/RecordFiles';
import { readListState, writeListState, sameListState, EMPTY_LIST_STATE } from '@/lib/crm/list-url';
import ImportModal from '@/components/crm/ImportModal';
import ExtractModal from '@/components/crm/ExtractModal';
import FilterBar, { EMPTY_FILTERS, type FilterState } from '@/components/crm/FilterBar';
import DocumentComposer from '@/components/crm/DocumentComposer';
import PageHeader from '@/components/dashboard/PageHeader';
import Button from '@/components/ui/Button';
import Badge from '@/components/ui/Badge';
import { useDialog } from '@/components/ui/Dialog';
import DataBadge from '@/components/ui/DataBadge';
import AppLoading from '@/components/ui/AppLoading';
import { loadCustomObjects, customObjectMap } from '@/lib/crm/custom';
import { applySettings, useObjectSettings } from '@/lib/crm/objects';
import type { ObjectDef } from '@/lib/crm/types';

export default function ObjectPage() {
  const { notify } = useDialog();
  const params = useParams();
  const router = useRouter();
  const slug = String(params.object);

  // A workspace's own objects (0087) are resolved at runtime and merged UNDER
  // the built-ins, so a hardcoded slug always wins — the same precedence the
  // CRUD functions use in SQL, and the reason a custom object can never shadow
  // one. `null` means "not looked up yet", which is what stops a custom object
  // 404ing for the half-second before its definition arrives.
  const [custom, setCustom] = useState<Record<string, ObjectDef> | null>(null);
  const base = OBJECTS[slug] ?? custom?.[slug];

  const { ready, authenticated, user } = usePrivy();
  const privy = authenticated && user ? user.id : null;
  const [wsId, setWsId] = useState<string | null>(null);

  // This workspace's edits to the built-ins (0097): renamed, reordered and
  // hidden columns, plus any fields it added. A custom object is unaffected —
  // its definition already comes from the database.
  const settings = useObjectSettings(privy, wsId);
  const object = useMemo(() => (base ? applySettings(base, settings) : undefined), [base, settings]);
  const canEdit = !!object?.form && !!privy;

  const [rows, setRows] = useState<any[]>([]);
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(true);
  // Seeded from the URL so a shared link opens on the same view. Lazy
  // initialiser rather than an effect: setting it after mount would flash the
  // unfiltered list first, and on a big table that is a visible jump.
  const [query, setQuery] = useState(() =>
    (typeof window === 'undefined' ? EMPTY_LIST_STATE : readListState(window.location.search)).query);
  const [form, setForm] = useState<{ id: string | null; initial: any } | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [importing, setImporting] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [filters, setFilters] = useState<FilterState>(() =>
    (typeof window === 'undefined' ? EMPTY_LIST_STATE : readListState(window.location.search)).filters);
  const [view, setView] = useState<ViewKind>(() =>
    (typeof window === 'undefined' ? EMPTY_LIST_STATE : readListState(window.location.search)).view);
  const [group, setGroup] = useState<string>(() =>
    (typeof window === 'undefined' ? EMPTY_LIST_STATE : readListState(window.location.search)).group);
  // Invoices and offers are written in DocumentComposer, not the generic form:
  // undefined = closed, null = new, string = editing that id.
  const [composing, setComposing] = useState<string | null | undefined>(undefined);
  const isDoc = slug === 'invoices' || slug === 'offers';
  // Counterparties are the records worth screening; a product or an issue is not.
  const screenable = slug === 'companies' || slug === 'people';

  // Unconditional now: the object's own definition depends on it, not just the
  // sanctions panel. It was fetched only for `screenable` objects before.
  useEffect(() => {
    if (!privy) return;
    getWorkspace(privy).then((w) => setWsId(w?.id ?? null));
  }, [privy]);

  const reload = useCallback(() => {
    if (!object) return;
    setLoading(true);
    loadRecords(privy, slug).then((res) => { setRows(res.rows); setLive(res.live); setLoading(false); });
  }, [object, privy, slug]);

  // The copilot writes through the same RPCs this page reads, so a record it
  // creates should appear in this table without the person reloading to find out.
  useLiveRefresh([slug], reload);

  useEffect(() => { if (object && ready) reload(); }, [object, ready, reload]);

  // `?ref=<id>` opens that record — the link the calendar, receipts and time
  // reports hand out. It only ever opened the list until this was read.
  const refOpened = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined' || !rows.length) return;
    const ref = new URLSearchParams(window.location.search).get('ref');
    if (!ref || refOpened.current === ref) return;
    const hit = rows.find((r) => r.id === ref);
    if (hit) { refOpened.current = ref; setDetail(hit); }
  }, [rows]);

  // Fetched once per session and kept for every object page. Built-ins skip it
  // entirely — there is no reason to ask the server about `people`.
  useEffect(() => {
    if (!privy || OBJECTS[slug]) { if (OBJECTS[slug]) setCustom({}); return; }
    let cancelled = false;
    getWorkspace(privy).then(async (w) => {
      if (!w?.id || cancelled) { if (!cancelled) setCustom({}); return; }
      const { rows } = await loadCustomObjects(privy, w.id);
      if (!cancelled) setCustom(customObjectMap(rows));
    });
    return () => { cancelled = true; };
  }, [privy, slug]);
  // Switching object clears the view — a status facet from Invoices means
  // nothing on People. Seeded from the new URL rather than blanked, so
  // navigating straight to a filtered link still lands filtered.
  useEffect(() => {
    const next = typeof window === 'undefined' ? EMPTY_LIST_STATE : readListState(window.location.search);
    setFilters(next.filters); setQuery(next.query); setView(next.view); setGroup(next.group);
  }, [slug]);

  /**
   * Mirror the view into the address bar.
   *
   * replaceState, not push: typing five characters into the search box must not
   * bury the previous page under five history entries. And guarded by an
   * equality check so an unchanged view never rewrites the URL — which would
   * otherwise fire on every render and fight anything else editing the query
   * string.
   */
  useEffect(() => {
    const current = readListState(window.location.search);
    const next = { query, filters, view, group };
    if (sameListState(current, next)) return;
    const qs = writeListState(window.location.search, next);
    window.history.replaceState({}, '', window.location.pathname + qs);
  }, [query, filters, view, group]);

  const dateKey = useMemo(() => object?.fields.find((f) => f.type === 'date')?.key, [object]);

  // Client-side facets + date range + free-text search.
  const filtered = useMemo(() => {
    let out = rows;
    const fac = filters.facets;
    const facKeys = Object.keys(fac).filter((k) => fac[k]);
    if (facKeys.length) out = out.filter((r) => facKeys.every((k) => String(r[k] ?? '') === fac[k]));
    if (dateKey && (filters.from || filters.to)) {
      out = out.filter((r) => {
        const d = r[dateKey]; if (!d) return false;
        const ds = String(d).slice(0, 10);
        if (filters.from && ds < filters.from) return false;
        if (filters.to && ds > filters.to) return false;
        return true;
      });
    }
    const q = query.trim().toLowerCase();
    if (q) out = out.filter((r) => Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q)));
    return out;
  }, [rows, query, filters, dateKey]);

  // Autocomplete suggestions for datalist fields (e.g. custom invoice categories).
  const suggestions = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const f of object?.form || []) {
      if (f.input === 'datalist') out[f.key] = Array.from(new Set(rows.map((r) => r[f.key]).filter(Boolean))) as string[];
    }
    return out;
  }, [rows, object]);

  /**
   * Which views this object can actually offer.
   *
   * Computed from the object's own fields, so the eleven built-ins and every
   * workspace-defined object are treated identically — a custom object with a
   * select field gets a board the moment it is created, with nothing to
   * register. A view that cannot work is NOT offered: a board needs a column of
   * states to be columns, a calendar needs a date. Showing a disabled tab, or
   * worse an empty board, would be a promise the data cannot keep.
   */
  const groupable = useMemo(() => (object ? boardFields(object, rows) : []), [object, rows]);
  const calField = useMemo(() => (object ? calendarField(object) : undefined), [object]);
  // Only the fields still present can be the grouping column: a URL carrying
  // ?group=status opened against an object without one must not blank the board.
  const groupKey = useMemo(
    () => (groupable.find((f) => f.key === group) ? group : groupable[0]?.key || ''),
    [groupable, group],
  );
  // The view actually rendered. Falling back rather than trusting `view` is what
  // makes a stale or hand-edited link degrade into a table instead of nothing.
  const activeView: ViewKind =
    view === 'board' && groupKey ? 'board' : view === 'calendar' && calField ? 'calendar' : view === 'cards' ? 'cards' : 'table';

  // Still resolving, or signed out and therefore unable to resolve: a custom
  // object must not 404 before its definition has had a chance to arrive.
  if (!object && (custom === null || !ready)) return <AppLoading label="Opening…" />;
  if (!object) return notFound();

  const openEditFromDetail = async () => {
    if (!canEdit || !detail) return;
    if (isDoc) { setComposing(detail.id); setDetail(null); return; }
    const raw = await getRecord(privy!, slug, detail.id);
    setForm({ id: detail.id, initial: raw || detail });
    setDetail(null);
  };

  // Invoices/offers open the composer, which writes NOTHING until Save. This
  // used to create an empty record first and navigate to a full-page builder,
  // so every abandoned attempt left a blank draft in the list.
  const newRecord = async () => {
    if (isDoc && privy) { setComposing(null); return; }
    setForm({ id: null, initial: {} });
  };

  // Bulk actions from the table's floating bar.
  const deleteSelected = async (ids: string[]) => {
    if (!privy) return;
    const results = await Promise.all(ids.map((id) => deleteRecord(privy, slug, id)));
    reload();
    const failed = results.filter((r) => r.error);
    if (failed.length) notify(failed[0].error?.includes('FORBIDDEN') ? 'Deleting requires an owner/admin role.' : `${failed.length} could not be deleted.`);
  };

  const exportSelected = (sel: any[]) => {
    const cols = object!.fields;
    const csv = toCSV(cols.map((c) => c.label), sel.map((r) => cols.map((c) => r[c.key])));
    downloadCSV(`${object!.slug}-selection-${new Date().toISOString().slice(0, 10)}`, csv);
  };

  const exportCsv = () => {
    const cols = object.fields;
    const csv = toCSV(cols.map((c) => c.label), filtered.map((r) => cols.map((c) => r[c.key])));
    downloadCSV(`${object.slug}-${new Date().toISOString().slice(0, 10)}`, csv);
  };

  return (
    <>
      <PageHeader
        title={object.plural}
        count={filtered.length}
        badge={<DataBadge live={live} />}
      >
        {/* A compact inline control, so it stays flat per the elevation rule. */}
        {(
          <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-surface-sunken">
            {([
              { k: 'table' as const, icon: Table2, label: 'Table', on: true },
              { k: 'cards' as const, icon: LayoutGrid, label: 'Cards', on: true },
              { k: 'board' as const, icon: Columns3, label: 'Board', on: groupable.length > 0 },
              { k: 'calendar' as const, icon: CalendarDays, label: 'Calendar', on: !!calField },
            ]).filter((v) => v.on).map((v) => (
              <button key={v.k} onClick={() => setView(v.k)} title={v.label} aria-label={v.label}
                aria-pressed={activeView === v.k}
                className={`h-6 px-2 inline-flex items-center gap-1 rounded text-2xs font-semibold transition-colors ${
                  activeView === v.k ? 'bg-surface text-primary shadow-sm' : 'text-tertiary hover:text-secondary'}`}>
                <v.icon className="w-3.5 h-3.5" /> <span className="hidden sm:inline">{v.label}</span>
              </button>
            ))}
          </div>
        )}
        {/* Only worth showing when there is a choice to make. */}
        {activeView === 'board' && groupable.length > 1 && (
          <select value={groupKey} onChange={(e) => setGroup(e.target.value)} aria-label="Group by"
            className="h-7 px-2 text-xs rounded-md bg-surface ring-1 ring-subtle text-secondary outline-none focus:ring-2 focus:ring-accent/30">
            {groupable.map((f) => <option key={f.key} value={f.key}>Group: {f.label}</option>)}
          </select>
        )}
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-tertiary" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search…"
            className="h-7 w-32 sm:w-44 pl-7 pr-2 text-xs bg-surface-sunken border border-subtle rounded-md text-primary placeholder:text-tertiary outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/25" />
        </div>
        {/* One menu for the occasional actions. Export, Import and Paste were
            three buttons beside New on every record screen — four equal-weight
            choices where people make one (New) daily and the rest monthly. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" aria-label="More actions"><MoreHorizontal className="w-3.5 h-3.5" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem disabled={!canEdit} onSelect={() => setImporting(true)}>
              <Upload className="w-3.5 h-3.5" /> Import CSV
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!canEdit} onSelect={() => setExtracting(true)}>
              <Sparkles className="w-3.5 h-3.5" /> Fill from a document
            </DropdownMenuItem>
            <DropdownMenuItem disabled={filtered.length === 0} onSelect={exportCsv}>
              <Download className="w-3.5 h-3.5" /> Export CSV
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" variant="primary" onClick={newRecord} disabled={!canEdit}
          title={!object.form ? 'Read-only' : !privy ? 'Sign in to add' : ''}><Plus className="w-3.5 h-3.5" /> New</Button>
      </PageHeader>

      <FilterBar object={object} rows={rows} value={filters} onChange={setFilters} />

      {/* A table runs edge to edge inside the page panel, like a sheet; the
          board and calendar keep the gutter. */}
      <div className={`flex-1 min-h-0 ${!loading && activeView === 'table' ? '' : activeView === 'cards' ? 'page-x pt-3' : 'page-x pt-3 pb-6'}`}>
        {loading ? (
          <AppLoading />
        ) : activeView === 'board' ? (
          // `live` is not passed through: unlike the deal board, these rows come
          // from list_records and are real whenever anyone is signed in. The
          // sample-data case is covered by `privy` being null, which makes the
          // board read-only rather than writing to ids that do not exist.
          <RecordBoard object={object} rows={filtered} groupKey={groupKey} privy={live ? privy : null}
            onOpen={(r) => (slug === 'projects' ? router.push(`/projects/${r.id}`) : setDetail(r))}
            onChanged={reload} />
        ) : activeView === 'cards' ? (
          <RecordCardGrid object={object} rows={filtered} dateKey={dueField(object)?.key} privy={live ? privy : null}
            onOpen={(r) => (slug === 'projects' ? router.push(`/projects/${r.id}`) : setDetail(r))}
            onChanged={reload} />
        ) : activeView === 'calendar' && calField ? (
          <RecordCalendar object={object} rows={filtered} dateField={calField} privy={live ? privy : null}
            onOpen={(r) => (slug === 'projects' ? router.push(`/projects/${r.id}`) : setDetail(r))}
            onChanged={reload} />
        ) : (
          <RecordTable object={object} rows={filtered}
            onRowClick={(r) => (slug === 'projects' ? router.push(`/projects/${r.id}`) : setDetail(r))}
            canDelete={canEdit} onDeleteSelected={deleteSelected} onExportSelected={exportSelected} />
        )}
      </div>

      {detail && (
        <RecordDetail object={object} row={detail} canEdit={canEdit} onEdit={openEditFromDetail} onClose={() => setDetail(null)}
          extraActions={isDoc ? (
            <>
              <button onClick={() => router.push(`/documents/${detail.id}`)}
                className="h-7 px-2 inline-flex items-center gap-1.5 rounded-md text-xs font-semibold text-accent hover:bg-accent/10"><FileText className="w-3.5 h-3.5" /> Preview &amp; send</button>
            </>
          ) : undefined}>
          {/* Companies only: a portal is scoped to an organisation, and people
              are not billed. */}
          {slug === 'companies' && wsId && (
            <ClientPortalPanel privy={privy} workspaceId={wsId} organizationId={detail.id} name={String(detail.name || 'this client')} />
          )}
          {screenable && detail.name && (
            <SanctionsPanel privyUserId={privy} workspaceId={wsId} name={String(detail.name)}
              object={slug} recordId={detail.id} />
          )}
          <RecordFiles privy={privy} workspaceId={wsId} object={slug} recordId={detail.id} />
          {/* What an agent has found out about this record, with a source on
              every line. Below the fields because it is history, not identity. */}
          <div className="mt-5">
            <RecordNotes privy={privy} workspaceId={wsId} object={slug} recordId={detail.id} />
          </div>
        </RecordDetail>
      )}
      {form && (
        <RecordForm object={object} privyUserId={privy} recordId={form.id} initial={form.initial} suggestions={suggestions}
          onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />
      )}
      {extracting && (
        <ExtractModal object={object} privy={privy} workspaceId={wsId}
          onClose={() => setExtracting(false)}
          onExtracted={(values) => { setExtracting(false); setForm({ id: null, initial: values }); }} />
      )}
      {importing && (
        <ImportModal object={object} privyUserId={privy} onClose={() => setImporting(false)} onImported={() => { setImporting(false); reload(); }} />
      )}
      {composing !== undefined && privy && (
        <DocumentComposer privyUserId={privy} kind={slug === 'offers' ? 'offer' : 'invoice'} id={composing}
          existingNumbers={rows.filter((r: any) => r.direction !== 'cost').map((r: any) => r.number)}
          onClose={() => setComposing(undefined)}
          onSaved={() => { setComposing(undefined); reload(); }} />
      )}
    </>
  );
}

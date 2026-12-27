'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import {
  Bot, Plus, Play, Loader2, Trash2, Pencil, X, Check, ShieldCheck, Zap, ChevronRight, ChevronDown, BookOpen, ArrowRight,
  Wallet, AlarmClock, TrendingUp, UserSearch, FileSearch, Handshake, Sunrise,
  type LucideIcon,
} from 'lucide-react';
import { getWorkspace, type WorkspaceContext } from '@/lib/crm/data';
import {
  listAgents, saveAgent, deleteAgent, setAgentEnabled, listRuns, runAgentTask, approveRun, getAgentRun,
  DEFAULT_TOOLS, WRITE_TOOLS, AGENT_OBJECTS, TOOL_CATALOG, TOOL_GROUPS,
  SCHEDULE_LABEL, getAgentUsage,
  type Agent, type AgentRun, type AgentUsage,
} from '@/lib/crm/agents';
import { AGENT_TEMPLATES, type AgentTemplate } from '@/lib/agents/templates';
import { listSkills, type Skill } from '@/lib/crm/skills';
import { loadCustomObjects } from '@/lib/crm/custom';
import { spendFor, fmtUSD, AS_OF } from '@/lib/ai/pricing';
import Link from 'next/link';
import { describeCall } from '@/lib/crm/copilot';
import { ThinkingLine } from '@/components/ui/Thinking';
import PageHeader from '@/components/dashboard/PageHeader';
import Button from '@/components/ui/Button';
import Badge from '@/components/ui/Badge';
import { useDialog } from '@/components/ui/Dialog';
import AppLoading from '@/components/ui/AppLoading';

const BLANK: Partial<Agent> = {
  name: '', role: '', instructions: '', model: '',
  allowed_tools: [...DEFAULT_TOOLS], allowed_objects: [], skill_ids: [], autonomy: 'suggest', max_steps: 12,
  schedule: 'off', schedule_hour: 9, schedule_task: '',
};

/** A template is just a prefilled editor payload — no id, so saving creates. */
function fromTemplate(t: AgentTemplate): Partial<Agent> {
  return {
    name: t.name, role: t.role, instructions: t.instructions, model: '',
    allowed_tools: [...t.allowed_tools], allowed_objects: [...t.allowed_objects],
    // Deliberately not taken from the template: a gallery agent installed in ten
    // seconds must not be able to write before someone has watched it run once.
    autonomy: 'suggest', max_steps: t.max_steps, skill_ids: [],
    // Same reasoning as the autonomy pin above: a gallery agent installed in
    // ten seconds must not start running unattended before anyone has watched
    // it do anything.
    schedule: 'off', schedule_hour: 9, schedule_task: '',
  };
}

const TEMPLATE_ICONS: Record<string, LucideIcon> = {
  Wallet, AlarmClock, TrendingUp, UserSearch, FileSearch, ShieldCheck, Handshake, Sunrise,
};

function TemplateIcon({ name }: { name: string }) {
  const Icon = TEMPLATE_ICONS[name] ?? Bot;
  return (
    <span className="w-7 h-7 rounded-md bg-surface-hover flex items-center justify-center shrink-0">
      <Icon className="w-3.5 h-3.5 text-accent" />
    </span>
  );
}

/** What an approval could NOT do, in words, or '' when everything was applied. */
const refused = (r: any): string => (r?.results || []).filter((x: any) => x?.result?.error)
  .map((x: any) => `${describeCall(x.name, x.args)}: not applied. ${x.result.error}`).join('\n');

function ago(iso?: string | null): string {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

export default function AgentsPage() {
  const { confirm: confirmDialog, notify } = useDialog();
  const { ready, authenticated, user } = usePrivy();
  const privy = authenticated && user ? user.id : null;
  const [ws, setWs] = useState<WorkspaceContext | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  // null until 0096 has been run, or when nothing has spent anything yet.
  const [usage, setUsage] = useState<AgentUsage | null>(null);
  // A workspace's own objects (0087) have to be scopeable too, or an agent can
  // only ever be restricted to the built-ins — and allowed_objects is a
  // whitelist, so a custom object left out is one an agent scoped at all can
  // never touch.
  const [customObjects, setCustomObjects] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Partial<Agent> | null>(null);
  const [running, setRunning] = useState<Agent | null>(null);
  const [showGallery, setShowGallery] = useState(false);

  const reload = useCallback(async (w: WorkspaceContext, p: string) => {
    const [a, r, sk, co, u] = await Promise.all([
      listAgents(p, w.id), listRuns(p, w.id), listSkills(p, w.id), loadCustomObjects(p, w.id),
      getAgentUsage(p, w.id, 30),
    ]);
    setAgents(a); setRuns(r); setSkills(sk); setUsage(u);
    setCustomObjects(co.rows.filter((o) => o.enabled).map((o) => o.slug));
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!ready) return;
    if (!privy) { setLoading(false); return; }
    getWorkspace(privy).then((w) => { if (w) { setWs(w); reload(w, privy); } else setLoading(false); });
  }, [ready, privy, reload]);

  const refresh = () => { if (ws && privy) reload(ws, privy); };
  const waiting = runs.filter((r) => r.status === 'awaiting_approval');

  if (!ready || loading) {
    return <AppLoading />;
  }

  return (
    <>
      <PageHeader title="Agents" count={agents.length}>
        <Button size="sm" variant="primary" onClick={() => setEditing({ ...BLANK })} disabled={!privy}>
          <Plus className="w-3.5 h-3.5" /> New agent
        </Button>
      </PageHeader>

      <div className="flex-1 overflow-auto page-pad">
        <div className="space-y-8">
          <p className="text-sm text-secondary max-w-2xl">
            Give an agent a role and the tools it may use. It proposes changes for your approval unless you let it act alone.
          </p>

          {!privy && (
            <div className="rounded-lg border border-subtle bg-surface-sunken p-4 text-sm text-secondary">
              Sign in to create and run agents.
            </div>
          )}

          {/* Waiting on a person is the one state that needs somebody to act, so
              it leads the page instead of hiding in a collapsed row below the fold. */}
          {waiting.length > 0 && (
            <section className="rounded-lg border border-warning/30 bg-warning/5 p-3">
              <div className="text-sm font-medium text-primary mb-1.5">
                {waiting.length} run{waiting.length === 1 ? ' is' : 's are'} waiting for your approval
              </div>
              <div className="rounded-md border border-subtle divide-y divide-subtle overflow-hidden">
                {waiting.slice(0, 5).map((r, i) => <RunRow key={r.id} run={r} ws={ws} privy={privy} onChange={refresh} defaultOpen={i === 0} />)}
              </div>
            </section>
          )}

          {/* Agents list */}
          <section className="grid sm:grid-cols-2 gap-3">
            {agents.map((a) => {
              const last = runs.find((r) => r.agent_id === a.id);
              return (
              <div key={a.id} className="rounded-lg border border-subtle bg-surface p-4 flex flex-col">
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-md bg-surface-hover flex items-center justify-center shrink-0">
                    <Bot className="w-4 h-4 text-accent" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-medium text-primary truncate">{a.name}</h3>
                      {!a.enabled && <Badge tone="neutral">off</Badge>}
                    </div>
                    <p className="text-xs text-tertiary truncate">{a.role || 'No role set'}</p>
                  </div>
                </div>
                <p className="text-xs text-secondary mt-2.5 line-clamp-2 min-h-[2rem]">{a.instructions || 'No instructions yet.'}</p>
                <div className="flex flex-wrap items-center gap-1.5 mt-3">
                  <Badge tone={a.autonomy === 'auto' ? 'warning' : 'accent'}>
                    {a.autonomy === 'auto' ? <><Zap className="w-3 h-3 mr-0.5 inline" />autonomous</> : <><ShieldCheck className="w-3 h-3 mr-0.5 inline" />approve writes</>}
                  </Badge>
                  <Badge tone="neutral">{a.allowed_tools.filter((t) => WRITE_TOOLS.includes(t)).length ? 'read + write' : 'read only'}</Badge>
                  {/* An agent that runs on its own is the one fact worth
                      seeing without opening the editor — it is spending the
                      workspace's AI key while nobody is watching. */}
                  {a.schedule && a.schedule !== 'off' && (
                    <Badge tone="accent"><AlarmClock className="w-3 h-3 mr-0.5 inline" />{SCHEDULE_LABEL[a.schedule].toLowerCase()}</Badge>
                  )}
                  {a.model && <span className="text-2xs font-mono text-tertiary">{a.model}</span>}
                </div>
                <div className="mt-2.5 flex items-center gap-1.5 text-2xs text-tertiary min-w-0">
                  {last ? (
                    <>
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${last.status === 'done' ? 'bg-success' : last.status === 'error' ? 'bg-danger' : last.status === 'awaiting_approval' ? 'bg-warning' : 'bg-strong'}`} />
                      <span className="shrink-0">Last ran {ago(last.created_at)}</span>
                      {last.status === 'awaiting_approval' && <span className="text-warning shrink-0">· needs approval</span>}
                      {last.status === 'error' && <span className="text-danger truncate">· {last.result || 'failed'}</span>}
                    </>
                  ) : <span>Hasn’t run yet</span>}
                </div>
                <div className="flex items-center gap-1.5 mt-3 pt-3 border-t border-subtle">
                  <Button size="sm" variant="primary" onClick={() => setRunning(a)} disabled={!a.enabled}><Play className="w-3.5 h-3.5" /> Run</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(a)} aria-label={`Edit ${a.name}`}><Pencil className="w-3.5 h-3.5" /></Button>
                  <label className="ml-auto flex items-center gap-1.5 text-2xs text-tertiary cursor-pointer select-none">
                    <input type="checkbox" checked={a.enabled} onChange={(e) => ws && privy && setAgentEnabled(privy, ws.id, a.id, e.target.checked).then(refresh)} className="rounded border-strong accent-accent" />
                    enabled
                  </label>
                  <Button size="sm" variant="ghost" aria-label={`Delete ${a.name}`} onClick={async () => { if (ws && privy && await confirmDialog(`Delete agent "${a.name}"?`)) deleteAgent(privy, ws.id, a.id).then(refresh); }}><Trash2 className="w-3.5 h-3.5 text-danger" /></Button>
                </div>
              </div>
              );
            })}
            {agents.length === 0 && privy && (
              <div className="sm:col-span-2 rounded-lg border border-dashed border-subtle p-8 text-center">
                <Bot className="w-6 h-6 text-tertiary mx-auto mb-2" />
                <p className="text-sm text-secondary">No agents yet. Hire a ready-made one below — it starts out asking before it changes anything.</p>
              </div>
            )}
          </section>

          {/* Gallery. A blank form is the wrong first screen: knowing that a
              finance agent needs get_finance_summary + get_ledger and should stay
              in suggest mode is exactly what a new user doesn't know yet. Each
              card opens the SAME editor, prefilled — not a second code path.
              Open by default only until the first agent exists. */}
          {privy && (
            <section>
              <button onClick={() => setShowGallery((v) => !v)} disabled={agents.length === 0}
                className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-tertiary mb-2 hover:text-secondary disabled:hover:text-tertiary">
                Hire an agent
                {agents.length > 0 && <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showGallery ? 'rotate-180' : ''}`} />}
              </button>
              {(agents.length === 0 || showGallery) && (
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {AGENT_TEMPLATES.map((t) => (
                    <button key={t.key} onClick={() => setEditing(fromTemplate(t))}
                      className="text-left rounded-lg border border-subtle bg-surface p-3.5 hover:border-strong hover:shadow-card transition-all">
                      <div className="flex items-center gap-2">
                        <TemplateIcon name={t.icon} />
                        <h3 className="text-sm font-medium text-primary truncate">{t.name}</h3>
                      </div>
                      <p className="text-xs text-secondary mt-1.5 line-clamp-2">{t.summary}</p>
                      <div className="flex items-center gap-1.5 mt-2.5">
                        <Badge tone="neutral">{t.group}</Badge>
                        <span className="text-3xs text-tertiary">{t.allowed_tools.length} tools</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Skills have their own screen; this page used to embed the whole
              library a second time, between the agents and the gallery. */}
          {privy && (
            <div className="grid sm:grid-cols-2 gap-3">
              <Link href="/skills" className="group rounded-lg border border-subtle bg-surface p-3.5 flex items-center gap-3 hover:border-strong transition-colors">
                <BookOpen className="w-4 h-4 text-accent shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-primary">Skills{skills.length ? ` · ${skills.length}` : ''}</span>
                  <span className="block text-2xs text-tertiary truncate">House rules and know-how any agent can apply</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-tertiary group-hover:text-primary" />
              </Link>
              <Link href="/settings/automations" className="group rounded-lg border border-subtle bg-surface p-3.5 flex items-center gap-3 hover:border-strong transition-colors">
                <Zap className="w-4 h-4 text-accent shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-primary">Start an agent when something happens</span>
                  <span className="block text-2xs text-tertiary truncate">An automation can hand a new deal, chat or form to an agent</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-tertiary group-hover:text-primary" />
              </Link>
            </div>
          )}

          {/* Run history */}
          {usage && <UsagePanel usage={usage} />}

          {runs.some((r) => r.status !== 'awaiting_approval') && (
            <section>
              <h2 className="text-xs font-medium uppercase tracking-wider text-tertiary mb-2">Recent runs</h2>
              <div className="rounded-lg border border-subtle divide-y divide-subtle overflow-hidden">
                {runs.filter((r) => r.status !== 'awaiting_approval').slice(0, 12).map((r) => <RunRow key={r.id} run={r} ws={ws} privy={privy} onChange={refresh} />)}
              </div>
            </section>
          )}
        </div>
      </div>

      {editing && ws && privy && (
        <AgentEditor initial={editing} skills={skills} customObjects={customObjects} onClose={() => setEditing(null)}
          onSave={async (a) => { await saveAgent(privy, ws.id, a); setEditing(null); refresh(); }} />
      )}
      {running && ws && privy && (
        <RunModal agent={running} ws={ws.id} privy={privy} onClose={() => { setRunning(null); refresh(); }} />
      )}
    </>
  );
}

// ── Run history row (expandable) ──────────────────────────────────────────────
function RunRow({ run, ws, privy, onChange, defaultOpen = false }: { run: AgentRun; ws: WorkspaceContext | null; privy: string | null; onChange: () => void; defaultOpen?: boolean }) {
  const { notify } = useDialog();
  const [open, setOpen] = useState(defaultOpen);
  const [busy, setBusy] = useState(false);
  const tone = run.status === 'done' ? 'success' : run.status === 'error' ? 'danger' : run.status === 'awaiting_approval' ? 'warning' : 'neutral';
  const approve = async () => {
    if (!ws || !privy) return;
    setBusy(true);
    try { const r: any = await approveRun(privy, ws.id, run.id); const bad = refused(r); if (bad) notify(bad); onChange(); } catch (e: any) { notify(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="bg-surface">
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-2.5 px-3 h-11 text-left hover:bg-surface-hover transition-colors">
        <ChevronRight className={`w-3.5 h-3.5 text-tertiary transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="text-sm text-primary truncate flex-1">{run.agent_name}: <span className="text-secondary">{run.task}</span></span>
        <span className="text-2xs text-tertiary tabular-nums shrink-0 hidden sm:inline">{ago(run.created_at)}</span>
        <Badge tone={tone as any}>{run.status === 'awaiting_approval' ? 'needs approval' : run.status.replace('_', ' ')}</Badge>
      </button>
      {open && (
        <div className="px-3 pb-3 pt-1 space-y-2 text-xs">
          {run.result && <p className="text-secondary whitespace-pre-wrap">{run.result}</p>}
          {run.proposed?.length > 0 && (
            <div className="rounded-md border border-warning/30 bg-warning/5 p-2.5">
              <div className="font-medium text-primary mb-1.5">{run.proposed.length} proposed change(s)</div>
              {run.proposed.map((p: any, i: number) => <Proposal key={i} p={p} />)}
              {run.status === 'awaiting_approval' && (
                <Button size="sm" variant="primary" className="mt-2" onClick={approve} disabled={busy}>
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Approve &amp; apply
                </Button>
              )}
            </div>
          )}
          {run.steps?.filter((s: any) => s.type === 'tool').map((s: any, i: number) => (
            <div key={i} className="text-2xs text-tertiary truncate">→ {describeCall(s.name || '', s.args)}</div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Editor modal ──────────────────────────────────────────────────────────────
function AgentEditor({ initial, skills, customObjects, onClose, onSave }: { initial: Partial<Agent>; skills: Skill[]; customObjects: string[]; onClose: () => void; onSave: (a: Partial<Agent>) => Promise<void> }) {
  const [a, setA] = useState<Partial<Agent>>({ ...BLANK, ...initial, allowed_tools: initial.allowed_tools?.length ? initial.allowed_tools : [...DEFAULT_TOOLS], allowed_objects: initial.allowed_objects || [], skill_ids: initial.skill_ids || [] });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof Agent, v: any) => setA((p) => ({ ...p, [k]: v }));
  const toggleTool = (t: string) => set('allowed_tools', a.allowed_tools?.includes(t) ? a.allowed_tools.filter((x) => x !== t) : [...(a.allowed_tools || []), t]);
  const toggleObj = (o: string) => set('allowed_objects', a.allowed_objects?.includes(o) ? a.allowed_objects.filter((x) => x !== o) : [...(a.allowed_objects || []), o]);
  const toggleSkill = (id: string) => set('skill_ids', a.skill_ids?.includes(id) ? a.skill_ids.filter((x) => x !== id) : [...(a.skill_ids || []), id]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4" onClick={onClose}>
      <div className="bg-surface border border-subtle rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="h-12 flex items-center justify-between px-4 border-b border-subtle sticky top-0 bg-surface">
          <h3 className="text-sm font-medium text-primary">{initial.id ? 'Edit agent' : 'New agent'}</h3>
          <button onClick={onClose} className="p-1.5 rounded-md text-tertiary hover:bg-surface-hover" aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 space-y-4">
          <Field label="Name"><input value={a.name || ''} onChange={(e) => set('name', e.target.value)} aria-label="Name" className="input-field" placeholder="Collections assistant" /></Field>
          <Field label="Role"><input value={a.role || ''} onChange={(e) => set('role', e.target.value)} aria-label="Role" className="input-field" placeholder="collections specialist" /></Field>
          <Field label="Instructions" hint="What the agent should do, and how.">
            <textarea value={a.instructions || ''} onChange={(e) => set('instructions', e.target.value)} aria-label="Instructions" rows={4} className="input-field !h-auto py-2 resize-y" placeholder="Find overdue invoices and draft a friendly reminder task for each." />
          </Field>
          <Field label="Model" hint="Optional. Leave blank to use your default AI key's model.">
            <input value={a.model || ''} onChange={(e) => set('model', e.target.value)} aria-label="Model" className="input-field font-mono" placeholder="claude-sonnet-5" />
          </Field>

          <Field label="Autonomy">
            <div className="grid grid-cols-2 gap-2">
              {(['suggest', 'auto'] as const).map((mode) => (
                <button key={mode} onClick={() => set('autonomy', mode)}
                  className={`text-left rounded-md border p-2.5 transition-colors ${a.autonomy === mode ? 'border-accent bg-accent/5' : 'border-subtle hover:border-strong'}`}>
                  <div className="text-xs font-medium text-primary flex items-center gap-1">
                    {mode === 'suggest' ? <ShieldCheck className="w-3.5 h-3.5" /> : <Zap className="w-3.5 h-3.5" />}
                    {mode === 'suggest' ? 'Approve writes' : 'Autonomous'}
                  </div>
                  <div className="text-2xs text-tertiary mt-0.5">{mode === 'suggest' ? 'Proposes changes; you approve.' : 'Writes on its own, within limits.'}</div>
                </button>
              ))}
            </div>
          </Field>

          {/* Grouped by module, and showing EVERY tool (TOOL_GROUPS throws if one is left out). The flat list here used
              to render a stale 6-name copy of the catalogue, so finance, files,
              candidate and analytics tools were simply not grantable. */}
          <Field label="Tools" hint="✎ marks a tool that changes data.">
            <div className="space-y-2.5">
              {TOOL_GROUPS.map((g) => {
                const inGroup = TOOL_CATALOG.filter((t) => t.group === g);
                const onCount = inGroup.filter((t) => a.allowed_tools?.includes(t.name)).length;
                const allOn = onCount === inGroup.length;
                return (
                  <div key={g}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-3xs uppercase tracking-wide text-tertiary">{g}</span>
                      <button
                        onClick={() => set('allowed_tools', allOn
                          ? (a.allowed_tools || []).filter((x) => !inGroup.some((t) => t.name === x))
                          : Array.from(new Set([...(a.allowed_tools || []), ...inGroup.map((t) => t.name)])))}
                        className="text-3xs text-tertiary hover:text-accent">
                        {allOn ? 'none' : 'all'}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {inGroup.map((t) => (
                        <button key={t.name} onClick={() => toggleTool(t.name)} title={t.name}
                          className={`text-2xs px-2 py-1 rounded border transition-colors ${a.allowed_tools?.includes(t.name) ? 'border-accent bg-accent/10 text-accent' : 'border-subtle text-tertiary hover:border-strong'}`}>
                          {t.label}{t.write ? ' ✎' : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </Field>

          {skills.length > 0 && (
            <Field label="Skills" hint="Company knowledge this agent should apply. Never widens its tool access.">
              <div className="space-y-1">
                {skills.map((s) => {
                  const on = a.skill_ids?.includes(s.id);
                  return (
                    <label key={s.id} className={`flex items-start gap-2 rounded-md border p-2 cursor-pointer transition-colors ${on ? 'border-accent bg-accent/5' : 'border-subtle hover:border-strong'}`}>
                      <input type="checkbox" checked={!!on} onChange={() => toggleSkill(s.id)} className="mt-0.5 rounded border-strong accent-accent" />
                      <span className="min-w-0 flex-1">
                        <span className="text-xs font-medium text-primary block truncate">{s.name}</span>
                        {s.description && <span className="text-2xs text-tertiary block truncate">{s.description}</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
            </Field>
          )}

          <Field label="Objects" hint="Leave all off to allow every object.">
            <div className="flex flex-wrap gap-1.5">
              {[...AGENT_OBJECTS, ...customObjects].map((o) => (
                <button key={o} onClick={() => toggleObj(o)}
                  className={`text-2xs px-2 py-1 rounded border transition-colors ${a.allowed_objects?.includes(o) ? 'border-accent bg-accent/10 text-accent' : 'border-subtle text-tertiary hover:border-strong'}`}>{o}</button>
              ))}
            </div>
          </Field>

          {/* Unattended runs. Deliberately below Objects and Tools: what an
              agent MAY do has to be settled before deciding it may do it
              without being asked. */}
          <Field label="Run on a schedule" hint="Autonomy is unchanged — an approve-writes agent still only proposes, it just proposes without being asked.">
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {(['off', 'hourly', 'daily', 'weekly'] as const).map((v) => (
                  <button key={v} onClick={() => set('schedule', v)}
                    className={`text-2xs px-2 py-1 rounded border transition-colors ${(a.schedule || 'off') === v ? 'border-accent bg-accent/10 text-accent' : 'border-subtle text-tertiary hover:border-strong'}`}>
                    {SCHEDULE_LABEL[v]}
                  </button>
                ))}
              </div>
              {(a.schedule && a.schedule !== 'off') && (
                <>
                  <textarea value={a.schedule_task || ''} onChange={(e) => set('schedule_task', e.target.value)}
                    rows={2} placeholder="What should it do each time? e.g. “Check every open deal for news and record what you find.”"
                    className="input-field !h-auto py-2 resize-none w-full text-xs" />
                  {a.schedule !== 'hourly' && (
                    <label className="flex items-center gap-2 text-2xs text-tertiary">
                      At
                      <select value={a.schedule_hour ?? 9} onChange={(e) => set('schedule_hour', Number(e.target.value))}
                        className="input-field !h-7 !text-xs w-20">
                        {Array.from({ length: 24 }, (_, h) => (
                          <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
                        ))}
                      </select>
                      UTC
                      <span className="text-tertiary">· {localHour(a.schedule_hour ?? 9)} your time</span>
                    </label>
                  )}
                  {/* Said plainly rather than discovered later: an unattended
                      run spends the workspace's own AI key. */}
                  <p className="text-2xs text-tertiary">
                    Each run uses your workspace AI key. To start it when something HAPPENS instead — a deal is won,
                    a form comes in — use an <Link href="/settings/automations" className="text-accent hover:underline">automation</Link> with
                    “Hand it to an agent”.
                  </p>
                </>
              )}
            </div>
          </Field>

          <Field label="Max steps" hint="Upper bound on tool calls per run (1-40).">
            <input type="number" min={1} max={40} value={a.max_steps || 12} onChange={(e) => set('max_steps', Math.max(1, Math.min(40, Number(e.target.value) || 12)))} aria-label="Max steps" className="input-field w-24" />
          </Field>
        </div>
        <div className="h-14 flex items-center justify-end gap-2 px-4 border-t border-subtle sticky bottom-0 bg-surface">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={saving || !a.name?.trim()} onClick={async () => { setSaving(true); await onSave(a); setSaving(false); }}>
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save agent
          </Button>
        </div>
      </div>
    </div>
  );
}

const compact = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)}M`
  : n >= 1_000 ? `${(n / 1_000).toFixed(n < 10_000 ? 1 : 0)}k`
  : String(n);

/**
 * What the agents cost, in the only unit that is a fact.
 *
 * NO DOLLAR FIGURE, deliberately, and it is the harder choice. Money is what
 * someone wants to see — but converting tokens to money needs a per-model price
 * table, and this codebase already learned what happens to a number a human has
 * to remember to update: the pricing in CLAUDE.md sat a whole model behind
 * reality for months. A stale price on a cost dashboard is worse than no price,
 * because it is the number people would forward to their finance team. Tokens
 * come from the provider on every response and cannot go stale.
 *
 * `cached` is a SUBSET of `input`, never added to it. The share is the whole
 * point of the panel: it is the part of the bill prompt caching already removed,
 * and it moved from zero the day the runner started marking the tools-and-system
 * prefix as cacheable.
 *
 * `unreported` is shown whenever it is non-zero. Plenty of OpenAI-compatible
 * gateways omit `usage` entirely, and a confident total quietly missing an
 * unknown share of the spend is exactly the kind of authoritative-looking wrong
 * number this project refuses everywhere else.
 */
function UsagePanel({ usage }: { usage: AgentUsage }) {
  const t = usage.totals;
  // Same reasoning as the AI usage panel: an empty panel and an unbuilt feature
  // look identical, and the person checking is the one who was told it exists.
  if (!t.runs) {
    return (
      <section>
        <h2 className="text-xs font-medium uppercase tracking-wider text-tertiary mb-2">AI usage</h2>
        <p className="rounded-lg border border-subtle bg-surface p-4 text-xs text-secondary leading-relaxed">
          No agent has run in the last {usage.days} days. Tokens, cache savings and estimated cost
          per agent appear here once one does.
        </p>
      </section>
    );
  }
  const cachedShare = t.input > 0 ? Math.round((t.cached / t.input) * 100) : 0;
  const top = usage.by_agent.filter((a) => a.input + a.output > 0).slice(0, 6);
  const max = Math.max(1, ...top.map((a) => a.input + a.output));
  // Per agent, because each carries its own model — `by_agent` reports the
  // model that ran it, and summing the workspace total against one price would
  // charge a Haiku agent at Opus rates or the reverse.
  const spend = usage.by_agent.reduce(
    (acc, a) => {
      const s = spendFor(a.model || '', a);
      if (s.priced) acc.usd += s.usd; else acc.unpriced += 1;
      return acc;
    },
    { usd: 0, unpriced: 0 },
  );
  const anyPriced = usage.by_agent.some((a) => spendFor(a.model || '', a).priced);

  return (
    <section>
      <h2 className="text-xs font-medium uppercase tracking-wider text-tertiary mb-2">
        AI usage · last {usage.days} days
      </h2>
      <div className="rounded-lg border border-subtle bg-surface p-4">
        <div className="flex flex-wrap gap-x-8 gap-y-3">
          <div>
            <div className="text-md font-medium text-primary tabular-nums">{compact(t.input + t.output)}</div>
            <div className="text-2xs text-tertiary">tokens over {t.runs} run{t.runs === 1 ? '' : 's'}</div>
          </div>
          <div>
            <div className="text-md font-medium text-primary tabular-nums">{compact(t.output)}</div>
            <div className="text-2xs text-tertiary">written by the model</div>
          </div>
          <div>
            <div className={`text-md font-medium tabular-nums ${cachedShare > 0 ? 'text-success' : 'text-primary'}`}>
              {cachedShare}%
            </div>
            <div className="text-2xs text-tertiary">of input served from cache</div>
          </div>
          {anyPriced && (
            <div>
              <div className="text-md font-medium text-primary tabular-nums">{fmtUSD(spend.usd)}</div>
              <div className="text-2xs text-tertiary">
                estimated · list prices, {AS_OF}
                {spend.unpriced > 0 && <> · {spend.unpriced} model{spend.unpriced === 1 ? '' : 's'} unpriced</>}
              </div>
            </div>
          )}
        </div>

        {/* The one actionable line. Said only when it is true. */}
        <p className="mt-3 text-2xs text-secondary leading-relaxed">
          {cachedShare > 0
            ? <>Your agents re-send the same tools and instructions on every step of every run. That prefix is
              marked cacheable, so {cachedShare}% of it was billed at your provider&apos;s cache rate rather than in full.</>
            : <>Nothing has been served from cache yet. Caching applies from the second step of a run onward,
              and only on providers that support it — Anthropic and OpenAI do.</>}
        </p>

        {t.unreported > 0 && (
          <p className="mt-1.5 text-2xs text-tertiary leading-relaxed">
            {t.unreported} run{t.unreported === 1 ? '' : 's'} reported no usage at all, so {t.unreported === 1 ? 'it is' : 'they are'} missing
            from these totals. Some OpenAI-compatible gateways do not return token counts.
          </p>
        )}

        {top.length > 0 && (
          <div className="mt-4 pt-3 border-t border-subtle space-y-1.5">
            {top.map((a) => (
              <div key={a.agent_id || a.name} className="flex items-center gap-3">
                <span className="text-2xs text-secondary w-32 truncate shrink-0">{a.name || 'Deleted agent'}</span>
                <span className="flex-1 h-1 rounded-full bg-surface-sunken overflow-hidden">
                  <span className="block h-full rounded-full bg-accent" style={{ width: `${((a.input + a.output) / max) * 100}%` }} />
                </span>
                <span className="text-2xs font-mono text-tertiary w-28 text-right shrink-0 tabular-nums">
                  {(() => { const s = spendFor(a.model || '', a);
                    // The money first — it is the reason anybody opened this
                    // list. Tokens stay as the second number because they are
                    // the part that is COUNTED rather than estimated.
                    return <>{s.priced ? fmtUSD(s.usd) : '—'} · {compact(a.input + a.output)}</>; })()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * One proposed change, as something a person can actually decide about.
 *
 * A record write is one line — the object and the fields being set is genuinely
 * all there is to say. A NEW OBJECT is not: approving it creates a table, a
 * page, a nav entry, an agent tool target and a CSV feed row, and
 * `propose_object(vehicles) {"singular":"Vehicle",…}` truncated at 80
 * characters is not something anybody can consent to. So the object case gets
 * the shape drawn out: what it will be called, where it will live, and every
 * field with its type.
 *
 * The plan shown here is the plan that applies. `propose_object` runs its
 * arguments through the same normalizer the AI workspace builder uses and the
 * runner stores THAT, not the model's raw arguments — so a field the normalizer
 * dropped is missing from this list rather than appearing here and vanishing on
 * approval.
 */
function Proposal({ p }: { p: any }) {
  if (p?.name !== 'propose_object') {
    // The same sentence the Copilot's approval card uses, so one change reads
    // the same wherever somebody is asked to approve it.
    const data = p.args?.data && typeof p.args.data === 'object' ? Object.entries(p.args.data).filter(([, v]) => v !== '' && v != null) : [];
    return (
      <div className="text-xs text-secondary">
        · {describeCall(p.name, p.args)}
        {data.length > 0 && (
          <span className="block pl-3 text-2xs text-tertiary truncate">
            {data.slice(0, 5).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ')}
          </span>
        )}
      </div>
    );
  }
  const o = p.args || {};
  const fields: any[] = Array.isArray(o.fields) ? o.fields : [];
  return (
    <div className="rounded border border-subtle bg-surface p-2 mt-1">
      <div className="flex items-baseline gap-1.5 flex-wrap">
        <span className="text-xs font-medium text-primary">New object: {o.plural || o.singular}</span>
        <span className="font-mono text-2xs text-tertiary">{o.slug}</span>
        {o.group && <Badge tone="neutral">{o.group}</Badge>}
      </div>
      {o.description && <p className="text-2xs text-tertiary mt-1 leading-relaxed">{o.description}</p>}
      <ul className="mt-1.5 space-y-0.5">
        {fields.map((f, i) => (
          <li key={i} className="flex items-baseline gap-1.5 text-2xs">
            <span className="text-secondary">{f.label}</span>
            <span className="font-mono text-tertiary">{f.type}{f.relation_to ? ` → ${f.relation_to}` : ''}</span>
            {f.primary && <span className="text-accent">name field</span>}
            {f.required && <span className="text-tertiary">required</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The run as it happens.
 *
 * Two decisions worth keeping:
 *
 *  - THE LIST GROWS DOWNWARD AND SCROLLS ITSELF. A panel that jumps to the top
 *    on every new step makes a fast run unreadable, and one that never scrolls
 *    hides the thing that is actually happening now.
 *  - A TOOL STILL RUNNING LOOKS DIFFERENT FROM ONE THAT FINISHED. The runner
 *    announces a call before executing it, so `status: 'running'` is the four
 *    seconds a lookup actually takes. Rendering that identically to a completed
 *    call would throw away the only part of this that reads as live.
 *
 * `result` is deliberately not rendered. A tool result is a JSON blob that can
 * be a hundred records; what a person watching wants is which tool, on what,
 * and whether it came back. The full transcript is one click away afterwards.
 */
function LiveSteps({ steps, name }: { steps: any[]; name: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' }); }, [steps.length]);

  return (
    <div className="rounded-md border border-subtle bg-surface-sunken">
      <div className="flex items-center gap-2 px-3 h-8 border-b border-subtle">
        <Loader2 className="w-3 h-3 animate-spin text-accent" />
        <span className="text-2xs text-secondary">{name} is working</span>
        <span className="ml-auto text-2xs text-tertiary tabular-nums">{steps.length} step{steps.length === 1 ? '' : 's'}</span>
      </div>
      <div ref={box} className="max-h-56 overflow-y-auto p-3 space-y-1.5">
        {steps.map((s, i) => {
          if (s.type === 'thought') {
            return <p key={i} className="text-2xs text-secondary leading-relaxed">{s.text}</p>;
          }
          if (s.type === 'error') {
            return <p key={i} className="text-2xs text-danger leading-relaxed">{s.message}</p>;
          }
          const running = s.status === 'running';
          const proposed = s.result?.proposed;
          const failed = s.result?.error;
          return (
            <div key={i} className="flex items-center gap-1.5 text-2xs font-mono">
              {running
                ? <Loader2 className="w-3 h-3 animate-spin text-tertiary shrink-0" />
                : failed
                  ? <X className="w-3 h-3 text-danger shrink-0" />
                  : <Check className={`w-3 h-3 shrink-0 ${proposed ? 'text-warning' : 'text-success'}`} />}
              <span className={`font-sans ${running ? 'text-tertiary' : 'text-secondary'}`}>
                {describeCall(s.name || '', s.args)}
              </span>
              {proposed && <span className="text-warning not-italic">proposed</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Run modal ─────────────────────────────────────────────────────────────────
function RunModal({ agent, ws, privy, onClose }: { agent: Agent; ws: string; privy: string; onClose: () => void }) {
  const [task, setTask] = useState('');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<any | null>(null);
  const [live, setLive] = useState<any[]>([]);
  const [err, setErr] = useState('');
  const examples = AGENT_TEMPLATES.find((t) => t.name === agent.name)?.examples ?? [];

  /**
   * Run, and watch it happen.
   *
   * The POST does not answer until the loop has finished, so the id is minted
   * here and the run polled alongside the request that is still in flight.
   * Polling rather than SSE for the same reason team chat polls: Realtime needs
   * anon-key RLS policies on the table, which would undo the /api/rpc proxy
   * every other read goes through.
   *
   * The poll is stopped by the `finally`, not by the run's own status — the
   * request settling is the authoritative end, and a poll that outlived it
   * would keep firing against a modal the user has already closed.
   */
  const run = async () => {
    if (!task.trim()) return;
    const runId = crypto.randomUUID();
    setBusy(true); setErr(''); setOut(null); setLive([]);

    const timer = setInterval(async () => {
      const row = await getAgentRun(privy, runId);
      if (row?.steps?.length) setLive(row.steps);
    }, 1200);

    try { setOut(await runAgentTask(privy, ws, agent.id, task, runId)); }
    catch (e: any) { setErr(e.message || 'Run failed'); }
    finally { clearInterval(timer); setBusy(false); }
  };
  const approve = async () => {
    setBusy(true);
    try { const r: any = await approveRun(privy, ws, out.runId); const bad = refused(r); if (bad) setErr(bad); setOut({ ...out, status: 'done', result: (out.result || '') + (bad ? '' : '\n\nApplied.') }); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4" onClick={onClose}>
      <div className="bg-surface border border-subtle rounded-xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="h-12 flex items-center gap-2 px-4 border-b border-subtle">
          <Bot className="w-4 h-4 text-accent" />
          <h3 className="text-sm font-medium text-primary flex-1 truncate">Run {agent.name}</h3>
          <button onClick={onClose} className="p-1.5 rounded-md text-tertiary hover:bg-surface-hover" aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 space-y-3">
          <textarea autoFocus value={task} onChange={(e) => setTask(e.target.value)} rows={3} className="input-field !h-auto py-2 resize-y" placeholder="Describe the task, e.g. 'List overdue invoices and draft a reminder task for each.'" />
          {/* Only shown for an agent still carrying a template's name — once it's
              renamed we no longer know these examples suit it. */}
          {examples.length > 0 && !task && (
            <div className="flex flex-wrap gap-1.5">
              {examples.map((ex) => (
                <button key={ex} onClick={() => setTask(ex)}
                  className="text-2xs text-left px-2 py-1 rounded border border-subtle text-tertiary hover:border-strong hover:text-secondary transition-colors">
                  {ex}
                </button>
              ))}
            </div>
          )}
          <Button variant="primary" onClick={run} disabled={busy || !task.trim()} className="w-full">
            {busy ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Working…</> : <><Play className="w-3.5 h-3.5" /> Run</>}
          </Button>

          {/* An agent turn is the longest wait in the product — it can call
              several tools against a BYO key before it says anything. Until
              0095 that wait was a spinner over a transcript being built in
              memory, which is why the most interesting thing the product does
              was invisible the entire time it was happening. */}
          {busy && !out && (
            live.length
              ? <LiveSteps steps={live} name={agent.name} />
              : <ThinkingLine
                  kind="composing"
                  size="avatar"
                  label={`${agent.name} is working`}
                  hint="Reading your workspace and deciding what to do"
                  className="rounded-md border border-subtle bg-surface-sunken py-6"
                />
          )}

          {err && <div className="rounded-md border border-danger/30 bg-danger/5 p-2.5 text-xs text-danger">{err}</div>}

          {out && (
            <div className="rounded-md border border-subtle bg-surface-sunken p-3 space-y-2 text-xs">
              <p className="text-secondary whitespace-pre-wrap">{out.result}</p>
              {out.proposed?.length > 0 && (
                <div className="rounded border border-warning/30 bg-warning/5 p-2">
                  <div className="font-medium text-primary mb-1">{out.proposed.length} proposed change(s)</div>
                  {out.proposed.map((p: any, i: number) => <Proposal key={i} p={p} />)}
                  {out.status === 'awaiting_approval' && (
                    <Button size="sm" variant="primary" className="mt-2" onClick={approve} disabled={busy}>
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Approve &amp; apply
                    </Button>
                  )}
                </div>
              )}
              <details className="text-tertiary">
                <summary className="cursor-pointer select-none">Steps ({out.steps?.length || 0})</summary>
                {(out.steps || []).map((s: any, i: number) => (
                  <div key={i} className="text-2xs mt-1 truncate">{s.type === 'tool' ? `→ ${describeCall(s.name || '', s.args)}` : s.type === 'thought' ? `· ${s.text?.slice(0, 90)}` : s.type === 'error' ? `✕ ${s.message || ''}` : JSON.stringify(s).slice(0, 90)}</div>
                ))}
              </details>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A div, not a <label>. Every group here holds BUTTONS (tool chips, autonomy
 * cards, schedule options), and a label forwards any click inside it to its
 * first labelable descendant — so clicking the "Tools" heading, its hint or the
 * gap between two chips silently toggled the first tool. Inputs get aria-label.
 */
function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <div className="text-xs font-medium text-secondary mb-1">{label}</div>
      {children}
      {hint && <div className="text-2xs text-tertiary mt-1">{hint}</div>}
    </div>
  );
}

/** A UTC hour, as the reader's wall clock — the schedule is stored in UTC. */
function localHour(h: number): string {
  const d = new Date(); d.setUTCHours(h, 0, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

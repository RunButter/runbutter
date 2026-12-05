'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePrivy } from '@privy-io/react-auth';
import {
  ArrowUp, MessageSquareText, Presentation, FileText, Receipt, Radar, Bot, Clock, ChevronRight,
} from 'lucide-react';
import { getWorkspace } from '@/lib/crm/data';
import { listThreads, type CopilotThreadRow } from '@/lib/crm/copilot';

/**
 * Ask — the Copilot as a page.
 *
 * It does not run a conversation itself. Sending hands the question to the dock
 * (`copilot:open`), which is the ONE place a turn runs: same approvals, same live
 * steps, same history, and the answer stays beside whatever screen the person
 * goes to next. This page is the front door — a greeting, a box, starters and
 * the recent conversations — not a second chat.
 */

const STARTERS = [
  'Which invoices are overdue, and who owes the most?',
  'What moved in the pipeline this week?',
  'Draft a follow-up to the oldest open deal',
  'Who have we not contacted in 30 days?',
];

const SHORTCUTS = [
  { href: '/maps', label: 'Whiteboards', icon: Presentation },
  { href: '/docs', label: 'Docs', icon: FileText },
  { href: '/objects/invoices', label: 'Invoices', icon: Receipt },
  { href: '/leads', label: 'Find leads', icon: Radar },
  { href: '/agents', label: 'Agents', icon: Bot },
];

function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function ago(s: string) {
  const m = Math.round((Date.now() - new Date(s).getTime()) / 60000);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'Yesterday' : `${d} days ago`;
}

const ask = (detail: Record<string, unknown>) => window.dispatchEvent(new CustomEvent('copilot:open', { detail }));

export default function AskPage() {
  const { ready, authenticated, user } = usePrivy();
  const privy = authenticated && user ? user.id : null;
  const [text, setText] = useState('');
  const [threads, setThreads] = useState<CopilotThreadRow[] | null>(null);
  const [hello, setHello] = useState('Hello');
  const ta = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { setHello(greeting()); ta.current?.focus(); }, []);
  useEffect(() => {
    if (!ready || !privy) return;
    getWorkspace(privy).then((w) => (w ? listThreads(privy, w.id) : null)).then((t) => setThreads(t ?? []));
  }, [ready, privy]);

  const send = (q?: string) => {
    const msg = (q ?? text).trim();
    if (!msg) return;
    ask({ text: msg, fresh: true });
    setText('');
  };

  return (
    <div className="flex-1 overflow-auto">
      <div className="mx-auto w-full max-w-2xl px-4 pt-[14vh] pb-16">
        <div className="text-center animate-in fade-in-0 slide-in-from-bottom-2 duration-500">
          <div className="mx-auto mb-5 h-10 w-10 rounded-xl bg-inverse text-inverse-fg inline-flex items-center justify-center">
            <MessageSquareText className="w-5 h-5" />
          </div>
          <h1 className="text-3xl font-normal tracking-tight text-primary">{hello}</h1>
          <p className="mt-2 text-sm text-tertiary">Ask anything about your company — it reads your records and drafts changes for you to approve.</p>
        </div>

        <form onSubmit={(e) => { e.preventDefault(); send(); }}
          className="mt-8 rounded-xl bg-surface ring-1 ring-subtle shadow-card focus-within:ring-strong transition-shadow animate-in fade-in-0 slide-in-from-bottom-2 duration-500 delay-75 fill-mode-both">
          <label htmlFor="ask-box" className="sr-only">Ask the Copilot</label>
          <textarea id="ask-box" ref={ta} value={text} onChange={(e) => setText(e.target.value)} rows={3}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder="Example: which deals close this month, and which have gone quiet?"
            className="block w-full resize-none !bg-transparent !border-0 !shadow-none !ring-0 rounded-t-xl px-4 pt-3.5 text-sm text-primary placeholder:text-tertiary !outline-none" />
          <div className="flex items-center gap-2 px-3 pb-3">
            <span className="text-2xs text-tertiary">Enter to send · Shift+Enter for a new line</span>
            <button type="submit" disabled={!text.trim()} aria-label="Send"
              className="ml-auto h-8 w-8 inline-flex items-center justify-center rounded-lg bg-inverse text-inverse-fg disabled:opacity-30 transition-opacity">
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        </form>

        <div className="mt-4 flex flex-wrap justify-center gap-2 animate-in fade-in-0 duration-500 delay-150 fill-mode-both">
          {STARTERS.map((s) => (
            <button key={s} onClick={() => send(s)}
              className="h-8 px-3 rounded-lg ring-1 ring-subtle bg-surface text-xs text-secondary hover:text-primary hover:bg-surface-hover transition-colors">
              {s}
            </button>
          ))}
        </div>

        <section className="mt-14">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-xs text-secondary">Recent conversations</h2>
            <button onClick={() => ask({ fresh: true })} className="text-xs text-tertiary hover:text-primary">New conversation</button>
          </div>
          {threads === null ? (
            <div className="space-y-1.5">{[0, 1, 2].map((i) => <div key={i} className="h-11 rounded-lg bg-surface-hover animate-pulse" />)}</div>
          ) : threads.length === 0 ? (
            <p className="text-xs text-tertiary rounded-lg ring-1 ring-subtle px-3 py-3">No conversations yet — your first question starts one.</p>
          ) : (
            <ul className="rounded-lg ring-1 ring-subtle divide-y divide-subtle overflow-hidden">
              {threads.slice(0, 6).map((t) => (
                <li key={t.id}>
                  <button onClick={() => ask({ thread: t.id })}
                    className="w-full h-11 px-3 flex items-center gap-2.5 text-left hover:bg-surface-hover transition-colors">
                    <Clock className="w-3.5 h-3.5 text-tertiary shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-sm text-primary">{t.title || 'Untitled conversation'}</span>
                    <span className="text-2xs text-tertiary shrink-0">{ago(t.updated_at)}</span>
                    <ChevronRight className="w-3.5 h-3.5 text-tertiary shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-8">
          <h2 className="text-xs text-secondary mb-2">Jump to</h2>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {SHORTCUTS.map((s) => (
              <Link key={s.href} href={s.href}
                className="h-16 rounded-lg ring-1 ring-subtle bg-surface flex flex-col items-center justify-center gap-1.5 text-xs text-secondary hover:text-primary hover:ring-strong transition-all">
                <s.icon className="w-4 h-4" /> {s.label}
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

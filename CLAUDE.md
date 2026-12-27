# RunButter — Project Context (Claude Code)

**RunButter** (formerly HireBTR) — an open-source **company OS**, MIT. One relational Postgres core
across **Sales · Finance · Marketing · Projects · HR** (+ Docs, Automate, Team). Live at **runbutter.app**.

> **Hard rule:** the original ATS is the **HR module** — keep it. Nothing is deleted in the pivot.
> Its motto still stands for that module: *hire better by skills and personality.*

## Stack
- Next.js 14 (App Router), React, **Tailwind v3**, **Geist** font.
- **Public repo: `RunButter/runbutter`** (MIT). `CasperCrypto/hirebtr` is the private origin the
  hosted app deploys from; the public one is pushed to deliberately, not automatically.
- **Supabase** (Postgres). Auth via **Privy** (NOT Supabase Auth).
- Stripe (billing), Resend (email), Google Calendar (interviews), @dnd-kit (kanban), Chart.js (radar),
  cmdk + Radix (shadcn primitives), pdf-lib + signature_pad (e-sign).

## Deploy
> **This file is PUBLIC** — it ships in an open-source repository. Keep engineering
> context here and keep instance state out: no project refs, no dashboard URLs, no
> "which security migration has not run on production yet". That last one is a map.
- Pushing the default branch triggers the host's auto-deploy.
- Migrations live in `supabase/migrations/00NN_*.sql`. **`npm run migrate` applies them**
  (session pooler, port 5432); `npm run migrate:status` shows what is pending. Applying
  them by hand in the SQL Editor still works — `--mark-applied` reconciles the ledger
  afterwards. Re-run `npm run bundle:sql` after adding one, or CI fails on a stale
  `supabase/schema.sql`.
- **Schema state: 0001–0134 applied (0001–0107 verified 2026-08-14 and 0125–0134 on 2026-10-14
  through the Supabase connector — read from `pg_proc`, not taken on trust; 0108–0124 confirmed
  applied by the owner).** Do not take any of that on trust when
  something behaves oddly — paste **`supabase/verify-recent.sql`** into the SQL editor. It probes for
  what each recent migration CREATES rather than reading a version number, so it answers honestly on
  a database that was migrated by hand and has no ledger. 0088 is the one worth confirming: without
  it `update_record` blanks every column a partial update does not mention, and nothing says so.
- **Billing reaches the product through TWO columns.** Stripe writes `companies.plan`; every
  new-platform screen reads `workspaces.plan` (`get_my_workspace`, 0051). 0005's trigger only
  ever copied it AFTER INSERT, so an upgrade never arrived — 0090 adds the update trigger and
  repairs the drift. `companies_plan_check` also predated the pivot and rejected `team`/`business`;
  it now accepts both those and the legacy names, which `normalizePlan()` still maps.
- **Migration conventions that keep biting:**
  - Adding a parameter to a Postgres function creates an **overload**, not a replacement, so a
    signature change must `drop function` first. `save_agent` (0068, 0084), `save_doc` (0081,
    0085, 0086), `post_message` (0081) and `create_api_key` (0078) all do this deliberately.
  - A default that means "unset" must be `null`, not a real value. 0081 gave `save_doc.p_kind` a
    `'doc'` default, which made "I am not saying" indistinguishable from "make it a document" and
    silently converted tables back into docs; 0085 fixed it.
  - Clients should fall back to the older signature when a migration has not run, so the feature
    degrades instead of the screen breaking.
  - **A new SECURITY DEFINER function needs a REVOKE, and `grant … to service_role` alone is not
    it.** Postgres grants EXECUTE to PUBLIC on every function it creates and `anon` inherits through
    PUBLIC, so a function that grants nobody anything is still callable with the public browser key
    — which bypasses RLS and routes around `/api/rpc`, the only thing that verifies a Privy token.
    Always the pair:
    ```sql
    revoke all on function <name>(<args>) from public, anon, authenticated;
    grant execute on function <name>(<args>) to service_role;
    ```
    0046 established this and then **every migration from 0047 to 0104 undid it**, because the house
    style became `grant execute … to authenticated, anon`. By 2026-08 that was **69 DEFINER functions
    anon-callable on production**, including the whole CRUD monolith, `create_api_key`,
    `rename_workspace`, and three `builtin_extras_*` helpers that take no `p_privy` and authorise
    nothing at all. 0105 sweeps them; **`npm run check:grants` is a CI gate** so it cannot happen a
    third time. It caught 0106 on its first run — which is exactly the point.
- **Ops each feature needs** (nothing mails, sends or fires without them) — the full table is in
  `docs/install.md`: crons for automations, newsletters, sequences, posts and agents authenticate
  with `x-cron-secret: <service-role key>`; finance reminders and the Excel sweep use `CRON_SECRET`.
  `NEXT_PUBLIC_SITE_URL` decides every unsubscribe link and OAuth redirect. `RESEND_WEBHOOK_SECRET`
  is what makes bounces suppress. `POST /api/sanctions/refresh` once, or screening stays `no_data`.
- `UMAMI_*` env vars only if you deploy Umami.
- **`careers_slug` lives on `companies`, not `workspaces`** — easy to get wrong; the careers page
  resolves the company by slug.
- **This sandbox cannot reach `supabase.co`.** Any data-backed page rendered locally shows its empty
  state (careers 404s, a public form says "isn't available"). That is the network, not a bug — check
  the RPC through the Supabase connector before chasing it.

## Self-hosting
- **`npm run migrate` is now the way to apply schema** — `scripts/migrate.mjs` against any Postgres.
  It applies `supabase/bootstrap.sql`, then `supabase/legacy/*` (**only on an empty database**),
  then every numbered migration, one transaction each, recorded in `schema_migrations`.
  `npm run migrate:status` lists what is pending. **Supabase needs the SESSION pooler (5432)**, not
  the transaction pooler (6543).
- **`supabase/bootstrap.sql`** creates the roles, `auth` schema and `storage.buckets`/`objects` the
  schema assumes exist. Every statement is guarded, so it is a **no-op on real Supabase** — that is
  what removes the branch from the runner. Storage table shapes match `supabase/storage-api`.
- **`docker compose up`** = Postgres + PostgREST + storage + nginx gateway + app. The gateway exists
  because `supabase-js` talks to ONE origin with `/rest/v1/` and `/storage/v1/` prefixes. GoTrue is
  absent on purpose — auth is Privy, which is the one hosted dependency and cannot be removed.
- **`scripts/gen-keys.mjs`** mints the JWT secret and the anon/service keys. Never ship defaults:
  Supabase's own self-host guide publishes a demo `service_role` key that bypasses RLS everywhere.
- `output: 'standalone'` in `next.config.js` is for the Docker image; Render is unaffected.

## Critical conventions
- **`supabase.rpc()` returns `{ data, error }` — it never throws.** Always check `error` (recurring bug
  source). It's a `PromiseLike`, so **no `.catch()`** — use `.then(ok, err)`.
- **Auth pattern:** `set_config('app.current_privy_user_id', user.id, false)` then **`SECURITY DEFINER`
  RPCs** taking `p_privy text`. Anon EXECUTE is revoked (0046), so they only work through the
  **`/api/rpc` proxy**, which verifies the Privy JWT and calls as `service_role`.
- **Workspace resolution:** new-platform pages resolve via the **`accounts`** table (`get_my_workspace`
  → `effective_workspace`, latest def in **0051**). The HR half uses `hr_company_id()` off
  `company_users`. `workspace_id == company_id` (same uuid, 0005 sync trigger).
- **Resolving a company from `company_users` by `privy_user_id` alone is wrong twice over.**
  `.single()` throws "multiple rows returned" for anyone in two companies (broke sign-in once);
  `.limit(1)` **without `ORDER BY`** silently returns an *arbitrary* company, which reads as
  "my positions disappeared" while the careers page (resolving by slug) still shows them.
  HR screens must use **`resolveHrCompany()` / `resolveHrCompanyId()` (`lib/hr/company.ts`)** —
  it mirrors `hr_company_id()` (0051): active workspace first, else the OLDEST membership.
- **CRUD monolith** (`list/get/create/update/delete_record`) is redefined IN FULL per migration —
  extend the latest def rather than adding a parallel one. New subsystems get **dedicated RPCs**.
  - **`update_record` semantics (0088): key ABSENT = leave the column alone; key PRESENT = write it,
    including NULL to clear.** The test is `p_data ? 'field'`. Before 0088 every branch except
    `transactions` used a bare `nullif(p_data->>'x','')`, so a partial update **blanked every field
    it did not mention** — an agent linking an invoice to a company erased its number, dates and
    notes. The UI never hit it because the form posts every field; agents, the REST API and Excel
    sync do not. Keep the `case when p_data ? …` form when adding a column.
  - **`assets` had no create or update branch until 0088** despite being listed, deletable, in the
    nav and having a page — the Add button raised `UNKNOWN_OBJECT`. Check a new object appears in
    ALL FIVE functions.
- **Migrations** are idempotent (`create or replace`, `add column if not exists`) and end with
  `notify pgrst, 'reload schema';`.
- **Cost rule:** never add LLM/API calls to resume parsing or scoring. Resume search = Postgres FTS
  (`tsvector` + GIN). AI features are **BYO key** only.
- **Sample fallback:** `lib/crm/*.ts` loaders return sample data + `live:false` when unauthenticated or
  an RPC is missing → amber "Sample" badge.
- Psychometrics: discrete int columns on the latest `assessment_results`
  (overall/personality/work_style/screening_score) + Big-5 in `personality_data` JSONB.

- **Custom objects (0087)** are what make this a general tool rather than five hardcoded verticals.
  - **JSONB, never DDL.** A SECURITY DEFINER function running `CREATE TABLE` from user input is one
    escaping mistake from arbitrary DDL across every tenant — same reasoning as `segment_match`.
    Rows live in `custom_records.data jsonb`; one GIN index serves every workspace.
  - **The CRUD monolith gained one branch each, at the END.** That ordering is the safety property:
    a custom object can never shadow a built-in, and `reserved_object_slug` refuses the name at
    creation so the collision is impossible rather than merely lost. Because everything downstream
    (agent tools, `/api/mcp`, the CSV feed, Excel sync, imports, `RecordTable`) goes through those
    five functions, a custom object is first-class everywhere for free. **Extend them; never add a
    parallel path.**
  - `coerce_custom_value` **fails closed** — a bad number, date or select option is REJECTED, not
    stored as text, because the CSV feed and agents trust the declared type. URLs are http/https
    only. Undeclared keys are DROPPED so a payload can't widen the row's shape.
  - Deleting a FIELD deliberately leaves the values in `data` — re-adding it brings them back.
    Deleting an OBJECT cascades to fields and rows, which is why it is owner/admin only.
  - `lib/crm/custom.ts` converts a custom object into the **same `ObjectDef`** the registry
    produces, which is why no view needed changing.

- **Workspace builder** (`lib/workspace/*`, `/api/workspace/build`) — describe a business, get a
  plan of objects and fields. **The plan is DATA and creating is a separate act**: the route returns
  a blueprint and writes nothing, and applying it loops the ordinary `save_custom_object` /
  `save_custom_field` calls the manual builder uses. That separation is the security model, not a
  UX preference — the description is untrusted and so is anything a model does with it, so the
  reply is re-validated against the same whitelist SQL enforces and then shown to a person. A
  prompt injection's best outcome is a silly plan somebody declines.
  - **Templates are not a fallback** — they work with no AI key, on the free plan, identically
    every time, AND they are the few-shot examples the model sees, so the two halves cannot drift.
    A template never recreates a built-in; it links to one with a `relation` field.
  - `lib/workspace/blueprint.ts` **must stay import-free of `lib/crm/custom.ts`** — that file is
    `use client` and pulls in the browser Supabase client, which breaks a route handler at
    page-data collection. Next reports it as *"join is on the client"*, which is not a followable
    clue; the field vocabulary lives in `blueprint.ts` for exactly this reason.

## Custom objects + the workspace builder (0087)
- Rows in **`custom_records.data jsonb`**, never a generated table. A `SECURITY DEFINER` function
  running `CREATE TABLE` from user input is one escaping mistake from arbitrary DDL across every
  tenant. One GIN index serves every workspace.
- Values are **coerced against the declared type and fail closed** — a bad number, date or select
  option is rejected, not stored as text — because the CSV feed and the agents trust that type.
  Undeclared keys are dropped, so a payload cannot widen a row's shape.
- A custom object gets **one branch at the END of each of the five CRUD functions**, so a built-in can
  never be shadowed whatever an object is called (`reserved_object_slug` refuses the name anyway).
  Because everything downstream reads those five, a new object is immediately a page, an
  agent tool target, a CSV feed row and an Excel sync target.
  **The nav was the exception, and it was a bug, not a design.** `custom_objects.group_key` was
  written by the create form from day one and read by nothing, so a custom object was reachable
  only from the "Open" button on Settings → Objects. `lib/crm/nav.ts` (`navWithCustomObjects` +
  `useNav`) now folds them into `NAV` for both the rail and ⌘K; the section is a **picker over
  `CUSTOM_OBJECT_GROUPS`**, changeable after creation, and an unrecognised value (the trade
  templates ship `Fleet`, `Practice`, `Orders`…) becomes its own section before Settings rather
  than disappearing. Automate/Settings/Account are deliberately not offered. **If something works for `companies` and
  not for `job_sites`, that is a bug in one of the five, not a missing feature.**
- **0089: a relation resolves to a name in SQL** (`<key>_label` beside the raw uuid).
  `custom_relation_label` is a whitelist CASE, **never dynamic SQL**; an unknown target returns NULL so
  the reader falls back to the raw value. The HR tables are deliberately absent from it — they are
  tenanted by `company_id` through a different resolver.
- **`lib/workspace/blueprint.ts` has ZERO imports on purpose.** The AI builder's prompt is assembled in
  a route handler, and importing `lib/crm/custom.ts` (which is `use client`) breaks the build at
  page-data collection. Field types AND `OBJECT_ICON_NAMES` live there; `lib/crm/object-icons.ts` maps
  those names to components and **throws at import** if one has none.
- **The AI builder returns a PLAN and writes nothing.** `/api/workspace/build` → `normalizeBlueprint`
  → a human reads it → applying is a loop of the same `save_custom_object`/`save_custom_field` calls
  the manual builder uses. That separation is the security model: the description is untrusted, so is
  anything a model does with it, and the worst a prompt injection achieves is a silly plan somebody
  declines.
- **`lib/workspace/templates.ts` = 10 trades**, and they are also the few-shot examples the model is
  shown, so improving a template improves what the AI produces. None recreates a built-in.

## Editing the BUILT-IN objects (0097)
- 0087 let a workspace define its own objects; the eleven that ship stayed frozen. 0097 gives them
  the same two things: a per-workspace **presentation** and **fields**.
- **Two tables, kept apart on purpose.** `object_overrides` is presentation — name, icon, sidebar
  section, hidden, column order/labels — so resetting it is a DELETE and costs nothing.
  `custom_fields.builtin_slug` is DATA, reusing 0087's field table verbatim (same eleven types, same
  `coerce_custom_value`, same fail-closed rules). A second field vocabulary for built-ins would have
  drifted inside a month and the CSV feed would have to know which kind it was looking at.
- **Values go in `custom_fields jsonb`, the column that was always there.** It has been on people,
  organizations, invoices, expenses, assets and pipeline_records since 0001 — declared, written by
  nothing, read by nothing — and `object_fields` was created in the same migration to describe them
  and never got an RPC either. 0097 connects that idea and adds the column to the five tables that
  lacked it. **`object_fields` stays dead**: four object types, a different type vocabulary.
- **The monolith is extended, not forked.** list/get/create/update_record are redefined IN FULL and
  each gains exactly ONE call — `builtin_extras_addmany`/`builtin_extras_add` on the way out,
  `builtin_extras_write`/`builtin_extras_write_scoped` on the way in. That is what makes a field
  added to Companies real in the table, the form, CSV import (which reuses `create_record`), the
  Excel sync, `/api/mcp` and every agent tool at once. `delete_record` needs nothing — the extras
  are a column of the row it already deletes.
- **`update_record` has no `p_workspace`** (it derives tenancy from `p_privy`), so the extras write
  must read the workspace off the ROW and then check it against the caller's — trusting it would let
  any authenticated user write a field into another tenant's record while the named-column update
  silently matched nothing. That is `builtin_extras_write_scoped`.
- **Extras merge UNDER the named columns**, and `builtin_reserved_field_key` refuses a colliding key
  at definition time. A field called `amount` that was stored and then shadowed on the way out is
  the kind of bug nobody can explain.
- **Two slug rules, and they are not the same question.** `builtin_object_slug` (fields) folds
  `offers`→`invoices` because they are one physical column; `builtin_view_slug` (presentation) does
  not, because Offers is its own screen and renaming it must not rename Invoices. `organizations`
  folds under both.
- **Column order: the override's order first, then every shipped column it does not mention.**
  Anything else silently hides future columns from everyone who ever touched this screen.
- **A built-in's own columns can be hidden, never deleted** — real code reads `invoices.amount`.
  Extra fields can be deleted and the values stay, exactly as for a custom object.
- `create_record`'s `assets` branch passed an explicit NULL for `category`, which is
  `NOT NULL DEFAULT 'other'` — **an explicit null overrides a default**, so adding an asset without
  picking a category has raised a constraint violation since 0088 added the branch. Fixed here. The
  whole class was swept: it was the only one.
- UI: `components/crm/ObjectCards.tsx` (its own file because a page can only export a default, which
  makes anything in a page file unrenderable without signing in). Cards are **collapsed by default,
  one open at a time**.

## Automations v3 (0132) + the built-in scheduler — "check if automations works"
**The answer was no, in five ways, all silent.** Each saved fine, showed in the list, and did nothing:
- **Most writes never drained the queue.** The SQL trigger only QUEUES an event. The generic record
  form pinged a public `/api/automations/tick`, but its 15 s throttle SKIPS rather than defers, so the
  second edit in a burst waited for the next nudge (on a quiet day, the cron nobody configured); deals,
  orders, forms and chats never nudged at all, and schedules had only the cron. The docs said event
  triggers "fire instantly". Now:
  `instrumentation.ts` → `lib/scheduler/internal-cron.ts` ticks every minute (agents every ten) on any
  long-lived server, and `lib/automations/kick.ts` wakes it 1.5 s after any `/api/rpc` write, form
  submit or new chat (coalesced). Off on Vercel and with `RUNBUTTER_INTERNAL_CRON=off`.
  - **The import in `instrumentation.ts` MUST be inside `if (NEXT_RUNTIME === 'nodejs') { … }`.** An
    early `return` is not dead code to webpack, so the edge compile bundled the dispatcher and the
    build died on `crypto`.
- **Half the product could not be a trigger.** Deals, orders, form submissions, chats, candidates and
  custom objects had no `emit_automation_event` trigger. 0132 adds them; `automation_payload` flattens
  what a person means (`{{company}}`, `{{stage}}`, a form's fields, a chat's first `{{message}}`).
- **"Is paid" fired on every later edit of a paid invoice.** There was no way to say "BECOMES paid".
  0132 stores `_previous` on updates and the dispatcher has `changed`/`changed_to`/`changed_from`;
  no-op updates (only `updated_at`/`position` moved) emit nothing. The editor offers "changes to"
  FIRST for updates — it is what people mean nine times out of ten.
- **Schedules fired at boot time, not at a time.** `automation_schedule_due` now takes `at` + `day`
  + an IANA `tz` (checked against `pg_timezone_names`); without `at` it keeps the old 24h/7d rule.
- **Webhook/schedule rules carried a fake `object`** (`companies`) and fired on company inserts.
  `save_automation` stores `object = event = trigger_type` for them; a one-off UPDATE repairs old rows.
- Also: viewers can no longer edit (`automation_editor`); an edit re-assigns `owner_privy` to the editor
  (whose identity the run uses); emails escape record values and drop invalid recipients (max 10).

**New steps:** `post_to_chat` (via `post_agent_message`), `add_note` (`add_record_note`, source
`automation: <name>`), `run_agent` (plan-gated, `executeAgentRun` at depth 1 — the agent keeps its
own autonomy). `ask_ai` → `{{ai_output}}`, `run_agent` → `{{agent_output}}` for later steps.

**Test is a real run with a seat belt.** `test_automation` inserts an event (source `test`) for the
newest real record; `/api/automations/test` claims exactly that event and returns per-step results.
Emails, chat, AI, agents and webhooks really run; record writes and notes are DRY RUNS; a disabled
rule still runs; failing filters are reported and ignored; tests are never retried.

**UI** = `components/crm/AutomationEditor.tsx` (a sentence: WHEN … only if … THEN steps) over
`lib/automations/vocab.ts` — the ONE vocabulary of trigger objects, fields, ops, steps and the nine
`RECIPES`, read by the editor, the cards (`describeTrigger`), the Copilot's approval card and
`propose_automation`'s validation. A picker for every field; no JSON anywhere. Missing config
(channel, agent, recipient) is refused at Save with "Step 2: pick an agent", not discovered in the
run log. Cards show last run + "N failed this week" from `get_automations`.
- **The base input class must not carry `w-full`.** It beat the `w-auto` appended after it and
  stacked every picker of the sentence on its own row.
- `propose_automation` validates against the same vocab: unknown objects refused, channels resolved
  by name, a raw webhook URL still never carried, `changed_*` dropped on non-updates.
- Verified end-to-end against a real database (`processEvent` + the real SQL, 26 checks): escaping,
  signed webhooks, chat, notes, `changed_to` not re-firing, schedules once per day, an automation's
  own write not triggering others (depth guard), dry-run tests, form triggers, Copilot proposals.

**Agents screen (same pass):** its `Field` wrapper was a `<label>` around groups of BUTTONS, so a
click on a heading, a hint or the gap between chips toggled the first tool — it is a `div
role="group"` now. Runs awaiting approval lead the page; proposals and steps read as sentences
(`describeCall`, shared with the Copilot); each card shows its last run; the duplicate Skills library
became a link.

## Sheets calculate + mail merge (2026-10) — from the ArtCraft "Craft" apps
Reviewed `storytold/gridcraft`, `wordcraft`, `craft-launcher` (all MIT OR Apache-2.0, Rust/egui). The
APPS do not fit (desktop/canvas UIs, alpha, no embed API, an office suite is not a company OS); two
PIECES did. Photo/video/audio/launcher: nothing for us.
- **GridCraft's formula engine → `public/sheetcalc.wasm`.** Its engine crates (core, formula,
  functions, model, calc, numfmt) have NO UI, thread or fs dependencies, so they compile to
  wasm32 cleanly. `wasm/sheetcalc/` is the bridge: ONE JSON-in/JSON-out call over a raw C ABI (no
  wasm-bindgen, zero imports, ~620 KB gzipped), stateless — the workbook is rebuilt per call because a
  sheet is small and a stateless engine cannot drift from the markdown. Pinned by git `rev`; the
  compiled file is COMMITTED so neither CI nor the host needs Rust. `npm run build:sheetcalc` rebuilds
  it, runs the bridge's tests and writes `lib/sheets/sheetcalc-meta.json` (sha → cache-busting `?v=`).
  - **GridCraft's own web build has no clock**: `now_serial()` returns a hard-coded 46302.5 on wasm,
    so TODAY() is frozen there. We pass the reader's local now through `Calc.fixed_now`.
  - **Amount formats carry into formulas** (`carried_formats`): `=B2*C2` over "$1,250.00" shows
    "$3,750.00", a SUM of "8,500"s shows "50,900"; percentages and dates do not travel. Excel does
    this; without it every total read "3750".
  - **CSP needs `'wasm-unsafe-eval'`** (added; the CSP is report-only today) or enforcing it later
    breaks every sheet with a formula.
- **The markdown stays the document.** A cell stores what was typed (`=B2*C2`, `$2.50`); values are
  derived on render and never stored. Header row = row 1, so data starts at row 2 exactly as on screen.
  The engine loads only when a sheet contains `=`. Exports (PDF/Word/CSV) write VALUES
  (`sheetWithValues`) — a CSV carrying live formulas into someone's Excel is the classic CSV injection;
  Markdown export keeps the formulas. `get_doc` adds `values` for sheets (`lib/sheets/calc-server.ts`,
  same wasm via fs) so an agent never does arithmetic over a table, and `save_doc` tells models to write
  formulas. **Doc cards compute only when the 1,200-char preview is the whole sheet** — otherwise a
  `=SUM()` over cut-off rows would show a confident wrong number; they show "ƒx" instead.
- Editor: column letters + row numbers, formula bar, click a cell while typing a formula to insert it
  (shift-click = range), autocomplete ranked by what people actually use (alphabetical offered
  SUBSTITUTE for "=SU"). Not done: references do NOT shift when a row/column is deleted (GridCraft has
  `formula::adjust` for it — expose it through the bridge if this bites).
- **Mail merge** (`lib/docs/merge.ts`, `components/docs/MailMerge.tsx`) — WordCraft's idea, more at home
  here because the records ARE the data. `{{first_name}}` etc. filled per selected person/company/
  invoice/custom record (fields read from the rows, so custom fields come too; `{{today}}`, `{{name}}`),
  unknown fields warned about BEFORE generating, max 200. Outputs: one PDF (pdf-lib page copy), a zip of
  PDFs, one Word file with page breaks, or "Save as documents" through save_doc. All in the browser.
  Candidates are not a source yet (HR is not a CRUD object).
- Also from WordCraft: word count + reading time, and find & replace on the markdown (plain text,
  never a user regex; `rb-file:` ids are never rewritten).

## Support inbox + website chat widget (0131) — `docs/chat-widget.md`
- **Native, not Chatwoot.** Chatwoot is MIT outside `enterprise/` (checked against its LICENSE) and
  was read as a feature spec only: running it alongside is Rails + Redis + Sidekiq per install and a
  second copy of every customer. Here the person who writes in IS a row in People.
- **Three states, set by who spoke last** (Plain's model): `open` = To do (customer waiting),
  `pending` = Waiting (we replied), `closed` = Done. A visitor message → open; a team reply →
  pending. Nobody files anything, which is the only way an inbox stays honest.
- **The visitor has no account. Their key is DERIVED: `HMAC(server key, conversation id)`**
  (`lib/support/token.ts`), and the DB stores only `sha256(token)`. Derived rather than random so a
  reply EMAIL can link back into the thread without the secret ever being stored. That is why the
  ROUTE mints the conversation id (`support_start(p_id, …)`). Rotating `SECRETS_MASTER_KEY` closes
  every open visitor link — the right failure.
- **The chat runs in an IFRAME on our origin** (`/support/<widget>?embed=1`), opened by
  `public/support.js` on the customer's site. The host page never sees the conversation key (it is
  in the iframe origin's localStorage) and no CSS crosses. **`/support/*` is the ONLY path exempt
  from `X-Frame-Options`** (`next.config.js` headers use `'/((?!support/).*)'` for the rest). The
  iframe calls `/api/support/visitor` SAME-ORIGIN, so that POST endpoint has no CORS surface; the
  one cross-origin read is `GET ?widget=` (colour + title of an ENABLED widget), which is also what
  makes "Turn off" remove the button from every site at once.
- Visitor functions are service_role only and reached through the route (rate-limited per IP);
  nothing was added to `keep_public`. **Internal notes are filtered in SQL** in `support_poll`, the
  one function a visitor reads through. 500 visitor messages per conversation, 4000 chars each.
- **A widget starts OFF** (`get_support_widget` creates it disabled). Nothing appears on anyone's
  site until an owner/admin presses the switch.
- **A visitor's email makes a person** (`support_link_person`, source `chat`) — the same promise a
  form makes — inside `enforce_record_limit`; over the limit the chat still happens, unlinked.
  Refusing a customer's message over a billing limit is the wrong failure.
- **One reply path:** `lib/support/reply.ts` → `reply_support`, shared by `/api/support/reply` and
  the `reply_conversation` agent tool, so the email to a visitor who left (not seen for 2 minutes)
  goes out either way. A model's reply is stored as `author_kind = 'agent'` and shown as **AI**.
  `/api/support/draft` returns a draft into the composer and NEVER sends — the visitor's words are
  untrusted input to the model, so a person reads it first.
- Team emails: new conversation, and a customer writing back to a thread that was pending/closed —
  not every line of a live chat. All email is best-effort; no `RESEND_API_KEY`, no email.
- The inbox POLLS (5s, visible tab only), same reason as team chat: Realtime needs anon RLS policies.
- **Our own site runs it** (`components/landing/SiteChat.tsx`, mounted by `MarketingFooter` and
  `/contact` ONLY — careers pages, public forms and apply belong to customers). The widget id is
  `NEXT_PUBLIC_SUPPORT_WIDGET_ID`, else the hosted id **only on the runbutter.app hostname**, so a fork
  deployed elsewhere never shows our chat. `lazyOnload` (TBT budget). The script survives client
  navigation, so unmounting calls `RunButterChat.hide()` — otherwise the bubble followed visitors into
  the app.

## Money has a currency (0142) + the 2026-12 review pass
Asked to "review code, fix bugs". What was actually wrong, all of it silent:
- **Every amount was printed with `$` and mixed currencies were added 1:1.** €100 + 100 zł read "$200".
  `lib/money.ts` (zero imports) is the ONE formatter: `money(n, currency?)`, blank = the workspace's
  base (`setBaseCurrency`, called by `getWorkspace`). **Never write `$` + `toLocaleString` again**, and
  never `reduce` amounts across rows: use `sumByCurrency(rows)` on the client, `fx_convert` in SQL.
  - SQL totals (finance analytics, ledger, forecast basis) convert at each row's OWN date and return
    `unconverted` = the COUNT left out for want of a rate; the screen says so (`UnconvertedNote`).
  - `workspace_currency(ws, given)` is the default for every writer: blank → base, junk → refused. A
    transaction inherits its bank account's currency.
  - `set_workspace_currency(…, p_relabel)` asks which mistake is being fixed: "they were PLN all along"
    (relabel, amounts untouched) or "they really are USD" (convert in totals). `CurrencyPicker`, on
    Finance → Overview and Settings → Branding.
  - Rates load by themselves: `keepFxFresh` in the built-in scheduler (three years once, then daily
    every six hours). `/api/fx/refresh` (`?days=90|all`) is for hosts without a long-lived process.
- **Billing**: the plan comes from the PRICE (`metadata.plan` only when the price is unknown to us); `customer.subscription.updated/
  deleted` are handled, so cancelling ends the plan; only owners/admins reach checkout; an existing
  subscriber is sent to the Stripe portal instead of a second subscription.
- **Security (0141)**: applicant links carry a token; `lib/security/html.ts` escapes every value put in
  an email; `postOutbound` (`lib/security/outbound.ts`) re-checks every redirect hop. Use these, do
  not hand-roll them.
- **Cards**: only a DEADLINE can be overdue (`dueField`) — an expense's date is not one — and the
  tick never means cancelled/lost (`TICK_WORDS`). It opens on Done when nothing is open.
- `NavIcon` (exported by `components/dashboard/PageHeader.tsx`) goes inside a hand-rolled header's `<h1>`.
- `FinanceChart` draws at its container's real width. A fixed `viewBox` scales the TEXT too: labels
  were 4px on a phone.

## Whiteboards (0140) + Cards view (2026-12)
Asked for "the whiteboards and other features" from the Accordee demo — the LOOK and the ideas, none
of their code.
- **Whiteboards = Maps, grown up** (`/maps`, nav label "Whiteboards", Workspace beside Docs). Same
  `mind_maps` table and React Flow canvas as 0067; new node types `sticky` (seven paper colours,
  `--sticky-*` tokens + `--sticky-ink` — paper, like the A4 sheet, the other deliberate exception to
  semantic tokens), `frame` (zIndex −1) and `text`, all resizable. Bottom toolbar; double-click drops
  a sticky. Text is edited inline and reported upward through `mindmap:rename`.
- **Templates are data** (`lib/whiteboards/templates.ts`, ZERO imports): ten boards (QBR, account plan,
  renewal, mutual action plan, pipeline review, stakeholder map, expansion map, onboarding check-in,
  ICP, churn risk) built by one `columns()` layout so they look like one product and a frame always
  fits its stickies. Content is prompts to replace, never invented facts. `personalise()` swaps the
  "Customer ·" placeholder for the linked company.
- **0140**: `organization_id` on `mind_maps` (checked against the BOARD'S workspace — a FK proves the
  company exists, not that it is ours), `set_mind_map_company` (NULL clears — its own setter, the 0130
  lesson), `create_whiteboard` (new name, NOT a parameter on `create_mind_map` — no overload), and
  `mind_map_preview` computing the gallery thumbnail IN SQL (≤80 nodes → type/box/colour/40 chars).
  A stored thumbnail would drift; `BoardThumb` draws the preview as SVG, no canvas library.
  `createWhiteboard` falls back to the 0067 calls on a database without 0140.
- **Cards view** (`?view=cards`, every object, `RecordCardGrid` + pure logic in `lib/crm/views.ts`):
  grouped Overdue / Today / Next 7 days / Later / No date on the first date column, with Open · Due
  now · Upcoming · Done tabs. "Done" = a status column matching `DONE_WORDS` (closed list; unknown
  stays open). The checkbox writes the object's own done OPTION as a one-key update (0088) and is not
  drawn when the status offers none. Dates compare as local `YYYY-MM-DD` strings.
- **Calculate row** on `RecordTable`: per column, Sum/Average/Min/Max or Filled/Empty, over the rows
  ON SCREEN, remembered per object in localStorage.
- **Ask AI is gone (2026-12)**: it was a second door to the same conversation. `/ask` redirects to
  `/home?copilot=1`; its suggestions and recent chats are the Copilot's empty state. Any screen can
  still hand the dock a question: `window` event `copilot:open` `{ text?, thread?, fresh? }` — ONE
  conversation path. **⌘J / Ctrl+J** toggles the dock anywhere.

## The Copilot cleanup (2026-12) — "why do we have Ask AI and Insights?"
- **Charts live in the conversation.** `chart_records` returned buckets that NOTHING drew; `ChartCard` in
  `CopilotPanel` draws them, and "Edit or share" opens `/insights` (now "Chart builder", off the menu, no
  AI key needed) with the whole spec in the URL (`specToQuery`/`specFromQuery`; always re-validate with
  `normalizeSpec`). `/api/insights/ask` is deleted. `schemaFor()` is the ONE list of chartable columns.
  - A filter it cannot run is an ERROR to the model, never dropped: dropping it answers another question.
  - Dates group by month, always left to right, with empty months as 0 (counts and sums only).
  - Money covers ONE currency (the most common) and says how many records it left out. Published
    snapshots store the currency CODE; the public page has no workspace to fall back on.
- **Custom objects never worked for agents**: `callTool` checked `object` against the built-in list and
  refused Leads/Vehicles that `list_objects` had just offered. `assertObject` accepts the workspace's own.
  It cannot simply be removed: `list_records` answers `[]` for a type that does not exist.
- **New tools**: `list/get/create/edit_whiteboard` (the model speaks in SECTIONS; geometry is
  `lib/whiteboards/edit.ts`), `get_finance_kpis`, `get_cash_forecast` (what-if arguments, saves nothing),
  `request_time_off` (`alwaysPropose`, own leave only, never `force`; the route and the tool share
  `lib/time/leave-request.ts`). Sending, publishing, booking and deleting stay human clicks.
- **The page updates while the Copilot works**: `tell()` notifies per finished step, not once at the end.
  `notifyChanged` clears the read cache first — the 20-second memo in `lib/rpc.ts` made every "refresh"
  re-render old rows. Polled reads (`LIVE_READS`) are never memoised. A new write tool goes in `TOUCHES`
  (`lib/crm/live.ts`). An open board listens for `whiteboard:<id>` — its own id only, because the
  reload drops a waiting autosave.
- **A failed turn showed nothing**: reloading the thread cleared the error, "No AI key yet" included.
  Never go through `openThread()` after a run. Approvals now say which change was refused and why.
- The runner tells the model today's date (the browser's day for the Copilot); "overdue" was a guess.
- **Driving it end to end without a provider**: a scratch copy with the Privy stub, `next dev`, a ~60-line
  HTTP server that answers `/rest/v1/rpc/<fn>` from local Postgres AND `/v1/chat/completions` from a
  script, and an `ai_providers` row (`custom`, base URL on that server, `AI_ALLOWED_HOSTS`). Everything
  between is real code. Still never run against a real model.

## Booking pages (0135) — `docs/booking.md`
Calendar → Booking pages: a Calendly alternative. `/book/<slug>` (public, framable, `?embed=1`) →
pick a time → the person in People (source `booking`), a row in `meetings` (so the calendar shows it
with no second feed), a Google event + Meet link when the HOST connected Google, optionally a deal.
- **ONE slot engine, `lib/booking/slots.ts` (zero imports)**: the list a visitor sees AND the check
  before a POST is written. The SQL checks overlap/notice/horizon under a per-host advisory lock (two
  people, one slot → exactly one SLOT_TAKEN) but NOT working hours — a crafted POST for 03:00 Sunday
  is refused by the route's `slotIsFree`, never by SQL. Slots are wall-clock times in the HOST'S zone
  converted per day with Intl (no library); the spring-forward hour is skipped, the autumn one
  resolves to its first occurrence, and days are walked with UTC CALENDAR arithmetic — stepping 24 h
  of real time skipped a whole day across a DST night. 35 fixture checks.
- **Google Calendar is NOT read** (`lib/google-calendar.ts`'s promise, and the privacy policy), so
  availability = weekly hours − the host's other bookings. `booking_busy` is its own function so time
  off can be added there and every page obeys.
- The visitor's reschedule/cancel key is `HMAC(server key, booking id)`, label `runbutter-booking-
  visitor` (≠ support's), sha256 stored — same design as 0131. `booking_by_token` strips host id,
  host email, Google event, person and deal before anything reaches the visitor.
- **`booking_set_google` and `booking_due_reminders` set `app.automation_depth`** — bookkeeping, not an
  event; without it the Meet-link write would fire "a booking changed" automations on every booking.
- When Google sent an invite, the visitor's emails carry NO `.ics` (two invitations = two calendar
  entries); without Google, the confirmation attaches PUBLISH and a cancel attaches CANCEL, same UID.
- Reminders: built-in scheduler every 5 min, `POST /api/booking/reminders` (x-cron-secret) elsewhere;
  claimed before sending, only for bookings made ≥20 h ahead.
- Automations: trigger object `bookings` (Cal.com rows fire it too); `automation_sample_row` redefined
  IN FULL from 0132. Copilot: `list_bookings` READ only — booking/cancelling emails a real person.
- `/book/*` joins `/support/*` as the only framable paths (`next.config.js`). Reserved slugs include
  every static segment under `/book/` and `/api/booking/` (`manage`, `cancel`, `reminders`…).
- Verified: SQL suite on Postgres, 51 checks driving the REAL route handlers against it (Google and
  Resend stubbed), and the pages in Chromium (New York + Warsaw, light + dark, 390 px). NOT against
  live Google/Resend — book one real meeting after deploy.

## Time & leave (0136) — `docs/time.md`
HR → Time & leave: Timesheet (`/time`), Time off (`/time/off`), Reports (`/time/reports`).
- **Timesheets**: an entry = person, day, minutes, project/issue/client, billable + rate. A running
  timer is `timer_started_at`; **one per person is a UNIQUE INDEX** (`uq_time_entries_running`), so
  `start_timer` stops the old one first. Minutes are ROUNDED (not ceil'd: 25 min + a few ms read 26).
  Continuing yesterday's entry starts a COPY for today, so a closed day's total never changes.
- **Billable → invoice in ONE transaction** (`invoice_time_entries`): rows locked `for update`, the
  invoice written through `create_record` + `save_invoice_items` (plan limit and totals rule apply),
  entries stamped `invoice_id`. An invoiced entry is locked; deleting the invoice un-bills it (`on
  delete set null`). The number continues the highest `…\d+` income invoice (the composer's rule).
- **Time off**: `leave_types` (allowance NULL = counted, not capped), per-person/year overrides,
  `public_holidays` per workspace, `leave_requests.days` = WORKING days computed in SQL
  (`leave_working_days`: work week − holidays, half days at the ends). Changing holidays or the work
  week RECOUNTS live requests. A request across New Year draws on both years (`leave_days_in_year`).
  Over the allowance: refused for a member, allowed for an admin with `force`. Admin-added and
  no-approval types (sick leave) are approved at once; `decided_by` names only a human approver.
- **Sick leave is health data**: everybody sees WHO is off (team list, calendar); only the person and
  owners/admins see the TYPE and NOTE — enforced in `get_time_off` and `get_calendar`, and the
  automation payload never carries the note.
- Public holidays are COMPUTED for 19 countries in `lib/time/holidays.ts` (zero imports, Easter +
  nth-weekday rules, UK/US/IE substitute days) — no holiday API. The admin reviews and saves a year.
  46 fixture checks. National days only; DE/ES/CH/US regional ones are added by hand.
- Request/decide/cancel go through `/api/time-off` (emails approvers / the person); everything else
  through `/api/rpc`. `booking_busy` (0135) now includes the host's approved leave and the
  workspace's holidays; `get_calendar` redefined IN FULL with `leave` + `holiday` kinds.
- `SectionTabs` lit EVERY tab whose href prefixed the path (`/calendar` on `/calendar/booking`, `/inbox`
  on `/inbox/widget`); it now picks the LONGEST match.
- Copilot: `list_time_entries`, `log_time` (write), `list_time_off`. `request_time_off` is always a proposal.
- Verified: SQL suite (allowances, overlaps, recount, privacy, timers, invoicing once, automations,
  0 anon-callable), the route against Postgres (10 checks), the pages in Chromium (desktop + 390 px).

## Scan receipts (0137) — `docs/receipts.md`
Finance → Expenses → Scan receipts (`/finance/receipts`): photo/PDF → upload (Files, 0065) →
`/api/files/extract` → `/api/receipts/read` → a form a person checks → `save_receipt_expense`.
- **Free first**: a text layer is parsed by `lib/finance/receipt-parse.ts` (regex, existed since the
  agent tool and was used by no screen); a photo uses the server's OCR if configured, else the
  WORKSPACE'S AI key through `callAIVision` (`lib/ai/providers.ts` — Claude/Gemini also read PDFs,
  OpenAI-format takes images only). Usage feature `receipts`. The model's text is stored on the file
  (`set_file_content`, status `vision`) so Files search finds the receipt.
- What a model returns is re-validated in `lib/finance/receipt-read.ts` (zero imports): ISO date in
  2000…now+31d, positive amounts, currency checked WHOLE (never truncated — "EURO" is not "EUR"),
  tax < total. The system prompt tells the model the image is data, not instructions.
- `save_receipt_expense` creates the expense through `create_record` (plan limit) and links the file
  in ONE transaction; a file already filed against a live expense is `ALREADY_FILED`. Category comes
  from the workspace's own history (`suggestCategory`); likely duplicates are flagged client-side.
- `?ref=<id>` on `/objects/<object>` now OPENS that record. The calendar handed out these links for
  months and they only ever opened the list. `RecordFiles` shows a record's attached files (the
  receipt on an expense) in the detail card; it draws nothing when there are none.
- Playwright's `setInputFiles` and real clicks stall inside the app shell in this sandbox; drive file
  drops with a synthetic `DragEvent` + `DataTransfer`, and clicks with `dispatchEvent('click')`.

## Invoices and offers on A4 (2026-10)
`/documents/<id>` renders `components/crm/InvoiceSheet.tsx`; Send and the PDF button use
`lib/pdf/document-pdf.ts` (pdfkit). **Both take every number from `lib/crm/document-math.ts`**
(zero runtime imports) — two renderers of one invoice must never disagree about VAT.
- **The sheet is paper, not UI**: its own fixed palette in pt/mm, white in dark mode too; the only
  colour is the seller's accent. It is the one deliberate exception to "semantic tokens only".
- **A4 for real**: `@page { size: A4; margin: 14mm 15mm 16mm }` and on screen a 210 × 297 mm sheet
  whose padding equals those margins, so screen and paper hold the same text block. Print drops the
  padding and lets @page take over (otherwise page 2 starts at the top edge). Table header repeats,
  rows and the totals/payment/acceptance blocks never split, "Page n of N" in the @page margin box.
- **EU layout**: net / VAT % / VAT amount / gross per line and a VAT summary per rate whenever a line
  has VAT or the seller has a VAT id; otherwise the plain US layout. Cells carry bare numbers, the
  currency is said once (header row, strip, totals) — "PLN 24,000.00" in every cell squeezed the
  description into four lines.
- The STATUS is not printed (sent/overdue is our bookkeeping); only Draft and Paid marks are.
- Dates go through `docDate` ("15 Oct 2026", read from the string): the old `new Date(d)` showed due
  dates a day early west of Greenwich, and the server PDF must format the same as the browser.
- A document with no lines prints its header amount as one line, never the "add line items" hint.
- `fetchImage` (server PDF) now goes through `isSafeOutboundUrl` and refuses redirects: a logo URL is
  the workspace's setting, but it is OUR server that fetches it.
- Verified: Chromium `page.pdf` at A4 — 4-line invoice, offer and US invoice exactly one page, a
  34-line invoice two pages with the header repeated; the pdfkit output rendered with `pdftoppm`
  next to the browser's; the view at 390 px (toolbar collapses to icons with sr-only labels).

## Customer surveys (0138) — `docs/surveys.md`
Support → Surveys: NPS (0–10) and CSAT (1–5) asked of PEOPLE, answered in one tap from the email.
- Each emailed number is a link `/survey/<id>?i=<invite>&t=<token>&score=N`; the page records the score
  on arrival (a JS POST — a mail scanner's plain GET records nothing) and asks for the reason, which
  UPDATES the same answer (`uq_survey_responses_invite`). Token = HMAC(server key, invite id), label
  `runbutter-survey-invite`, sha256 stored — the booking/support design. The page scrubs `i`/`t`
  from the address bar after reading them.
- `create_survey_invites` decides who may be asked and COUNTS why not: no email, `survey_opt_outs`
  (the link in every email + `List-Unsubscribe`), newsletter bounced/complained/unsubscribed, asked in
  30 days (only that one is overridable by `force`). The route mints ids + token hashes, SQL inserts,
  then `resend.batch.send` in 100s and `mark_survey_sent` for the ones that went.
- Every answer writes ONE `record_notes` row on the person and one on their company (agent_name
  `Survey`, source `survey: <name>`), rewritten in place when the score/reason changes. A share-link
  answer with a known email is matched to that person.
- The kind is locked once a survey has answers (a 9 on 0–10 is not a 9 on 1–5). Automation trigger
  `survey_responses` carries `bucket` (promoter/passive/detractor). Copilot `survey_results` (read).
- **plpgsql: a bare CASE inside an IF condition ends the condition at the CASE's first THEN** — wrap
  it in parentheses. It failed as "syntax error at end of input", pointing nowhere useful.
- `/survey/*` is framable (with `/book/*`, `/support/*`); `'/survey/'` keeps its trailing slash in
  `PUBLIC_PREFIXES` so the signed-in `/surveys` still mounts Privy.

## Find leads (2026-10) — `docs/lead-finder.md`
Sales → Find leads (`/leads`): businesses of one kind in one place → read their own websites for a
public email → save as **Leads**. Sources: **Free (Overture Maps open data, OSM as backup — the
default)**, Google · live (Places API, the workspace's key, 0134), the operator's Google scraper.
- **The history below is why the free source is Overture now.** It began as OpenStreetMap only, because scraping Maps breaks Google's terms and gets the server blocked;
  the Places API forbids STORING results beyond a place id, so a saved lead list is a breach either
  way. OSM is ODbL — storable with attribution (shown on the screen). Nominatim (place → area) and
  Overpass (businesses) are public and keyless; `OSM_NOMINATIM_URL` / `OSM_OVERPASS_URL` override.
  Nominatim is spaced to 1 req/s per process and cached; never call it per keystroke (its policy).
  **ONE Overpass server failed in production** ("did not answer in time"): overpass-api.de throttles
  per client IP and Render sends everyone's traffic from shared IPs. `runOverpass` now tries three
  public servers in turn (the one that answered goes first next time), declares
  `[timeout:18][maxsize:64MB]` because Overpass ADMITS a query by what it declares, treats a "too
  busy" remark as the server's problem (next server) and "timed out" as the query's (fail once),
  and logs the reason per server. Geocoding falls back Nominatim → Photon. A city wider than 1.2° is
  searched 15 km round its centre WITH a note; only countries/regions are refused.
  **All three Overpass servers then refused production too** ("map servers are busy") while
  Nominatim, in the same request, answered. So when Overpass is unavailable the search falls back
  to **Nominatim POI search** (`nominatimPlaces`): the category's type word inside a bounded
  viewbox, `extratags=1` for phone/website/hours, ≤40 a page × 2 pages per word, results kept only
  when their class/type is one of the category's tag pairs (a street called "Dentist" is not a
  lead), and a note saying it was the smaller backup. If both fail, the error carries the REASON
  per server (`HTTP 429`, `no answer in 15 s`, `ECONNRESET`…) so a screenshot is a diagnosis.
- **This sandbox's egress policy blocks both hosts** (and arbitrary websites), so the code is
  verified against fixtures (`toFoundPlace`, `buildQuery`, `extractContacts`, robots, redirects) and
  a mocked browser run — not against the live services. Check the first real search after deploy.
- **Leads is a CUSTOM OBJECT** (`lib/leads/fields.ts`), created by "Set up Leads" (owner/admin —
  `save_custom_object` enforces it) through the same calls as the manual builder. Companies have no
  phone/email/website columns; a custom object gets table, board-by-status, mail merge, CSV,
  automations (0132) and agent tools for free. Saving is plain `create_record` from the browser, so
  plan limits apply; values a field type rejects are dropped and retried rather than losing the lead.
  Dedupe = the `source` link (OSM url), else name+city. Each saved lead gets a `record_notes` entry
  saying where it was found and which PAGE its email came from — the GDPR "where did you get my
  details" answer.
- Categories are fixed tag pairs (`lib/leads/categories.ts`, zero imports); the only typed input in
  the Overpass query is the name filter, reduced to letters/digits/spaces. A city boundary is
  searched as an AREA; an empty area result is retried over the bbox before it is believed; a span
  over 1.2° without a radius is refused ("too big"); an Overpass `remark` timeout is an ERROR, not a
  short list.
- **The website reader (`lib/leads/enrich.ts`) treats every URL as hostile** — anyone can edit OSM:
  `isSafeOutboundUrl` + a DNS check against private ranges on EVERY hop, redirects followed by hand,
  robots.txt obeyed (our group, else `*`; 5xx = disallow), ≤3 pages, 1.5 MB cap, only extracted
  emails/phones/socials leave the module. Routes require a VERIFIED Privy token (not an open proxy)
  and are rate-limited per account (searches 30/10 min, sites 200/h).
- **`find_businesses` is the Copilot's tool; there is deliberately NO website-reading tool.** A URL a
  model chooses is an exfiltration channel (same reason as `call_connection`), so reading websites
  stays a button a person presses.
- `useNav` now reloads custom objects on `NAV_PREFS_EVENT`, which setup dispatches so "Leads" appears
  in the rail (right after "Find leads" — custom objects append to their group) without a reload.
- The "Before you contact them" panel is deliberate: cold email/calls to businesses need PRIOR
  CONSENT in Poland (and elsewhere in the EU); US/UK-limited-company B2B email is opt-out. Do not
  turn this into a bulk cold-email sender without per-country consent handling.
- **Google Maps only through the OPERATOR'S OWN scraper** (`lib/leads/gmaps.ts`,
  `/api/leads/gmaps`). Reviewed four repos for this (2026-10): `gosom/google-maps-scraper` (MIT, Go +
  headless browser, REST API) is the integration target; ProspectOS (MIT) is a Windows wrapper around
  that same binary; LeadGenerationTools/google-maps-extractor (Apache-2.0) is a freemium Chrome
  extension; SuiteCRM is AGPL — ideas only. RunButter never scrapes Google itself: off unless
  `GMAPS_SCRAPER_URL` is set, the screen says scraping is against Google's terms next to the choice,
  and the operator who runs the container takes that on. Do not move scraping into this process.
  - A job takes minutes, so the browser starts one (POST) and polls (GET `?job=`, every 8 s); the
    pending job lives in localStorage so leaving the page does not lose it, and three missed polls in
    a row (not one) end it. **Jobs are owned by NAME**: `rb-<HMAC(server key, privy id)>-<ts>`, and
    a job whose name lacks the caller's prefix is answered exactly like a missing one — the scraper
    has no auth and no notion of users, so this is the only thing tying a job to a person.
  - `email: false` on the job: our `findContacts` does that, robots.txt and private-address checks
    included; the scraper's own email crawler does neither.
  - `parseGmapsCsv` reads the documented 36 columns BY NAME, skips "permanently closed", dedupes by
    place_id/cid, refuses non-Google `link`s and non-http websites (`cleanWebsite`), sorts by reviews.
- **THE FREE SOURCE IS OVERTURE MAPS** (`lib/leads/overture.ts`, `lib/leads/free.ts`), asked for as
  "no costs, and it must work". ~70M places, monthly, CDLA-Permissive-2.0 (storable with attribution),
  mostly Meta + Microsoft listings, so phone/website/email/Facebook are the NORM, not the exception
  (Kraków dentists 280: phone 274, web 247, email 218). It is GeoParquet on a public S3 bucket, not a
  service — nothing rations it by IP, which is what killed Overpass for us. Order: Overture → OSM backup
  (outage, or a listed category with nothing there) with a note; free text works on Overture only.
  - **Read with `hyparquet` (MIT, pure JS) + `fzstd` (MIT) for ZSTD.** Not `hyparquet-compressors` — it
    loads hysnappy's WebAssembly and Overture only uses ZSTD. Not DuckDB — reading S3 needs its httpfs
    extension downloaded at RUN time from extensions.duckdb.org (unreachable here, untestable) plus
    70 MB of native binaries.
  - **Memory is the constraint, measured, not guessed.** A parsed footer is ~17 MB; one row group read
    as whole rows is ~200 MB (names carry every translation); the first prototype peaked at 3.5 GB RSS.
    So: the index keeps only each row group's bbox stats (~4,900 rows, cached in memory 24 h AND in
    `os.tmpdir()` per release); footers are parsed two at a time; rows are read ONE COLUMN AT A TIME
    (`column()`), bbox first, so a row group whose box met the area but none of whose places do costs
    one column; the detail columns are read only for the rows shown. Verified under
    `--max-old-space-size=256`: ~50 MB live heap, Kraków 3–7 s, New York 10 s, first search +7 s.
  - `hyparquet` takes TOP-LEVEL column names only (no `names.primary`), and skips pages before
    `rowStart` only for FLAT columns — nested ones decode the whole chunk. That is why the detail read
    is per column and per row group, not per row.
  - **More matches than the limit (400): the row groups with the MOST matches are read first.** Fewer
    groups is less memory and time; the note says "Showing 400 of 6,405 — choose a distance".
  - `OVERTURE_SEGMENTS` (categories.ts) maps every `LEAD_CATEGORIES` key to taxonomy segments read off
    the real 2026-09 data; a place matches when ANY segment of its hierarchy (or an alternate category)
    is listed, so `dental_clinic` takes orthodontics too. Free text: the LAST word is the head noun and
    must start a word of a category; other words add score and only the best tier is kept ("solar
    installer" returned installment-loan offices until that). Word-START, so "dent" ≠ student_union.
  - A result's link is a Google Maps SEARCH url (`maps/search/?api=1&query=name, address`) — a public,
    keyless link to check reviews before calling. It is also the dedupe key when saved.
  - >80 row groups (a country) is `OvertureAreaTooBig` → said to the person, never fallen back from.
  - **IT RUNS IN THE BROWSER** (`lib/leads/overture-browser.ts`, dynamic-imported by the page). The
    server path failed in production with "could not be reached" and NO reason (undiagnosable — the
    connector was signed out and there are no logs here). The bucket allows CORS GET/HEAD/Range from
    any origin (checked), so the browser reads it directly: no server network, memory or region in
    the way; each person on their own connection. Verified in a real Chromium against live S3:
    Kraków dentists 278 rows in 6.9 s / 9.6 MB, server search called ZERO times.
    `/api/leads/search` is the FALLBACK (page catches any non-`LeadInputError` and retries there,
    showing both reasons). `LeadInputError` (too big, a region, say what) is the answer, never retried.
  - **`overture.ts` is isomorphic**: no `node:` imports. The index LOADER is injected —
    `overture-server.ts` (disk cache in tmpdir → S3 build → shipped copy) is imported by the search
    route, the index route and `tools.ts`; `overture-browser.ts` (localStorage 24 h →
    `/api/leads/overture-index` → `public/overture/places-index.json` → S3 build as last resort,
    30 MB) by the page. Wire format = `PackedIndex` (~277 KB, 91 KB gzipped), boxes rounded OUTWARD
    so rounding can only include a row group. `npm run overture:index` regenerates the shipped copy;
    its format must match `packIndex`/`unpackIndex`.
  - **`dataFetch` guards**: a ranged request answered 200 means hyparquet would buffer the whole
    700 MB file — refused; per-request timeout; `cache: 'no-store'` on the server (Next's fetch
    cache); a 403/404 drops the held index (release retired). Errors now carry the REASON
    (`reasonOf`) all the way to the screen.
  - Browser fetches must NOT set User-Agent (`osm.ts` `ID` is server-only) — some browsers preflight
    it and the public map services may not answer a preflight. CSP connect-src lists the hosts (the
    CSP is report-only today).
- **Google · live = the official Places API (New) on the WORKSPACE'S key** (`lib/leads/places.ts`,
  `/api/leads/places`, `/api/leads/sources`, migration **0134**). Asked "really get leads, real and
  live": OSM is free but patchy and its public servers refused Render; the scraper needs a container
  someone runs. An API call with a key is not a bot, so nothing blocks it, and it returns phone,
  website, hours, rating and review count worldwide. Same cost rule as AI: BYO key, billed by Google
  to whoever connected it; `GOOGLE_PLACES_API_KEY` is only the server-wide fallback.
  - **0134 `data_source_keys`**: sealed (`sealSecret`) per (workspace, source); save/delete are
    owner/admin (`data_source_admin`); members see a hint (`get_data_source_keys`);
    `get_data_source_secret` is service_role only AND checks membership in SQL. A key is CHECKED with
    one ids-only call (cheapest SKU) before it is saved, so "Places API (New) is not enabled" shows at
    connect time, not on the first search. `placesErrorMessage` turns Google's errors into actions.
  - **60 is Google's cap per query**, so `searchPlaces` is a quadtree over `locationRestriction`
    rectangles: a tile that comes back FULL is quartered, down to ~300 m, within a CALL budget
    (Top 60 = 3, Whole area = 30, Every street = 90). Every page is a billed call and the response
    says how many were used. A budget cut or a full minimum tile = `truncated`, never silence.
  - The field mask asks for phone/website/hours/rating together on purpose: any one of them puts the
    call in the Text Search Enterprise SKU, so asking for all costs nothing more.
  - Free-text business types ("solar panel installer") work for both Google sources; the open map
    still takes only `LEAD_CATEGORIES` (tags must be fixed strings).
  - **The Copilot's `find_businesses` uses Google when a key is connected** (one Top-60 search, ≤3
    calls, whatever the model asks); `source: open_map` forces OSM. Going wider is a person's button.
  - Google's terms restrict STORING Places content beyond the place id; the screen says so next to
    the choice and saving stays the person's decision.
  - `docker-compose.yml` has the scraper as an opt-in `gmaps` profile, not published to the host
    (its API has no auth).
- **Check websites** (was "Find emails") returns a `SiteCheck` per site: down / invalid SSL / HTTP
  error / no HTTPS / not mobile-friendly (no viewport meta) / slow (>4 s) + the builder (Wix,
  WordPress…, regexes over the HTML). A robots.txt 5xx is reported as "Website broken", not as "asks
  not to be read" — it was the server failing, not a request. *Needs a website* = no site, or any
  issue. Leads gained `rating`, `reviews` (number) and `website_check` (text); an existing Leads
  object gets them from an "Add them" banner (`setUpLeads` only adds what is missing). An unchecked
  site saves `website_check` BLANK, never "Looks fine".
- **CSV import maps scraper exports** (`matchColumns`/`cleanImportValue` in `lib/crm/csv.ts`): exact
  names first, synonyms only for fields still unmatched and columns still unclaimed — so People's
  `title` stays Title. A select takes only its own options and blanks anything else, because a
  rejected option made `import_records` skip the WHOLE row (gosom's `status: Open` would have
  skipped every row); a list of emails keeps the first valid one; `4,6`/`1.234,5` are parsed.

## Company from a tax number (0133) — `docs/company-lookup.md`
NIP / EU VAT in → the form fills itself, with a SOURCE per field (`lib/company/lookup.ts`, shared by
`/api/company-lookup`, the form and the Copilot's `lookup_company`). Before this it filled name,
address and country only — and companies had no phone/email/website column to fill.
- **Each register for what it is the authority on:** MF white list (name, address, REGON, KRS no.,
  VAT status, bank account — the account a payer may safely use above 15k PLN) → KRS API (email,
  website, legal form, main PKD, the BOARD) → CEIDG for sole traders (phone/email/www, optional
  `CEIDG_API_TOKEN`, parsed with `deepFind` because its shape moves) → the company's own website via
  `lib/leads/enrich.ts` (phone, contact email; robots.txt obeyed). VIES for other EU numbers
  (`GR` is `EL` in VIES — the old code sent GR and failed every Greek number).
- **Registers REPLACE typed values for official fields; contact details only fill BLANKS.** A
  website guessed from a non-freemail email domain is kept only if it answers. Nothing is invented.
- NIP checksum before any call; country inferred from a prefix or a valid NIP; MF missing → VIES +
  CEIDG with a note that says WHICH (not on the list vs register unreachable/limit). 24 h cache.
- **0133** adds `phone, email, website, regon, krs, bank_account` to `organizations`, redefines the
  CRUD monolith IN FULL from 0124 (0088 partial-update rule kept), moves same-named 0097 extras into
  the columns, reserves the keys, and `company_website()` refuses non-http(s) (it is rendered as a
  link). **`domain` now follows `website` in SQL for every writer** (`company_domain()`); an
  explicit domain wins. The form has no Domain box any more.
- The form notices a database without 0133 (`companyColumnsMissing` → the read-back lacks
  `website`) and SAYS which fields were not kept, instead of dropping them silently.
- The board can be added as People (`primary_company_id`, title = role, source `KRS`) — ticked by
  default on create only.
- `/api/company-lookup` was **unauthenticated**; it now needs a verified Privy token (it reads
  websites now) and is rate-limited per account. CSV import listed the lookup BUTTON as a mappable
  column — `ImportModal` now drops `lookup`/`image` inputs.
- Verified: 29 fixture checks on the engine, the SQL on a real Postgres (create/partial/clear/
  tenancy/extras move/idempotent), and the form driven in a browser. NOT against the live registers
  — this sandbox cannot reach them; try one real NIP after deploy.
- **"German doesn't work" (2026-10): VIES confirms a DE number and never says whose it is** — there
  is no free register from `DE…` to a name. `lookupCompany({ taxId, website, name })` now starts
  from any of the three: the website's LEGAL NOTICE (`lib/company/impressum.ts` — Impressum is
  mandatory in DE/AT: name, address, HRB + court, VAT ID, phone, email, Geschäftsführer) and GLEIF
  by name (`lib/company/gleif.ts`, CC0, worldwide, EXACT matches only — the wrong company's
  address is worse than none). A VAT ID found on the site goes back through the registers, which
  then win; a VAT ID on the site that differs from the one typed is WARNED. `readSite()` in
  `lib/leads/enrich.ts` is the one site reader (robots, private-address checks per hop).
  `krs` holds the court register number generally (KRS or "HRB 123456 (Amtsgericht München)").
  The Copilot's `lookup_company` takes tax_id/name but NOT a website (model-chosen URL = exfil).
- **"German VAT numbers don't fill up" (2026-10, rounds two and three) → worldwide, all keyless.**
  Every source below was called LIVE from a temporary GitHub Actions probe (this sandbox reaches
  none of them) and the parsers follow the shapes that came back.
  - **Registers by number** (`lib/company/registers.ts`): FR recherche-entreprises (SIREN from the
    VAT key; 429s bursts → one polite retry), CZ ARES, NO Brønnøysund (website/phone/email/MVA),
    FI PRH, RO ANAF (phone, VAT payer, inactive), EE e-Business Register, CH UID register (SOAP —
    envelope verified), US SEC EDGAR (an EIN via full-text search → the filer's submissions must
    carry the SAME EIN) + ProPublica for nonprofits, BR BrasilAPI. UK: HMRC v2 and Companies House
    need keys, so GB goes to the web step. Name search: FR, CZ, NO, FI, EE, US, then GLEIF.
  - **Identifiers live in `lib/company/ids.ts`** (import-free, browser-safe): CHE…, NO…MVA, GB…,
    EIN, CNPJ, SIREN/SIRET, IČO. `printedTaxId` = how a website prints it.
  - **DE/ES/GB: Peppol directory + Wikidata, then the WEB STEP.** Firecrawl's keyless search (CORS
    open — checked) runs IN THE BROWSER (`fillCompany` in `lib/company/client.ts`), so each person
    uses their own allowance; the company sites among the hits (`ownSites` drops ~90 directory
    hosts) go back as `candidates`, and `verifiedSite` accepts one ONLY when its legal notice
    prints the exact number (≤3 VAT IDs on the page). Directory titles give `nameHints` for a
    second search ("Name" Impressum, or the country's word — `legalQuery`). LIVE SAMPLE (12 random
    DE numbers from the Peppol directory, 2026-10-14): named 12, address 6, own site verified 5 —
    the misses were sites printing ANOTHER entity's number (holding vs operating company, a
    re-registered firm), which is exactly what the check is for. Unconfirmed hits
    are LISTED for the person, never filled. The Copilot runs the same step server-side
    (`webSearch: true`, optional `FIRECRAWL_API_KEY`). Marginalia was rejected (CC-BY-NC results),
    Mojeek/searx block bots, DDG/Google scraping is off the table.
  - VIES answers an invalid number with `userError: "INVALID"` — it was reported as "VIES is having
    trouble" until this pass. A company its national register knows but VIES does not is filled
    with a "not registered for intra-EU VAT" warning, not refused.
  - Impressum people parser now strips stacked titles ("Prof. Dr.-Ing."); `findVatIds` reads
    CHE/NO/GB and the unprefixed ES "CIF:", IT "P.IVA", UK "VAT No." forms; `tidyName` cuts
    "Diese Website wird betrieben von der X GmbH." to "X GmbH". `readSite` takes `prefer` so the
    Impressum is read before "Kontakt", and a 404 on a guessed path no longer spends the page
    budget (it did, silently, for every site whose legal page is not at /impressum).
  - **How this was verified, and how to again:** the sandbox reaches none of these hosts, so a
    TEMPORARY workflow on the working branch ran the real modules (`npm ci` + jiti) on a GitHub
    runner and the logs were read through the GitHub MCP tools. Squash such commits before
    pushing to main — main is mirrored to the public repo.

## Deal close dates (0130)
- `pipeline_records.close_date` + **its own setter `set_deal_close_date`** (NULL clears) rather than a
  parameter on `update_pipeline_record`, which would be an overload AND treats NULL as "not
  mentioned", so a date could never be cleared. `createDeal` sets it after creating, so a DB without
  0130 still creates the deal.
- Sales → Deals has **Board | Calendar** (`?view=calendar`, `components/crm/DealCalendar.tsx`):
  drag a deal to a day to set its date, onto the "No close date" tray to clear it. `get_calendar`
  (redefined IN FULL from 0119) adds open sales deals as `kind: 'deal'`.
- **The company Calendar has a Deals view too** (Month | Agenda | Deals, `?view=deals`): the same
  `DealCalendar`, driven by the page's month (`month` prop) so the two cursors never disagree. The
  month grid only knows DATED deals, so a pipeline nobody dated looked like no pipeline at all —
  the grid now says "N open deals have no close date" and links to the tray.
- **The Copilot's `create_deal` never worked**: it read `.id` off `get_pipeline_by_kind`, which returns
  a bare uuid, so every call answered "no sales pipeline yet". Same audit, second finding:
  **`TOOL_GROUPS` omitted Docs, Sales and Team**, so 11 documented tools could not be granted to an
  agent — the builder never drew their group. `catalog.ts` now THROWS if a tool's group is not listed.

## Deals / pipeline records (0092)
- **`pipeline_records` existed from 0001 with no way to insert one.** The stages were seeded, the
  board read them and `move_pipeline_record` reordered them — and nothing in SQL or in the app
  ever created a row. Sales → Deals, the flagship CRM screen, was structurally incapable of
  holding a deal; the New button had no `onClick` for the whole life of the screen. 0092 adds
  `create_pipeline_record` / `update_pipeline_record` / `delete_pipeline_record`.
- **`get_pipeline_board` is redefined IN FULL in 0092** to join `organizations`. 0002 shipped
  `'company', null` with the comment *"CRM organizations join added with the Sales module"*; 0004
  shipped that module and the join was never added, so a deal attached to a company rendered
  without it. Extend the 0092 definition, don't add a parallel one.
- **Dragging a card used to be a lie.** `onDragEnd` moved it in local state and left a comment
  where the write belonged, so every reorder survived exactly until the next reload. It now calls
  `move_pipeline_record` and **puts the card back** if that fails — the only honest optimistic
  update. `PipelineBoard` writes nothing unless `live` is true, because a sample board's ids do
  not exist in any database.
- **`chk_record_subject` was widened to accept a title.** Requiring a person or a company is right
  for a recruitment record (an applicant IS a person) and wrong for a deal, where "Q4 renewal" is
  a real row that has not been matched to an organization yet.
- `create_pipeline_record` **re-checks the company and the person against the workspace** because
  `pipeline_records.company_id` carries no foreign key (0001 left it loose so Sales could ship
  later). A stage from another pipeline falls back to this pipeline's first stage rather than
  putting the card in a column nobody can see. New cards go to the TOP of their column.
- Card headline is **person → title → company**: a recruitment card IS the candidate's name; a
  deal is its own title with the company as context. Never the same string twice.
- `DEMO_DEALS` seeds the board through `create_pipeline_record` (not `create_record` — a pipeline
  record is not a CRUD object), resolving stages **by name** because the ids are per workspace.

## Agent Plugins (`plugin/`, `lib/plugins/*`)
- **Agent Plugins 1.0.0** (agent-plugins.org) is the vendor-neutral package format — TSC: Amazon,
  Cursor, Microsoft, OpenAI, Vercel. A plugin is a directory: `plugin.json` (only `$schema` + `name`
  required), `skills/<name>/SKILL.md`, `mcp.json`. It is a PACKAGING format only — no registry, no
  distribution, no install mechanism.
- **RunButter already spoke both halves before this existed.** `/api/mcp` is a Streamable HTTP MCP
  server, and skills (0068) already ARE `SKILL.md` with `name`/`description` frontmatter — which is
  why `plugin/` is mostly prose rather than plumbing.
- **A PLUGIN CANNOT CARRY A CREDENTIAL AND THERE IS NOWHERE TO PUT ONE.** Spec §7.2: header values
  are "visible package data, not a portable secret mechanism"; plugins "MUST NOT embed credentials";
  clients "MUST NOT perform placeholder or environment-variable expansion" in urls or headers; and
  v1 "defines no OAuth configuration or portable credential-reference fields". So `mcp.json` names
  the endpoint and the human supplies the key client-side. Don't "improve" this into a one-click
  install — that is a workspace key in a file people commit.
- **The frontmatter `name` MUST equal the skill's directory name**, and a mismatch makes a
  conforming client SKIP the skill in silence. That is the single easiest thing to break here, so
  `npm run check:plugin` is a CI gate rather than a convention.
- **`scripts/check-plugin.mjs` separates SPEC ERRORS from QUALITY WARNINGS**, and the distinction is
  load-bearing: a user's exported skill with a two-line body is valid Agent Plugins and below our
  bar for `plugin/`. Errors always fail; `--strict` (what CI runs on `plugin/`) also fails warnings.
  It never fetches the schemas — the spec forbids clients doing that at load time, and a check that
  breaks when a website is down is a check people start skipping.
- **`lib/plugins/agent-plugin.ts` is the ONE builder**, shared by the repo's plugin and
  `/api/plugins/export`, so a published plugin and an exported one cannot disagree about the format.
  Skill slugs are deduped (`invoice-tone`, `invoice-tone-2`) because two rows can slug to one
  directory, and YAML scalars are quoted + escaped because a skill called `Invoices: overdue` is
  otherwise a parse error whose only symptom is a skipped skill.
- **`lib/plugins/zip.ts` is a hand-written store-only ZIP writer**, no dependency — same call as
  `lib/markdown.ts`. Fixed 1980 timestamps make exports byte-reproducible. It is deliberately not
  Zip64/DEFLATE/encryption capable; if that changes, take a dependency rather than growing it.
- **The in-app `/skills` screen and the public `/plugins` builder share their pieces.** The in-app
  one had no templates (New skill opened an empty box — the hardest version of "write a system
  prompt") and its export was hardcoded to the portable layout while the public builder offered
  four. Both now read `TEMPLATES` and `PLATFORMS`, and the export shows `losses()` — what the chosen
  format cannot carry — BEFORE the download rather than after. Two lists drift, and the in-app one
  is the one nobody remembers to update.
- **`BuildInput` is deliberately narrower than `buildPlugin`'s options.** A platform decides its own
  layout, and an `extraFiles` escape hatch is how a caller starts putting files where a layout did
  not intend them; the export route appends its README after the build, where that judgement is
  visible.
- **The free builder is at `/plugins`, NOT `/skills`** — `app/(crm)/skills` already owns that path,
  the same collision that pushed the agents marketing page to `/ai-agents`. It lives outside the
  `(crm)` group so it gets marketing chrome and no Privy shell, and it is **entirely client-side**:
  `agent-plugin.ts` and `zip.ts` are pure (TextEncoder + strings, no Node APIs), so the page that
  generates `plugin/`, `/api/plugins/export` and the public builder are one implementation. Nothing
  is uploaded — a skill is a system prompt, and posting your working instructions to a server to get
  a zip back is a bad trade. Its warnings reuse **`check-plugin.mjs`'s own heuristics** (the
  `use when|for|if` test), so the tool tells you what CI would.
  - Warn only when a slug **loses** something. Warning that "House writing style" becomes
    `house-writing-style` is true and useless, and firing on every title-cased name buried the three
    warnings that mattered under three that did not.
  - `pluginSlug` collapsed `--` and `..` separately, so `.-` survived: "Acme Co. Skills" came out
    `acme-co.-skills`. It now collapses any run of `[-.]` to its FIRST character.

## Landing-page performance (Lighthouse, 2026-08)
- **Score 70, and 28 of the 30 missing points were TBT (900 ms).** FCP 0.4s, LCP 0.7s and CLS 0 were
  already green. On this page performance work means main-thread work and nothing else — do not go
  chasing bytes.
- **PRIVY WAS MOUNTING ON THE MARKETING SITE**, because `Providers` sits in the root layout and the
  root layout wraps `/` too. Lighthouse: **679 ms of CPU**, 579 ms of it script evaluation, plus
  ~370 KB of Privy JS, a 161 KB walletconnect wallet directory and a 99 KB Cloudflare Turnstile
  challenge — all so somebody could read the pricing table. `isPublicPath()` now skips the mount.
  - **The list is PUBLIC prefixes, not private ones.** A route missing from it loads Privy and is
    merely slower; a route wrongly on it cannot sign in. Wrong in the direction that still works.
  - **The import stays STATIC.** `dynamic(…, { ssr: false })` was tried and reverted: a provider
    wraps the whole app, so a lazily loaded one renders NOTHING until its chunk arrives — every app
    page server-renders empty, and a chunk that 404s takes the product down. The fetches that cost
    the 679 ms happen on MOUNT, not on import, so skipping the mount gets nearly all of it.
- **The hero field draws one frame immediately and starts its loop after `load` + idle.** TBT is
  scored over the window between first paint and interactive; a 17,000-cell canvas at 30fps inside
  that window counts as blocking whether or not anyone perceives it. It also pauses on
  `visibilitychange` — the IntersectionObserver only knows about scrolling.
- **`GlyphField` (2026-10) replaced the canvas-2D `AsciiField`**: a world map in letters and digits
  (`lib/landing/world-mask.ts`, Natural Earth 50m, public domain, 5 KB, regenerated by
  `scripts/gen-world-mask.mjs`), lit by the cursor, rings on move/click. Used by the hero, the CTA
  band and `/auth/login`. **WebGL, ONE POINT PER CELL**: the vertex shader decides everything a cell
  does (shown, brightness, glyph, light, rings) and the fragment shader only reads a glyph atlas.
  The first version did that work per PIXEL — 150× the arithmetic for the same picture — and ran
  2 fps on a software renderer (what a GPU-blocklisted laptop gets). Per cell, it costs the same as
  an empty full-screen canvas. Static inputs (land, seeds) are a vertex buffer rebuilt on resize.
  Seeds use an INTEGER hash: the shader-style float hash over integer cell coordinates repeats every
  few dozen columns and drew visible streaks. A tall canvas zooms the map until land fills half its
  height (a phone shows Europe/Africa, not a stamp-sized world). No WebGL → draws nothing.
  Headless Chromium needs `--enable-unsafe-swiftshader --use-angle=swiftshader` to render it, and
  the landing page itself runs ~7 fps there with or without the field — that is software
  compositing, not the field.
- Measured locally against a production build, 1×/4× CPU: **TBT 900 ms → ~0 ms desktop, ~6 ms at 4×**;
  long tasks 28 → 2. Re-run with `Emulation.setCPUThrottlingRate` and a `longtask` PerformanceObserver
  rather than trusting a score.
- **Still open, with numbers**: `/flammarion-1400.webp` is 284 KB and Lighthouse wants 120 KB of it
  back. Canvas re-encoding makes it BIGGER (the original is already well tuned), so it needs `cwebp`
  or AVIF locally — do not "fix" it through a browser. `chunks/2117-*.js` costs 578 ms of evaluation
  and is flagged for legacy polyfills; adding a modern `browserslist` did not change its hash, so the
  polyfills come from a dependency, not from Next's transpile.
- **Agentic Browsing scored 2/3 and the single failure was unlabelled form inputs** — the savings
  calculator's number boxes. The same fix scores in Accessibility. An agent cannot tell which number
  belongs to which tool from a class name, and that widget exists to be typed into.

## SEO + being readable by machines
- **`/robots.txt`, `/sitemap.xml` and `/llms.txt` did not exist** and 404'd in production. Metadata
  and OG tags were already good; there was simply nothing telling a crawler the docs existed.
- **AI crawlers are ALLOWED on purpose.** The reflex to block GPTBot/ClaudeBot/PerplexityBot is for
  publishers whose product is the words on the page. Ours is not: an answer engine describing this
  accurately to someone asking "open source CRM I can self-host" is free distribution to exactly the
  right person. The app routes are disallowed; the marketing and docs are not.
- **The sitemap is GENERATED from `lib/docs-nav.ts`.** A hand-kept list goes stale silently and then
  advertises 404s, which is worse than having none.
- **`/llms.txt` is generated from `lib/plans.ts`, `lib/docs-nav.ts` and `lib/agents/catalog.ts`** —
  the same sources the product reads. A file whose whole purpose is to be believed by a machine must
  not contain a number a human has to remember to update; that is precisely how the pricing in this
  very file drifted a whole model behind reality.
  - It caught a live bug on its first run: Enterprise is `perSeat: true` with `price: 'Custom'`, so
    reading the flag printed *"Custom per seat/month"*. The price string lies and so does the flag —
    it takes `perSeat && priceValue > 0`.
- **`StructuredData.tsx` emits SoftwareApplication + Organization + FAQPage**, with the FAQ array
  PASSED IN from the page rather than duplicated. Structured data must describe what a human can
  see; Google treats an FAQPage whose questions are not on screen as spam, and sharing the array is
  what keeps that true after the next edit. **No `aggregateRating`** — there are no reviews, and
  inventing a star count is the same lie as a fabricated sparkline.

## Documentation + the public repo
- **`docs/*.md` is the single source for both surfaces** — GitHub renders it, and `/developers`
  renders the same files through `lib/markdown.ts` at build time. A docs-only copy is how an install
  page ends up right in one place and eighteen months stale in the other.
- It lives at **`/developers`, not `/docs`** — `/docs` is the app's own Docs screen.
- `lib/markdown.ts` is a small renderer rather than a dependency: repo-owned content, reviewed in PRs,
  rendered at build time. It escapes the source anyway. Two things it had to get right —
  a code-span placeholder cannot be a bare number ("12 vans" is not code span 12), and a wrapped list
  item must join the item above it rather than become a paragraph below the list.
- **Settings → Updates** (`/api/version`) shows the running version against GitHub's latest release
  and the commands to update. It **sends nothing about the instance** — no id, no version, no domain —
  and an offline server is told it could not check rather than that it is current. There is no
  telemetry in this project and this is the one place someone would look for some. It deliberately
  does not update anything: an in-app button would mean the app writing to its own source tree, which
  is different on every host and a code-execution primitive if the release check were ever spoofed.
- **Marketing pages** live beside the landing page and share `components/landing/MarketingChrome.tsx`
  (one header/footer, `home` prop only because the section links are hash anchors into `/`).
  `/ai-agents` generates its tool list and gallery FROM `lib/agents/catalog.ts` and
  `lib/agents/templates.ts`, so deleting a tool edits the marketing page. Never hand-type a count.
- **README screenshots** (`docs/images/readme/<shot>-light|dark.webp`) are real screens with
  MADE-UP data, shown through `<picture>` so they follow the reader's GitHub theme. How they were
  made, to redo them: the Privy-stub production build (see Mobile), `/api/rpc` mocked per shot,
  the browser clock pinned (`context.clock.setFixedTime`) so dates and the timesheet week agree, every
  off-host request aborted (company logos fall back to initials instead of a broken image), 2×
  PNG, then re-encoded to WebP by Chromium itself (`OffscreenCanvas.convertToBlob`, q 0.86, ~80 KB
  each — this sandbox has no `cwebp`). A server-rendered public page (`/book/<slug>`) needs a
  temporary page rendering the real component; delete it before committing. A doc only loads its
  fixture under a UUID id — short ids render the built-in sample.
- **`docs/going-live.md` is the ops runbook** (cron, Stripe, Resend, secrets, publishing).
  `docs/install.md` is the install path. Keep both current — they are what a stranger follows.
- **CI** (`.github/workflows/ci.yml`) = types, build with NO Stripe key, migrations from empty twice,
  and a stale-`schema.sql` check. **Dependabot is deliberately quiet** (monthly, grouped, no
  Next/React/Tailwind majors).
- **Never merge a Dependabot PR without applying it to CURRENT main and building.** They branch from
  whatever `main` was, so by the time you look they are 15–30 commits behind, and
  `git checkout <branch> -- <dir>` silently REVERTS everything newer in that directory (it took out
  three CI jobs once). Apply the version bumps in place instead. Two traps found in one sweep, both
  of which fail *after* the push, with the old build still serving:
  - **The `minor-and-patch` group is not all minor.** `tiptap-markdown 0.9.0` needs
    `@tiptap/core ^3.0.1`, so it drags the whole Tiptap v2→v3 migration in behind a patch-shaped
    label and `npm ci` dies with ERESOLVE.
  - **`@privy-io/react-auth` ≥ 3.36 fails the build** on `Can't resolve '@farcaster/mini-app-solana'`,
    an optional dep it references but does not bring. Held at 3.13.1.
- **The eight `@tiptap/*` packages move together or not at all** — four declare `@tiptap/pm ^2.7.0`
  as a peer, so bumping any one of them alone breaks the install. v3 is a deliberate branch with the
  Docs editor exercised by hand, never a Dependabot merge.
- **lucide 1.x removed brand marks.** `Github` and `Linkedin` now come from
  `components/ui/BrandIcons.tsx`, which vendors lucide 0.454's **stroke** paths under ISC. Do not
  "simplify" it to the filled glyphs in `MarketingChrome` — those are solid shapes from another
  family and would make every GitHub button heavier than the icons beside it.
- **`.gitignore` patterns must be anchored** (`/build/`, not `build/`). Unanchored, `build/` matched
  `app/api/workspace/build/` and the AI builder's route was silently never committed — it existed on
  one machine, and every deploy answered that route with an HTML 404, which surfaces as
  `Unexpected token '<', "<!DOCTYPE "...` in the browser.

## Information architecture (nav order is deliberate — `lib/crm/registry.ts`)
- **HR** owns the **Careers page** (`/dashboard/careers`): the address, the copy, and which roles are
  public. It sits next to Positions because it is a hiring surface, not configuration.
- **Public hiring funnel:** `/careers/<slug>` (all roles) → `/careers/<slug>/<positionId>` (job detail,
  0063) → `/apply/<positionId>` → assessment. The list used to link straight into the form, so nobody
  ever saw `description` — a field captured on every position. Each role having its own URL is also
  what makes `JobPosting` structured data (and therefore Google Jobs) possible.
  `get_careers_position` enforces the same visibility as the index: active AND published, else null,
  so a hidden role can't be reached by guessing its id.
- **Settings** = things that change the workspace for *everyone* (Branding, Modules, Objects,
  Members, Plans, Integrations, AI, Reports, Updates). **There is no Account section any more**
  (2026-10): both its entries — the AI key and the Telegram bot — were workspace-wide, and a heading
  saying "yours alone" over the key every agent reads is how a viewer could replace it (0129).
  **Team** = Chat, Assets, Vault. My Team (onboarding of people already hired) is HR.
- **`tabs` on a nav entry** fold related screens under ONE entry without moving them: Finance →
  Overview (KPIs, Forecast), Investors (Cap table, Investor update), HR → Overview (Analytics),
  Candidates (Email templates), Careers & sources (Careers page, Source tracking), Settings →
  Integrations (Connectors, API & webhooks, Telegram bot). Every tab keeps its URL; the SHELL draws
  the strip (`SectionTabs`, both layouts) from `navTabsFor(pathname)`, so a screen that becomes a
  tab needs no edit. The rail stays lit on every tab (`navHrefs`), ⌘K lists each tab by name, and
  `surfaceMap()` gives each tab its own line — a screen missing from that map is one the copilot
  believes does not exist. The 2026-10 audit took the menu from 60 entries in 11 sections to 54 in 10.
- **Folded routes REDIRECT, never 404** (`redirects()` in `next.config.js`): `/dashboard/billing` →
  `/settings/plans` (query kept — Stripe's success/cancel URLs carry `?success=true`),
  `/dashboard/settings` → Branding, `/dashboard/team` → Members, `/projects/board` → Issues' Board
  view. There is ONE billing screen; the old one billed the oldest company and sent no plan or seat
  count to checkout.
- **Home follows Modules.** It reads the same `useNav()` the rail draws, so a company with HR
  switched off does not open on a Candidates tile and a hiring funnel.
- **Branding is the single place a brand is defined** (`workspaces`, 0024 + 0061) and now covers
  invoices/documents, the careers page + apply form, email, and favicon/social preview.
  HR's careers screen links to it rather than duplicating any of it.
- `save_workspace_branding` writes a key **only when present** in the payload (`p_data ? 'key'`) —
  a partial save must never blank the fields it doesn't mention.

## Design system (see the `design-system` + `shadcn-adoption` memories)
- **Semantic tokens only** — `bg-surface`, `text-secondary`, `border-subtle`, `bg-accent`, `bg-inverse`.
  **Never literal colors** (`bg-white`, `text-slate-800`, `shadow-slate-200/50`) — that's what breaks
  dark mode. Tokens live in `app/globals.css` (`:root` + `.dark`), mapped in `tailwind.config.js`.
- **THE APP LOOK (2026-12): flat, white, hairline, monochrome.** Modelled on the Accordee CRM demo
  the owner pointed at (taken as a LOOK only — none of their code or assets). Everything lives in ONE
  block at the end of `app/globals.css`, scoped to `html:has(.app-glass)` (not `.app-glass`, so Radix
  portals — menus, dialogs — get the same tokens). It works by changing what the shared words MEAN
  (`bg-surface`, `shadow-card`, `bg-accent`, `rounded-xl`, `.btn`, `page-x`), so a page needs no edit
  to join it. The marketing site keeps the old tokens and the liquid-metal chrome.
  - White canvas AND white cards; a card is a 1px hairline (`--shadow-card` is a 1px ring), never a
    lit rim, gradient, glow or blur. `--radius` 0.5rem in the app (`rounded-xl` ≈ 9px, `-2xl` ≈ 11px).
  - **The page is a white PANEL inset on a grey shell.** The rail sits on `--canvas` (97.6% grey);
    `.app-glass > main` (and the copilot dock) re-points `--canvas` to `--surface`, so every page
    that paints `bg-canvas` is white with no edit, and on `lg` the panel gets a 6px inset, a
    hairline and a 10px corner. Don't paint the rail a colour of its own — it IS the shell.
  - **The accent is INK** (near-black; near-white in dark) inside the app. Primary buttons, the active
    state, the logo tile and deal amounts are black, not emerald. **Colour is for DATA and MEANING**:
    chart series use `--chart-1..4` (`bg-chart-1`, blue → orange → green → amber), plus
    success/warning/danger, stage dots, and a workspace's own brand (`lib/brand/theme.ts` overrides
    the accent on its branded surfaces). A KPI value is black, regular weight, no icon, unless the
    news is bad. No sparkle icons on chrome, no gradient fills, no tinted icon tiles. "Sample data"
    is a grey chip with an amber dot, not an amber pill.
  - **Rail groups start OPEN** (26px rows) — the whole product on one rail, like a table of
    contents. A group someone collapses stays collapsed (`hb-nav-collapsed`).
  - **Tables are sheets**: edge to edge in the panel (no card around them), normal-case `text-xs`
    headers, column dividers, 40px rows, and a row-number gutter that becomes the checkbox on hover.
  - **Settings is one centred 46rem column** (`main[data-area="settings"]`, set by the layout;
    Plans excluded). Card titles on dashboards sit in their own 44px row with a hairline under it.
  - Page header = a 44px toolbar (`h-11`, hairline under it) with a 14px `font-medium` title; actions
    are `h-8`. `PageHeader` draws the page's NAV ICON beside the title (longest href match, tabs
    inherit their section's), so header and rail agree. Nav rail 13.5rem, transparent on the grey
    shell, 26px items, active = `bg-surface-hover`, section labels small grey with a chevron. Tabs
    are 32px pills on hover/active, not underlines.
- Geist Sans/Mono. **Hierarchy comes from SIZE and COLOUR, not weight.**
  Page and card titles are **`font-medium` (500)**; 600 everywhere read as heavy and flat, because
  when every rank is bold none of them is. `font-semibold` is for small emphasis inside a row (a
  status chip, a button); **`font-bold` is not used in the product UI at all**.
- **Type comes from the scale in `tailwind.config.js`, never from `text-[13px]`.**
  `text-3xs` 11 · `text-2xs` 12 · `text-xs` 13 · **`text-sm` 14 = default UI text** · `text-base` 15 ·
  `text-md` 16. `lg`+ are Tailwind defaults and belong to marketing.
  Those are tokens — **density is one config edit**. Don't reintroduce arbitrary px sizes.
  **The scale is in REM** and the app shell sets `html:has(.app-glass) { font-size: 93.75% }` — the
  dense, quick look (it was 110%, which read as a zoomed-in app). Type, spacing, icons and controls
  move together; the marketing site keeps the default root.
- **One gutter: `.page-x` / `.page-pad`** — in the app a fixed `--gutter` (1.25rem, 1rem on phones),
  and the HEADER takes the same class, so title, actions, filters and cards share one edge. Content
  is full width like a real CRM; prose (terms/privacy/careers/landing), modals and document views
  keep a reading measure. Boards, maps and the roadmap stay full-bleed.
- **Elevation rule:** cards and real form fields are a hairline + at most a 1–2px shadow; popovers
  get the one real shadow. **Compact inline controls stay flat.** Deliberate — don't "fix" it.
- **shadcn was added ADDITIVELY on the existing tokens** — `npx shadcn init` was never run, because it
  injects a second, conflicting token vocabulary. `cn()` is in `lib/utils.ts`. Primitives in
  `components/ui/`: `command` (⌘K), `card`, `StatCard`, `dropdown-menu`, `tooltip`, `input`, `textarea`,
  `select`, `label`, `EmptyState`, plus the older `Button`/`Badge`/`Dialog`.
  - `select.tsx` is a **native `<select>`** by choice (no Radix): plain value pickers, keeps the
    `onChange` contract, OS picker on mobile.
  - **Never create `components/ui/dialog.tsx`** — it case-collides with `Dialog.tsx` on Windows.
- **`bg-secondary` / `bg-tertiary` are a neutral FILL** (status dots: off, paused, holiday). They did
  not exist until 2026-10 — `secondary`/`tertiary` were text-only tokens — so ten components drew
  their grey dot as nothing. A `<button>` used as a grid cell centres its content vertically; give
  it `flex flex-col` or an empty day's date sits lower than a busy one's (the calendar did).
- **Never use browser `confirm()`/`alert()`** — use `useDialog()` from `components/ui/Dialog.tsx`.
- **No fabricated data.** Trends/sparklines render only when the real series supports them
  (`monthlyMomentum` drops the partial current month). A fake cognitive score was removed for this reason.
  The Talent pool's Cognitive slider, sort and average went for the same reason (2026-10) — they
  filtered on a column that is null for everyone. Signed in, a failed HR overview read is ZEROS,
  never the sample: the sample said 107 candidates one click away from a Candidates list saying 0.
- **Dates go through `fmtDay()` (`lib/utils.ts`)** — "30 Sep 2026" in the reader's language.
  `new Date('2026-09-30').toLocaleDateString()` parses a date-only string as UTC midnight, so every
  due date showed a day early west of Greenwich, and 03/04 is March or April depending on who reads it.

## Mobile (2026-10)
Audited every app screen at 390px (72 routes + the overlays). No page scrolled sideways; the
breakage was all INSIDE containers — clipped titles, cut-off buttons, hidden table columns — which
a `scrollWidth` check never sees. "Phone" = `max-width: 639px` (below Tailwind `sm`).
- **Phone gutters are 16px** and **headers wrap** (`globals.css`): `header.page-x` and
  `header.page-head` get `height: auto` + `flex-wrap` on phones. A hand-rolled full-bleed header
  (boards, maps, doc editor, post editor, roadmap) takes `page-head` to join in. `PageHeader`'s
  actions wrap under the title instead of pushing it off-screen.
- **`RecordTable` renders CARDS on phones** (`usePhone()` → `RecordCards`): the primary field plus
  three labelled values. Every object, built-in and custom, gets it free. No bulk select on phones.
- **`input, select, textarea { min-width: 0 }`** globally — a browser's intrinsic input width
  (~20ch) beats `flex-1`, which is what pushed the careers address off-screen.
- **Inputs are 16px on phones**, or iOS Safari zooms into every compact field and never zooms back.
  Never "fix" it with `maximum-scale=1` — that disables pinch-zoom (and Lighthouse flags it).
- **`.app-sheet`** gives a fixed drawer/sheet the shell's colour below `lg`. Inside `.app-glass` the
  canvas token is CLEAR, so the menu drawer saying `bg-canvas` showed the page through itself.
- **The Copilot was unreachable below `lg`**: the panel was `hidden lg:flex` and its button hid
  itself once open — tapping it made the button vanish. It is a full-screen sheet there now, never
  restored as open on a phone, and closes when a link in it navigates.
- Shells are `h-screen h-dvh` — iOS's `100vh` includes the area behind the toolbar.
- Also: `SectionTabs` scrolls the active tab into view; the posts calendar is an agenda list on
  phones (a 7-column month cannot fit); `StatCard`'s label row wraps so the trend badge cannot
  truncate the label; view-switch labels collapse to icons; the New-deal panel pins to the screen.
- **Re-running the audit**: a production build with `@privy-io/react-auth$` aliased to a local stub
  (not ready during SSR, signed in after mount — otherwise prerender breaks), `next start`, a
  `privy-token` cookie, `/api/rpc` mocked, Playwright at 390×844. Per route, collect elements whose
  right edge passes their clipping ancestor. **Remove the alias before committing.**
- Not done: the HR positions table still scrolls sideways; date inputs are tight at 16px.

## OAuth for the MCP server (0099)
- **Why it exists:** `/api/mcp` authenticated only with `Authorization: Bearer hb_…`. That is fine for
  Claude Code / Desktop / Cursor, which read a config file and can send any header. **claude.ai's
  connector flow cannot** — you give it a URL, it discovers the authorization server and sends the
  human through a login, and there is nowhere to paste a key. So the server was reachable by
  developers and by nobody else. All standards, no invention: RFC 9728 (protected-resource
  metadata), 8414 (AS metadata), 7591 (dynamic registration), 7636 (PKCE), 7009 (revocation).
- **`WWW-Authenticate` on the 401 IS the discovery mechanism.** Without it a connector that gets a
  401 has nowhere to go and the flow dies with nothing to explain it. `/api/mcp` sends it on 401 and
  on GET.
- **Registration is OPEN and that is deliberate.** claude.ai has never heard of this deployment and
  never will; an allowlist would mean every self-hoster filing a request with us. It is safe because
  a registered client can do NOTHING alone — no secret, no read, no token — until a signed-in human
  picks a workspace on `/oauth/authorize` and presses a button. **That screen is the security
  boundary, not decoration.**
- **`raise exception` ROLLS BACK the revocation you just did.** The first `oauth_redeem_code` revoked
  the tokens a replayed code had minted and then raised — so it refused the second redemption and
  left the first one's token live, the exact opposite of replay detection. Both `oauth_redeem_code`
  and `oauth_refresh_token` therefore **return `{error}` as a VALUE** rather than raising. Caught by
  the test asserting the first token is dead afterwards; it would never have shown up in review.
- **Refresh tokens rotate, and reuse burns the family** (OAuth 2.1 §4.14.2) — presenting a rotated
  token means either a retry or a theft. **0100 adds a 30-second grace window, and without it the
  connector broke on its first dropped response**: a client that never received the replacement
  retries with the only token it has, 0099 called that theft, and the grant died permanently.
  Observed against claude.ai — it authorised, listed all 27 tools, then died on the first refresh
  with "requires re-authorization". Inside the window a retry re-issues and the forked successor is
  revoked; outside it, the family still burns. A thief must now replay within 30 seconds of a real
  rotation, and the legitimate client's next refresh lands outside ITS window and burns everything
  anyway — detection is delayed one cycle, not removed.
- **PKCE S256 only, and the check lives in SQL** so a route cannot skip it by forgetting to pass the
  verifier. `plain` is legal in RFC 7636 and worth nothing.
- **Redirect URIs are matched EXACTLY** against the registered list, in SQL. Never a prefix, never a
  wildcard — loose comparison is how an authorization code reaches an attacker's host. At
  registration: https anywhere, plain http only on loopback, private-use schemes must contain a dot
  in the scheme — **without that dot requirement `http` itself matches `[a-z][a-z0-9+.-]*` and the
  native-app branch silently re-admits plain http to any host.** Also caught by a test.
- Tokens resolve to the same shape `resolve_api_key` returns, so nothing in `/api/mcp` below the auth
  line knows which was used. Chosen by PREFIX (`rbt_`) rather than by trying both tables.
- `initialize` used to **echo the client's `protocolVersion` back**, so a client claiming
  `2099-01-01` was told we spoke it. It now answers with a version from `SUPPORTED_PROTOCOLS`.
- **Not built yet:** the Settings → Integrations panel listing connected apps. `oauth_list_grants` /
  `oauth_revoke_grant` exist and are in `/api/rpc`'s ALLOWED, but a grant nobody can see is a grant
  nobody revokes — this is the next thing, not an optional extra.

## Two ways the tool surface lied (found by using the copilot)
- **DOCS HAD NO TOOLS AT ALL.** Docs are a dedicated subsystem (0081/0085/0086) rather than a CRUD
  object, so `list_objects` truthfully reported no "documents" type — while the Docs screen sat
  there full of documents. Asked to "make a to-do list", the copilot's only writable option was
  `issues`, so that is what it made, and it then correctly told the user there was no Documents
  object. **The model was right and its hands were tied.** `list_docs` / `get_doc` / `save_doc` /
  `toggle_doc_item` close it. `save_doc` passes `p_kind: null` when the model does not name a kind —
  0081 defaulted it to `'doc'` and silently converted tables back into documents, and 0085 fixed the
  SQL; the client must not reintroduce it. `list_docs` strips the BODY: a workspace's docs are the
  longest text it owns, and returning all of them spends the context window on a question that
  needed titles.
- **The `object` argument was a static `enum` of the eleven built-ins.** `list_objects` has returned
  custom objects since 0087, so the model was told the workspace has Vehicles and then handed a
  schema saying `object` must be one of eleven names that excluded it — a model that respects its
  own tool schema could not touch a single custom object. A static enum cannot be right when the
  valid set is per workspace; the constraint is enforced where it IS knowable (SQL raises
  `UNKNOWN_OBJECT`), so the enum bought nothing and cost every custom object.
- **A pending proposal is now told to the next turn.** The copilot proposed five tasks, the person
  typed "go" instead of pressing Apply, and the next run — which starts knowing nothing about the
  proposals — did the work again. It only avoided duplicates because it happened to search first.
  The model cannot apply its own proposals by design, so it is told they are pending and told to ask
  for the click.
- **The lesson generalises: a subsystem with dedicated RPCs gets dedicated TOOLS in the same
  breath, or it is invisible to every agent and to `/api/mcp`.** Newsletters, sequences, segments
  and automations are still in that position — check before assuming an agent can reach one.

## Teaching the copilot the product (`lib/agents/surfaces.ts`)
- **A model that does not know the shape of the product does the nearest thing it CAN do.** Asked
  for "a newsletter in HTML" it wrote a DOCUMENT full of HTML — it knew the record types and the doc
  tools, and nothing told it Newsletters are a place, where they live, or which tool writes one.
- **The map is GENERATED from `NAV`.** Labels and paths already exist in the registry; a hand-written
  second copy is how a map ends up describing a screen renamed a year ago. The one hand-kept column
  is "what lives here, and which tool writes it".
- **It says NO honestly.** A surface with no tool is listed WITH that fact, because the failure being
  fixed is substituting a writable surface for the one asked for. A document containing what somebody
  asked for is worse than an honest no, because it looks like success.
- **The model never authors email HTML.** It fills a template; the renderer does the part that must
  be right. `save_newsletter` never sends and never attaches a list — an audience is one click from
  every subscriber's inbox and is a person's decision on the send screen.
- **Skills are writable by the copilot; agents are PROPOSED.** A skill is instructions
  (`suggested_tools` is a hint, never a grant). An agent is an ACTOR with a tool list, an autonomy
  setting and maybe a schedule, so `propose_agent` is `alwaysPropose` — it writes nothing, the card is
  approved, and `applyAgent` saves exactly that through `save_agent`. A new agent is always `suggest`.
- **`run_agent` is delegation, and it is ONE level deep** (`ToolCtx.depth`): an agent started by
  another agent cannot start a third, and nobody can delegate to itself. It is plan-gated like the Run
  button, and both go through `lib/agents/delegate.ts → executeAgentRun` — the ONE way a run starts, so
  a delegated run gets the same key, tools, autonomy, transcript and token accounting as a manual one.
  The delegated agent keeps ITS autonomy; its proposals wait on its own run.
- **Running the company (2026-10).** Orders, roles, forms, short links, segments and cap-table holders
  are ordinary writes. **Inviting a member, changing a role, company settings/branding/modules, an
  automation and a new field are `alwaysPropose`**: the tool only validates and returns the plan, and
  `applyProposal` (tools.ts) writes exactly that plan after a person approves. Membership goes through
  `lib/team/invite.ts`, the SAME function `/api/team/invite` calls, so the owner/admin rule and the seat
  limit cannot be skipped by taking the agent road. An automation's webhook step must name a saved
  connection — a URL from a model is never carried into it. Interviews stay read-only (booking one sends
  a calendar invite and an email) and the vault stays unreachable (client-side encryption: the server
  cannot read it, by design).
- **The rpc() audit must match `rpc(ctx, 'name', …)` too** — the executor's helper. The old regex only
  matched `rpc('name'`, so the agent tools were never in the audit at all.
- **`save_document`** writes invoices/offers the way the composer does: header through the monolith,
  lines through `save_invoice_items` (which writes the total). It never takes an amount, rejects
  product ids from another workspace, and never sends.
- **0103: `skills.source` accepts `copilot`.** It was `local | github`, so `save_skill` silently
  mapped `'copilot'` back to `'local'` through its own `case` — the code carried a comment explaining
  an attribution the database was discarding. `source` is deliberately NOT updatable: editing a
  copilot-written skill does not make it hand-written.

## Live updates without Realtime (`lib/crm/live.ts`)
- **Realtime is not an option here and that is deliberate.** It needs anon-key RLS policies on every
  watched table, and every read goes through the `/api/rpc` proxy precisely so the browser holds no
  capability of its own. Team chat made the same call and polls (0075).
- Nothing needs a server push anyway: the only writer the page cares about is the copilot in the
  **same tab**. What changed is derived from the run's **steps**, not from what the model said it
  did, and **failed calls and proposals are skipped** — reloading right after being told about five
  pending changes shows an unchanged page at the most confusing possible moment.
- It does NOT push another person's edits into your screen. That needs a server and is a different
  feature; pretending otherwise leaves someone trusting a list that went stale.

## The Copilot (0102)
- **It is an ordinary `AgentDef`, not a second runner.** Everything that makes an agent safe —
  tenancy from `p_privy` in SQL, suggest/auto, propose-and-approve, `alwaysPropose` on schema
  changes, the run transcript, token accounting — is a property of `runAgent` and `tools.ts`. The
  only thing missing was MEMORY: `runAgent` took one task string and returned. 0102 adds the
  conversation and nothing else, so each turn is still an `agent_runs` row and approvals, the
  transcript and the cost report work here for free.
- **A thread belongs to a PERSON, not the workspace.** Every other object is workspace-scoped and
  this one deliberately is not — a thread holds whatever someone typed. `copilot_thread_owned` is
  the SINGLE predicate; a colleague in the same workspace gets `NOT_FOUND`, not a redacted row.
- **`append_copilot_message` and `get_copilot_history` are service_role only** and absent from
  `/api/rpc`'s ALLOWED — same rule as `append_agent_run_step`. A client that could write assistant
  turns could forge a transcript of work that never happened.
- **Autonomy comes from the STORED thread, never the request body**, so a crafted request cannot
  ask for `auto` on a thread its owner left on `suggest`. An unrecognised value falls back to
  `suggest`, never to `auto`.
- **History is stored as PLAIN TURNS, not provider history.** A Claude turn is content blocks and
  an OpenAI turn is a message list; storing either breaks a thread the moment somebody changes
  model. `normalizeTurns` then enforces the two rules Anthropic rejects outright: the first message
  must be `user` (a window over a long thread eventually starts on an assistant reply) and roles
  must ALTERNATE (a run that errored leaves a user turn with no reply, and the next message follows
  it directly). Consecutive same-role turns MERGE rather than drop — the second is usually a
  correction of the first.
- **The copilot is NOT plan-gated; agents are.** `/api/agents/approve` reads `run.agent_id` — null
  for a copilot run — because gating it would let the copilot offer a change on the free plan and
  then refuse to apply it, one click after somebody said yes. Read from the RUN, not the request,
  so a client cannot claim its agent run is a copilot run.
- **The dock is a SIBLING of `<main>`, not an overlay.** The point of a copilot is that it sees the
  screen you do; a modal covers the thing being discussed. It also fixes the layout complaint that
  prompted it — pages cap at `max-w-5xl`, so on a wide screen the content sat left with dead canvas
  beside it, and the dock is that band. Width and open/closed are remembered.
- **`.page-body` (globals.css) enforces the reading measure.** The design system always said app
  screens cap at `max-w-5xl`; forty pages typed it and ELEVEN forgot, so the app looked like two
  products depending on the tab. Applied to the DIRECT CHILDREN of the scroll container, so a page
  adopts it with one word rather than a new wrapper div. Genuine canvases (Maps, post board,
  roadmap) deliberately do not take it.
- **BorderBeam runs only while a turn is in flight.** A permanent animation beside text you are
  trying to read costs attention every second; as a busy state it is doing a job. `w-full` on the
  composer is load-bearing — BorderBeam wraps children in a flex row, so without it the box sized
  to its content and visibly shrank 375px → 214px every time you sent a message.

## What AI costs, and the model it picks (0101)
- **`defaultModel()` read `models[0]`, and every list was ordered best-first.** So the fallback
  model for every AI feature was the most expensive one the provider sells — Opus to rewrite a
  paragraph, gpt-4o where gpt-4o-mini is indistinguishable, Gemini Pro for a one-line summary.
  Nobody chose it and nothing said it was happening: an ordering accident with a bill attached.
  The default is now a **named field** (`fast` / `balanced`) so tidying the suggestion list can
  never move anyone's bill again, and each caller asks for the tier the work needs — the writing
  assistant and the automation step take `fast`, the builders and agents take `balanced`.
- **A blank model on the settings screen used to STORE `models[0]`.** It now stays blank and means
  "let RunButter pick", which is what it always looked like it meant, and is what makes the tiers
  reachable at all. A model typed there still wins for everything.
- **`callAI` returned a bare string, so usage was discarded at the source.** 0096 tracked agent
  runs and nothing else, which left the writing assistant, the newsletter drafter, the workspace
  builder, the skill generator and the AI step inside automations invisible — one of them running
  unattended on a cron. It now returns `{ text, usage }`, so the compiler makes every caller look
  at it; `lib/ai/usage.ts` is the ONE recorder.
- **`get_ai_usage` unions `ai_usage` with `agent_runs` IN SQL.** A screen that reads one of them is
  the same bug one level up, so the join lives where a caller cannot forget it.
- **A failed call is recorded too.** A model that spends its whole budget thinking and returns
  nothing is billed in full, and recording only successes makes the report cheapest for the
  workspace with the worst problem. Unknown counts land in `unreported`, never as zero.
- **Prompt caching is on BOTH paths now.** `agentTurn` already cached; `callAI` does too, which is
  what the workspace builder (two whole templates as few-shot examples) and the skill generator
  (same system prompt up to three times per request) were paying full price for. It is a hint —
  under the model's minimum cacheable length it is ignored, so there is no fallback path.
- **OpenRouter reports usage only when asked** (`usage: {include: true}`), and it is sent to
  OpenRouter alone: an unknown body key is a 400 on some strict gateways, and `custom` is by
  definition a server we have never seen.
- **Tokens, never money.** A per-model price table is wrong the week after it is written, and a
  `custom` gateway could be a local Ollama costing nothing. A confident dollar figure from a stale
  table is the same lie as a fabricated sparkline.

## MCP / agent tools (`lib/agents/tools.ts`)
- ONE tool executor is shared by `/api/mcp` and the in-app agent runner, so an external
  MCP client and an agent take the identical, tenancy-safe path. **80-odd tools**, not just CRUD:
  finance summary/trends/ledger, sanctions screening, IBAN validation, invoice-text parsing,
  analytics, positions, candidate FTS, pipeline boards, file search, research notes, connections.
  The count lives in `lib/agents/catalog.ts` — read it rather than trusting any number written down,
  including this one.
- **Every tool was exercised against a real database** (2026-08): each RPC exists, accepts the
  arguments the executor passes, and returns without raising. Re-verified 2026-08 after 0101 — all
  117 migrations apply from empty, catalogue and executor agree at 27, and **194 `rpc()` callsites
  across the repo match `pg_proc` by name AND argument name**. Re-do that after touching a signature;
  the executor is thin, so "does the tool work" is almost entirely "does its RPC accept this".
- **Tenancy looks inconsistent and isn't.** `list_records`/`create_record` take `p_workspace`;
  `get_record`/`update_record` derive the caller's workspaces from `p_privy` in SQL
  (`workspace_id = any(my)`). Don't "fix" the latter by inventing an argument.
- `get_pipeline_board` takes a **pipeline id, not a user** — resolve via `get_pipeline_by_kind` first.
- `screen_sanctions` is classified READ despite appending an audit row: it mutates no business
  data, and gating it behind write-approval would stop agents running compliance checks. Its
  `no_data` result is returned with an explicit warning so a model can't report it as "clear".
- The HR RPCs (`search_candidates_for_recruiter`, `get_candidate_details`) are **not in the
  migrations folder** — they live in the DB from the legacy ATS. Verify arg names against real
  call sites in `app/dashboard/candidates/*`, not against the migrations.
- **`alwaysPropose` is stronger than `write`, and only one tool has it.** `write` means "a human
  approves unless the workspace chose `auto`"; **`alwaysPropose` means a human approves and `auto`
  gets no say**. It exists for changing the SHAPE of a workspace rather than its contents:
  `propose_object` creates nothing on any autonomy setting. A wrong record is one row to fix; a wrong
  object is a table, a page, a nav entry, an agent tool target and a CSV feed row, made from a
  sentence somebody typed — which is exactly why `/api/workspace/build` returns a plan a person
  applies, and an agent reaching the same SQL must not be the way round it. The tool still RUNS when
  proposed: it validates through `normalizeBlueprint` and the runner stores THAT, not the model's raw
  arguments, so the card a person approves is the plan that applies. Approval goes through
  `executeProposed` → the same `save_custom_object`/`save_custom_field` calls the manual builder uses.
  **There is no third path into the schema.**
  - `normalizeBlueprint` now keeps **exactly one primary field**. `save_custom_field` demotes every
    other whenever one is marked, so a plan carrying two silently applied the LAST — while the
    preview showed both as the name field. A preview that disagrees with what applies is the one
    thing it must never do.
- **`lib/agents/catalog.ts` is the ONE tool list** — name, label, group, write-flag. `tools.ts`
  (the executor) can't be imported by a client component because it pulls in the admin client, so
  the builder used to keep a hand-written copy; that copy sat at 4 read tools while the executor
  had nineteen, and the picker rendered the copy — finance, files, candidate and analytics tools were
  **ungrantable**. Both sides import the catalogue now, and `tools.ts` throws at import if a tool
  in `TOOLS` has no catalogue entry. Add a tool in BOTH places or the build fails loudly.
- **Agent gallery** = `lib/agents/templates.ts` (8 prebuilt agents). A template is just a prefilled
  editor payload — not a second save path — and is pinned to `suggest` autonomy on install
  regardless of what it declares.
- **`call_connection` is the ONLY tool that leaves the workspace.** The model picks a saved
  `connections` row **by id and never supplies a URL** — that, not a filter, is what bounds where an
  agent can reach. It is classified WRITE, so a `suggest` agent proposes the payload for approval;
  it reuses `isSafeOutboundUrl` (an owner-saved URL is still not a safe one — 169.254.169.254 would
  turn any agent into a probe of our own network), signs with the connection secret, and logs to
  `webhook_deliveries` next to automation sends. `list_connections` **strips `url` and `secret`** —
  the model sends by id, so putting either into a stored run transcript is a leak for no gain.
  Note this is exposed over `/api/mcp` too, like every other tool.
- **Team chat (0075).** `can_read_channel` is the SINGLE visibility predicate — every read and write
  calls it, because scattering that rule is how a private channel eventually leaks. `post_agent_message`
  is service_role only and forces `author_kind='agent'`, so a browser can never post as an agent and a
  reader can always tell a bot from a person. Chat POLLS (4s) rather than using Supabase Realtime:
  Realtime needs anon-key RLS policies on `messages`, which would undo the /api/rpc proxy. Don't
  "upgrade" it by opening RLS — write an SSE endpoint instead.
- **Agentic CRM (0084).** Two changes turn "we have agents" into an agentic CRM: an agent can keep
  notes on a record, and it can work without being asked.
  - **`record_notes.source` is NOT NULL and there is NO confidence column** — deliberately, and
    don't add one. A URL or a tool name is checkable; `0.87` is not, and a number beside a guess is
    how a hallucination gets trusted. `add_record_note` refuses a blank source rather than
    defaulting it. The tool description tells the model the same thing in the same words.
  - Notes are writable by PEOPLE too, through the same RPC. Research a human cannot correct is
    research nobody trusts, and a parallel human-notes table would split the record in half.
  - **Schedules are coarse on purpose** — `hourly|daily|weekly` + a UTC hour, not cron. The value is
    "it ran without me"; a cron field turns that into a syntax to debug. A schedule with an empty
    task is stored as `off`, and an unknown value falls back to `off` (never to a cadence nobody
    chose). **Autonomy is unchanged by scheduling**: a `suggest` agent still only proposes.
  - `claim_due_agents` stamps `last_run_at` at **claim** time, not completion — a run that crashes
    must not become a hot loop retrying every minute all day. `get_workspace_ai_owner` decides whose
    key and whose permissions an unattended run uses; there is no unattributed actor, because every
    tool derives tenancy from `p_privy` in SQL.
  - **`/.well-known/mcp.json`** is generated from `lib/agents/catalog.ts`, never hand-written — a
    hand-written copy is exactly how the tool picker fell sixteen tools behind once already.
  - **List state lives in the URL** (`lib/crm/list-url.ts`, `?q=…&f.status=…`) so a view is a link
    an agent can hand back. Flat and readable rather than a base64 blob, because people and models
    both read these.
- **Social publishing (0082/0083)** is a NATIVE build. **Postiz is AGPL-3.0** (verified against its
  LICENSE) — same wall as listmonk and Mautic, so it was read as a *feature spec* and nothing was
  copied. Running it alongside as a separate service is legal but means a second app and a second
  Postgres per self-hoster, which is the opposite of the one-core pitch.
  - **Sending is at-most-once, copied from newsletters.** A target is claimed to `sending` BEFORE
    the provider call; a stale claim is swept to **`failed`, never back to `pending`**;
    `unique (post_id, account_id)` is what makes a duplicate structurally impossible. A post sent
    twice to a real audience is a public incident with no undo. **Don't turn this into a retry.**
  - `publish_post_now` does NOT send — it only marks targets due. Both it and the cron go through
    `claim_post_targets`, so exactly one code path can reach a platform.
  - Tokens are **sealed at rest** and no browser-reachable RPC returns one. `get_social_token`,
    `save_social_account`, `record_social_account_error`, `claim_post_targets`, `mark_post_target`
    and `sweep_stale_post_targets` are service_role and deliberately absent from `/api/rpc`'s
    ALLOWED — same rule as `claim_excel_links`.
  - The OAuth `state` is **HMAC-signed** (`lib/social/oauth.ts`) and carries the workspace. The
    callback is unauthenticated by necessity (a top-level navigation from linkedin.com), so that
    signature is the entire boundary. For X it doubles as the PKCE verifier — sound precisely
    because it is unforgeable without the server secret, and it means nothing has to be stored
    between the two legs. The redirect URI comes from `NEXT_PUBLIC_SITE_URL`, never the request
    Host, or an attacker's header would decide where the code lands.
  - **LinkedIn issues no refresh token** to standard apps, so `refresh()` throws `NO_REFRESH` on
    purpose and the UI says "reconnect". X rotates refresh tokens on every use, which is why
    `save_social_account` upserts and `coalesce`s the refresh columns — a provider that omits one
    must not blank the one already held.
- **Doc kinds (0081 + 0085)** are `doc | note | todo | sheet`, and **every one stores markdown in
  the same `body` column** — a todo is `- [ ]` lines, a sheet is a markdown table. That is what
  keeps every kind openable in every editor, exportable by one path, and found by one query, and it
  is why adding a kind is a CHECK change rather than a schema change. Switching kind is a VIEW
  change, not a conversion. A kind the editor cannot render is a bug waiting, so `DOC_KINDS` and
  `docs_kind_check` move together. **`sheet` calculates (2026-10) but is still a markdown table** —
  see "Sheets calculate" below; the rule against a HOME-GROWN formula engine still stands.
  Export (`lib/crm/doc-export.ts`) is PDF/Word/Markdown **entirely in the browser**, same rule as
  `/pdf`: a contract never goes to a conversion service. The PDF renderer maps non-WinAnsi
  characters rather than stripping them (pdf-lib THROWS on them, so one curly quote would fail the
  whole export), and deliberately drops images — they are `rb-file:` ids into a private bucket.
- **Attachments & doc kinds (0081)** — an attachment is a **`files.id`, never a URL**. Everything
  else already existed in 0065 (private bucket, upload route, membership-checked signed URL, FTS),
  so nothing here uploads or serves bytes; an image dropped in chat is already indexed, and
  deleting the file removes it everywhere at once. A signed URL stored in a doc body would break
  within the hour AND persist a read capability into exports and agent transcripts — so the body
  holds **`rb-file:<uuid>`** (`lib/files/embeds.ts`), which survives markdown round-tripping the way
  a `data-*` attribute would not, and the URL is minted per reader per render.
  `sanitize_attachments` is what stops a foreign `file_id` leaking another tenant's file NAME into a
  channel; the client's `name`/`size` are ignored and snapshotted server-side like `author_name`.
  `edit_message` deliberately cannot change attachments — the picture everyone replied to must not
  change after the fact. Doc kinds are **`doc` | `note` only**: a kind the editor can't render is a
  bug waiting, and sheets/canvases already exist as Excel sync and Maps.
- **Lead scoring (0074)** stores a DECAYED engagement score on `newsletter_subscribers.score`,
  refreshed in batches by `/api/sequences/run`. Stored rather than computed because segments filter
  on it and a per-row decayed sum would be quadratic against 0072's EXISTS predicates. 0074
  **redefines `segment_match` in full** (adds the `score` field) and `get_newsletter_subscribers`
  (selects it) — extend those definitions, don't add parallel ones. Scope is newsletter engagement
  only; form/page signals are excluded because matching an anonymous visitor to a subscriber is a
  guess.
- **Sequences (0073)** are drips with a per-subscriber cursor. A step's email points at a **draft**
  newsletter and sending writes a normal `newsletter_deliveries` row — that is what gives dedupe,
  tracking and unsubscribe for free, and it means a newsletter already SENT as a campaign must not
  be reused in a drip (everyone who got it would be silently skipped). `create_sequence_delivery`
  returning NULL means "already sent, skip" — never treat it as an error. 0073 also **redefines
  `newsletter_unsubscribe` and `record_newsletter_feedback` in full** so opting out or bouncing
  cancels live enrolments; 0071's versions predate sequences and would leave a drip running.
- **Segments (0072)** filter subscribers live. `segment_match` is a whitelist CASE, **never dynamic
  SQL** — a SECURITY DEFINER function building `EXECUTE` from user values is one escaping mistake
  from arbitrary SQL across every tenant. An unknown field/op returns FALSE (fails closed); making
  it return true would silently widen a send's audience. The numeric operand is parsed with a strict
  `^\d{1,6}$` match, not by stripping non-digits — a UUID value (used by `on_list`) becomes a
  32-digit number that overflows `int` and crashes the whole evaluation.
- **The email builder (0098)** is a fourth template, `blocks`, rendered by
  **EmailBuilder.js (`@usewaypoint/email-builder`, MIT** — verified against the LICENSE file, not a
  badge). 0070's argument against drag-and-drop builders was that the fragile half is the HTML; this
  takes a dependency for exactly that half and keeps the composable half ours. Their editor is
  Material-UI and is NOT used — only the renderer, which pulls no UI library.
  - **Unlayer (`react-email-editor`) was rejected.** MIT covers a ~200-line wrapper around a HOSTED
    editor that loads from unlayer.com and wants an API key: a runtime dependency on somebody else's
    servers, fatal to self-hosting, and it would route unsent drafts through a third party. Same rule
    as `/pdf`, `/qr` and the plugin builder.
  - **`package.json` carries a zod override** and the reason is written there: Waypoint's peer range
    is `^1 || ^2 || ^3` while this repo already has zod 4 via Privy → walletconnect → abitype. The
    renderer produces byte-identical output under both — checked before the override was written.
    Without it the ROOT install ERESOLVEs, which on Render means `npm ci` fails after the push with
    the old build still serving.
  - **Every `@usewaypoint/*` package is in `serverComponentsExternalPackages`.** Bundled into a route
    handler, `react` resolves under the `react-server` condition, whose surface has no
    `createContext`, and the build dies at page-data collection with
    *"(0 , o.createContext) is not a function"* — a message naming neither the package nor the cause.
  - **`renderEmail`/`renderEmailText` in `lib/marketing/email-doc.ts` are the ONE entry point.** Two
    renderers now exist (three fixed layouts, plus the builder) and the way that breaks is a caller
    that knows about one: the newsletter saves, the preview looks right, and the send body is empty.
  - Waypoint renders a whole `<html>` and knows nothing about sending, so four things are grafted on
    here: preheader, unsubscribe footer, open pixel, and click tracking. **Links are rewritten on the
    rendered HTML, not by walking the document** — a link can be a Button's `url`, inside a Text
    block's markdown, or inside a Custom HTML block, and only the first is reachable structurally.
  - **The preview is client-only.** The renderer emits `<head></head>` in the browser and not under
    `react-dom/server`, so an SSR'd srcDoc mismatches on every open.
  - `removeBlock` sweeps a container's children, and `duplicateBlock` re-mints their ids — otherwise
    deleting a Columns block orphans its contents forever, and duplicating one makes two containers
    share children so editing either edits both.
  - The **Custom HTML block is stripped** (scripts, styles, iframes, handlers, `javascript:`/`data:`).
    Not for the recipient — every serious client sanitises harder — but because it renders in our
    composer and can be read back by an agent. The preview iframe is `sandbox=""` as the other half.
  - **Waypoint emits NO `<head>`** — its output starts `<!DOCTYPE html><html><body>`. Three real
    defects followed and `renderEmailDoc` now injects one: no **viewport meta** let mobile clients
    render a 600px email at desktop width and zoom out; no **charset** risks mojibake; and no
    **`<style>`** meant no media query, so Waypoint's columns (plain `<td>` cells with no stacking
    rule) stayed two cramped columns on a 390px screen. `makeResponsive` tags the cells and headings
    on the rendered HTML — same reasoning as link tracking, there is no document field for a class.
    Gmail's Android app strips `<style>` for some accounts, so the query is an ENHANCEMENT: without
    it you get the side-by-side layout that already worked, not a broken one.
  - **The masthead was MISSING from this template entirely.** The three fixed layouts put the logo in
    their shell; the builder path never had one, so every email built here went out unbranded and the
    preview showed something nobody would recognise as theirs. Logo, or the workspace name in the
    accent colour — never a blank strip. Non-http URLs are refused.
  - **The masthead, footer and `body` all take the document's `backdropColor`.** Waypoint colours only
    its own wrapper div, so the email arrived as three bands: white strip, coloured message, white
    strip.
  - **The composer preview loads REAL branding** (`loadBranding`), not a stand-in. It passed the
    workspace name and no logo with a comment saying the real values apply at send — true, and it
    made the preview useless for the only question anybody asks of it.
  - **Text blocks set `markdown: true`.** Without it Waypoint renders the string into one div and
    every newline collapses to a space — so the editor's own hint ("a blank line starts a new
    paragraph") was FALSE and every multi-paragraph template arrived as a wall of text. It also buys
    bold, italic and links, and a markdown link is still click-tracked because the rewrite happens on
    the rendered HTML rather than on the document. `normalizeDoc` defaults it on for rows written
    before this, so old drafts fix themselves without a migration; an explicit `false` is honoured.
  - **The presets carry real copy and real spacing.** The first set shipped "A heading" / "Write
    something here", which is right for a blank block and wrong for a template: a template's job is
    to show the SHAPE of an email that works. Nine of them now — letter, announcement, product
    update, digest, event, two up, bold, welcome, blank — each with 40px top padding and generous
    gaps, which is the single biggest difference between an email that looks designed and one that
    looks generated.
  - **Per-block styling is behind a `Style` disclosure.** A panel that opens with eight controls is a
    form; one that opens with the text box is an editor, and almost every edit anybody makes to an
    email is to its words.
  - **`DOC_PRESETS` are also the AI's few-shot examples**, same rule as `lib/workspace/templates.ts`.
    The drafter returns a FLAT list and `blocksToDoc` mints the ids: asking a model to cross-reference
    `childrenIds` produces a document that fails its own schema. It can never return `Html`.
  - 0098 itself is nearly one line, and it is the important one: `save_newsletter` silently rewrites
    an unknown template to `'plain'`, so without widening both whitelists a workspace would build an
    email, save, and get a plain one back with no error at all.
- **Newsletters (0070/0071)** are a NATIVE build, not a port. listmonk is **AGPL-3.0** and Mautic
  is **GPL-3.0** — copying either would force this whole product off MIT, so don't "just borrow a
  file" from them. Concepts only.
  - Sending is **at-most-once on purpose**: a delivery moves to `sending` BEFORE the provider call,
    and a stale claim is swept to `failed`, never back to `pending`. A duplicate to a whole list is
    a public incident; a miss is a support question. Don't "fix" this into a retry.
  - `uq_nl_deliveries (newsletter_id, subscriber_id)` is what makes double-sending structurally
    impossible. The batch claim uses `FOR UPDATE SKIP LOCKED` inside a data-modifying CTE —
    `RETURNING ... INTO` there raises on any batch larger than one row.
  - Re-importing a CSV **never** re-enables an unsubscribed address, and never overwrites the
    original consent record.
  - Click links are **HMAC-signed** (`lib/marketing/newsletter-links.ts`). An unsigned tracking
    redirect is an open redirect that lends our domain to phishing.
- **Skills (0068)** are reusable instruction packs on `agents.skill_ids uuid[]`. `suggested_tools`
  is a **hint for the UI, never a grant**: the runner's tool list comes from the agent alone, and
  `skillBlock()` must never touch `allowed`. `/api/skills/import` reads public GitHub SKILL.md
  files and **returns a preview without storing anything** — imported text lands in a system
  prompt, so a human picks what to save.

## Free-data features (no key, no per-call cost)
Same rule as the cost rule above: prefer public/government data + local computation over metered APIs.
- **Company lookup** — PL Biała lista + EU VIES (`/api/company-lookup`). Both keyless.
- **Sanctions screening (0058)** — OFAC SDN + Consolidated CSVs ingested into `sanctions_entities`
  by `/api/sanctions/refresh`, matched with **pg_trgm** in `screen_sanctions`. Deliberately NOT a
  hosted screening API (all of them meter per query *and* need a commercial data licence).
  - `sanctions_normalize()` is IMMUTABLE and transliterates **before** stripping punctuation —
    otherwise "Åcme" screens as "CME". `search_text`/`norm_name`/`norm_aliases` are trigger-derived,
    never written by the ingest route, so normalisation can't drift.
  - The prefilter is `<%` (word_similarity), **not** `%`. Whole-string similarity against a
    name+12-aliases blob is ~0.2, so `%` returned "clear" for an entity's own name.
  - `status:'no_data'` (nothing imported) is never collapsed into `'clear'`.
  - OFAC's host **403s without a User-Agent header** — the single most common silent-ingest failure.
- **Email hygiene** (`lib/marketing/email-hygiene.ts`) — syntax + vendored disposable list + role
  detection + MX/A lookup over `node:dns`, gating `/api/forms/submit`. **Fails OPEN** on DNS
  timeouts, accepts no-MX-but-has-A (RFC 5321 §5.1), and treats a typo suggestion as a question
  ("Use gmail.com" / "Keep what I typed") — a false positive must never lock someone out of a form.
- **Web analytics geo (0062)** — countries/cities/browsers/OS/UTM on the **built-in** pipeline.
  Geo comes from **edge headers only** (`cf-ipcountry`, `x-vercel-ip-*` — see
  `lib/marketing/request-context.ts`); there is no IP-geolocation API call, because every one of
  them meters per lookup. `runbutter.app` is Cloudflare-proxied, so country arrives free; if it
  stays empty, enable Cloudflare's *Add visitor location headers* managed transform.
  `geo_coverage` reports the % of rows that actually have a country — "Unknown" is kept as its own
  bucket rather than dropped, so the country list can't look authoritative when it isn't.
  UA parsing order matters: Edge/Opera/Samsung all claim "Chrome", and iPadOS claims "Macintosh".
- **Web analytics — Umami (0059, optional)** — `docs/umami-deploy.md` + `docs/umami-analytics.md`.
  **Only worth deploying for SESSION metrics** (bounce rate, visit duration, funnels); 0062 already
  covers countries/cities/browsers/OS locally. Umami's DB is the `runbutter-umami-db` Supabase
  project — leave it EMPTY, Umami runs its own Prisma migrations, and use the **session pooler
  (5432)**, never the transaction pooler (6543), or those migrations fail. Chosen over Plausible
  because Umami is **MIT** (Plausible CE is AGPL-3.0) and runs on Postgres + one Node process
  rather than Elixir + ClickHouse. The built-in `site_events` pipeline is **NOT removed**: it
  serves any site without `sites.umami_website_id`, keeps its history, and the swap is per-site
  and reversible. The Umami credential is instance-wide, so it stays server-side and
  `/api/analytics/*` re-checks workspace membership in Postgres before every call.
- **IBAN validation** (`lib/finance/iban.ts`) — ISO 13616 mod-97 + length table, entirely local.
- **Company logos** (`lib/crm/logo.ts`) — favicon endpoints keyed off the `domain` we already store,
  initials fallback via `CompanyLogo`.
- **QR codes** (`/qr`, `lib/qr/render.ts`) — `qrcode-generator` (MIT) does the Reed-Solomon and
  masking; the DRAWING is ours, because the library emits a fixed-size table that neither prints nor
  recolours. In the browser, like `/pdf`: a QR is usually a private link.
  - **The library defaults to ISO-8859-1.** "Zażółć gęślą jaźń" produced a code a reader could FIND
    and then decoded to an EMPTY STRING. Fixed by `stringToBytes = TextEncoder` at module load —
    **not** `stringToBytesFuncs['UTF-8']`, which exists on the CommonJS export and not on the ESM one
    a browser bundle gets, so reaching for it throws at load and takes the page down. `tsc` and
    `next build` passed every broken version; only decoding the output caught any of it.
  - **Every visual choice here is measured by decoding, never reasoned about.** Dot radius 0.42 never
    scanned, 0.46 scanned at 320px and failed at 640px, 0.5 (touching circles) scanned at both. An
    inset on rounded modules decoded at 480px and failed at 1036px, so modules are full-bleed.
    Scaling 37 modules to exactly 1024px gives 27.68px each and made dots undecodable at EVERY
    correction level — `qrPng` uses whole pixels per module with a floor of 12.
  - **Finder patterns are drawn as whole shapes**, never as styled modules: a reader locates a code by
    their 1:1:3:1:1 ratio before it decodes anything, and rounding each module softens exactly that.
  - **`qrScans()` exists because no static rule was true.** Dots are data-dependent — one payload
    decodes at M, the next needs Q. So the page decodes what it is showing with jsQR (a strict
    reference decoder; phones are more forgiving, so a pass is a strong guarantee and a fail reads as
    "marginal"). **That check is what makes offering a logo defensible** — the alternative fails at
    the printer, after five hundred flyers.
  - A logo clears 6% of the AREA and those modules are **removed, not covered** — painting over them
    leaves both the data and the logo in the same square for any renderer that ignores z-order.
    Capped at 12%. `logoHref` accepts a `data:image/(png|jpeg|webp)` URI ONLY: a remote href in an
    exported SVG breaks when the signed URL expires and turns every copy into a beacon.
    `imageToDataUri` re-encodes through a canvas, so an SVG logo becomes pixels and the workspace
    branding mark works without shipping somebody else's SVG. The image is drawn strictly INSIDE the
    cleared box, which is why the scan check can ignore it and still be honest, and `qrPng`
    composites it in a second draw — smoothing off for the code, on for the logo.
- **PDF tools** (`/pdf`, `lib/pdf/toolkit.ts` + `lib/pdf/convert.ts`) — merge/split/extract/delete/
  rotate/watermark/images→PDF on `pdf-lib`, plus **PDF→images and PDF→Markdown** on the already-
  installed `pdfjs-dist`. All **in the browser**, so files never upload.
  - Both converters **compose the selection first**, so the output matches the thumbnails —
    reordering, rotation and deletions included — instead of re-implementing the ordering rules.
  - `pdfToMarkdown` infers headings from font size against the **median** (a mean is dragged up by
    one title), paragraphs from line gaps, and reading order from position. It does **NOT** recover
    tables — those are spatial, and reconstructing them is what `lib/pdf/inspect.ts` does with a
    native library server-side. Pages with no text layer are **named** in the result, never silently
    dropped.
  - **Compression is still not offered.** pdf-lib restructures documents but does not re-encode
    streams, so the only "compression" it could do is rasterising pages to JPEG — which shrinks the
    file by destroying the text layer. A smaller PDF that can no longer be searched or copied from
    is not the thing anybody asked for.
- **Spreadsheet feed (0078)** — `GET /api/v1/records?object=…&format=csv&key=hb_…` + the
  **Connect to Excel** panel in Settings → Integrations. Excel's "Get Data → From Web" can't send an
  Authorization header from its dialog, so the key rides in the query string, bounded by two rules:
  a **query-string key must be scope `read`** (else 401), and a **query-string key can never write**
  (403 on POST) *whatever* its scope — the transport is untrusted, not just the credential. The same
  scope is enforced on `/api/mcp`, or a read key could simply write there instead. CSV, not JSON,
  because Power Query turns JSON into a table only after several steps most people never find; it
  carries a **UTF-8 BOM** (else Excel/Windows mangles non-ASCII names) and CRLF, and columns are the
  **union of keys in first-seen order** — `Object.keys(rows[0])` silently truncates the sheet when a
  later JSONB row carries a field the first one omitted.
- **Two-way Excel sync (0079)** — `lib/excel/{graph,sync}.ts`, the **Two-way Excel sync** panel, and
  `MS_CLIENT_ID`/`MS_CLIENT_SECRET`. Complements 0078 rather than replacing it: the feed is for
  people who want data in a sheet, this is for teams whose sheet IS the working surface. `GET
  /api/excel/sync` with `CRON_SECRET` sweeps; "Sync now" runs one link as the signed-in member.
  - **The conflict rule is the feature, and it lives only in `syncLink()`.** Graph exposes no
    per-cell timestamps, so a three-way merge is unavailable at any price. Inbound runs FIRST (a
    person editing a cell is the latest intent), then outbound rewrites the sheet from the DB.
  - **A row deleted in Excel NEVER deletes the record.** A filter, a sort that pushed rows out of
    the table range, and a cleared row are indistinguishable from a deletion over the API. Don't
    "finish" this into a two-way delete. A stale id in the sheet is likewise never resurrected.
  - Reads/writes go through a real Excel **table**, not a range, so a user's own sorting, filtering
    and extra columns survive; those extra columns are ignored on the way in, never sent.
  - `sameValue()` exists because Excel round-trips are lossy — a `'12345'` zip returns as the number
    `12345`. Comparing raw would mark every row edited and rewrite the whole DB on every sync.
  - Tokens are **sealed at rest** (`lib/crypto/secrets.ts`), unlike the older `integration_tokens`
    rows: a `Files.ReadWrite` grant opens every workbook that person can open.
  - `claim_excel_links`, `record_excel_sync` and `set_excel_table_name` are **service_role only** and
    deliberately absent from `/api/rpc`'s ALLOWED — a client that could write `last_status` could
    hide a failing sync.
- **Files that become data (0065)** — `docs/file-extraction.md`. `/files` uploads to a **private**
  bucket, extracts text, and indexes it with Postgres FTS *in the same database as the ledger*, which
  is the entire pitch: "which contracts auto-renew, for clients who owe us money" is one join.
  - **Never use `pdf-parse`.** It bundles pdf.js 1.10, which throws `Invalid PDF structure` on any PDF
    with **object streams** — the default for pdf-lib and for current Word/Pages/Acrobat. Use
    **`lib/pdf/server-text.ts`** (`pdfjs-dist`, already a dep). `lib/extract-text.ts` was switched over
    for the same reason: modern PDF CVs were being stored with empty `resume_raw_text`. The package
    was finally **uninstalled** in the 2026-08 audit — it was still in `dependencies`, imported by
    nothing, and the Files screen was crediting it in the UI.
  - **`lib/pdf/inspect.ts` (`@firecrawl/pdf-inspector`, MIT) sits BESIDE pdfjs, never replacing it.**
    It answers the two questions pdfjs cannot: WHICH pages are scans, and what the tables were.
    - The old scan test was characters-per-page across the whole document, and an average cannot see
      inside itself — a text page plus a scanned signature page measured 216 chars/page and passed as
      fully indexed, so the scanned page was missing from search with nothing saying so. `Mixed` now
      indexes the text pages AND names the ones that need OCR.
    - Markdown (tables intact) is kept only when it carries **≥98% of the letters and digits** pdfjs
      found. Two parsers on one file: markdown that quietly dropped half a page would be a worse index
      than the flat text it replaced, invisibly.
    - Every function returns **null rather than throwing**, so a missing binary or a corrupt file falls
      back to exactly the previous behaviour. It is a native addon: it must stay in
      `serverComponentsExternalPackages` AND in `outputFileTracingIncludes`, or the Docker image ships
      without it and degrades only in production.
  - **`extract_error` is shown in the UI** (under the file name). It was recorded from the start and
    displayed nowhere, so "No text" appeared with the reason sitting in the database.
  - OCR for scans is **opt-in, self-hosted MinerU** (`MINERU_URL`), never a metered OCR API. MinerU's
    licence **requires** the credit rendered on the Files screen — keep it.
  - `extract_status='skipped'` is an honest answer with a reason, never collapsed into success; the
    `search_files` agent tool warns when nothing is indexed so an agent can't report a clause absent
    from a file it never read.
  - `search_files` uses the **`simple`** tsvector config (PL/DE/EN in one workspace) and returns
    `ts_headline` snippets delimited with `«»` — rendered as React nodes, never as HTML.

## Verifying changes
- `npx tsc --noEmit` for types; **`npm run build` is the definitive check** (it's what Render runs).
  In a fresh cloud clone run `npm ci` first, and note the build needs a **well-formed**
  `NEXT_PUBLIC_PRIVY_APP_ID` or every page fails to prerender.
- SQL migrations can be checked for real: `initdb`/`pg_ctl` as the `postgres` user (PG 16 is installed),
  then `DATABASE_URL=… npm run migrate` and exercise the RPCs. **Don't build while the dev server is
  running** — it clobbers `.next`.
- **The audit that finds silent breakage:** build that database, then compare every `rpc('name', {args})`
  call site in the repo against `pg_proc` by name AND argument name. Four defects came out of one run —
  two report sections passing an argument their function does not take, a browser call missing from the
  `/api/rpc` allowlist, and a whole route that did not exist. All four failed *closed*, so nothing ever
  reported them. Worth re-running after any migration that changes a signature.
  - **Re-run 2026-08-14 against PRODUCTION through the Supabase connector** (which works from a cloud
    session even though the sandbox cannot reach `supabase.co` over the network — the connector is not
    the sandbox's network). 321 distinct callsites, four more defects, all failing closed: the anon
    grants, the missing webhooks feature, `pollRun`'s extra argument. **Do it in SQL, not in JS** — emit
    the callsites as a `VALUES` list and let Postgres do the `<@` diff against `pg_proc`. Pulling the
    whole catalogue back to compare locally costs far more context and risks transcription errors.
  - **`npm run check:grants`** is the other half and is a CI gate: no SECURITY DEFINER function may be
    anon/authenticated-callable unless it is on the `keep_public` allowlist, which the script **parses
    out of the newest revoke migration** rather than keeping a second copy of.
- **Calling every function (2026-11) finds what the callsite audit cannot.** plpgsql does not plan
  a body at CREATE, so a function naming a column that does not exist applies, passes CI from
  empty, matches every callsite by name and argument — and raises the first time it runs. Build the
  database, then call EVERY public function once inside a rolled-back transaction with plausible
  arguments and keep only schema errors (42703 undefined column, 42P01 undefined table, 42883…).
  The first run over 545 functions found three, all live in production: `hr_analytics_data` read
  `positions.status` (it is `is_active`), `cal_log_meeting` ordered by `candidates.created_at` (it is
  `applied_at` — the 0107 mistake again), `due_invoice_reminders` joined the HR `companies` table
  instead of `organizations`. 0139 fixes all three. Functions that return early on a placeholder id
  are not fully exercised, so a clean run is a floor, not a proof.
- **A `useCallback` memoised without `user` keeps the first render's `user` — which is null,
  because Privy is not ready then.** The position editor did this and every edit opened on "Failed
  to load position data". `react-hooks/exhaustive-deps` warned about it; treat that warning as a bug
  report whenever the missing dependency is `user`.
- **`npm run check:routes`** (CI, after the build) starts the built app and requests every NAV href,
  every tab and the public pages with a dummy `privy-token` cookie — without the cookie the
  middleware 307s every app route and a missing page hides behind the redirect. It exists because
  `/insights` was "shipped" for two months with no page while types and build passed.
- **CI runs the migrations from empty on every push**, twice (idempotency), and fails on a stale
  `supabase/schema.sql`. A green CI means the schema applies to a stranger's database, which is the
  thing nobody tests by hand twice.
- Most UI sits behind Privy login, which the preview can't do. What works: drop a temporary page under
  `app/`, render the **real component** with mock props, check computed styles, then delete it.
- **To test a theme, set `localStorage['hb-theme']` and reload** — toggling the `.dark` class live races
  `useThemeSync()` and returns mixed readings.

## Where this left off (read this first)
**Latest session (2026-08-14) had a WORKING SUPABASE CONNECTOR and used it to run the audit this
file recommends — every `rpc()` callsite in the repo checked against production's `pg_proc` by name
AND argument name, 321 distinct callsites. Four defects, all failing closed, none of them visible:**
1. **69 SECURITY DEFINER functions were anon-callable on production** — 0046's hole, re-opened by
   every migration after it. **0105 sweeps it and `npm run check:grants` is now a CI gate.** Three of
   the 69 (`builtin_extras_write/add/addmany`) take no `p_privy` and authorise nothing, so they were
   cross-tenant read/write primitives gated only by uuid unguessability. See the grant convention
   under Migration conventions.
2. **The webhooks feature never existed on production.** `webhook_endpoints` and its three RPCs live
   only in `supabase/legacy/`, which `migrate.mjs` runs **only on an empty database** — and
   production never was. Settings → Integrations discarded the error and rendered an empty list, so
   it read as "no integrations" rather than "this is broken". **0106** adds them, using
   `hr_company_id()` instead of the legacy file's unordered `LIMIT 1`.
3. **The Copilot's live step polling never worked.** `pollRun` passed `p_workspace` to
   `get_agent_run`, which does not take it; PostgREST matches by argument NAME, so every poll was a
   `PGRST202` and the panel sat blank until the whole turn finished. Fixed.
4. `0103` and `0104` were **already applied** — the previous handoff was wrong about that, which is
   why the rule is to probe `pg_proc` rather than believe a note.

Last session shipped the Copilot and the whole cost layer. What is DONE and needs nothing:
Copilot (0102) with per-person threads, suggest/auto per conversation, inline approvals and live
steps · **45 agent tools** (was 26 — docs, deals, chat, posts, candidates, subscribers, newsletters
and skills are all writable; agents and automations deliberately are not) · AI usage across every
feature (0101) with per-agent and per-model dollars · 40 models priced · nine providers · the flat
skills builder with zip import · `/ai-cost`, a public free tool · runway on the dashboard.

**Shipped after that audit, same session — all on main, CI green, mirrored:**
- **Board + calendar for EVERY object** (`lib/crm/views.ts`, `RecordBoard`, `RecordCalendar`). The
  kanban, calendar and timeline that existed were welded to `pipeline_records`, social posts and the
  projects roadmap; nothing else in the product had a second view. Built on `ObjectDef`, so custom
  objects get both free. Board columns are declared options ∪ present values ∪ "No value" — **no
  record may ever be hidden**, which is what makes it trustworthy. Dragging is a one-key partial
  update, safe only because of 0088.
- **`/insights` — the chart builder** (`lib/insights/*`, `InsightChart`), opened from a Copilot chart;
  see "The Copilot cleanup". A chart is a validated SPEC and the arithmetic runs over `list_records`;
  every part of the query is a dropdown, so it works with **no AI key at all**.
- **A failed read no longer looks like an empty one.** 34 call sites did `const { data } = await
  rpc(…)`; instead of 20 files of churn, a failed READ announces itself and the shell says so
  (`LoadErrorBanner`, both shells). `{ quiet: true }` opts out for reads that already degrade on
  purpose — use it sparingly, the test is "if this never succeeds, does the screen still tell the
  truth?"
- **It earned itself within a day**: the banner exposed `get_nav_activity` raising `column
  "created_at" does not exist` since **0039** — `candidates` has `applied_at`, never `created_at`,
  on a fresh install as much as on production. Two layers of politeness hid it (plpgsql does not plan
  a body at creation, and `loadNavActivity` swallows its own error), so the symptom was an ABSENCE:
  the nav badge counts had never once appeared. **0107** fixes it.

**Shipped this session (0125, 0126 — both PENDING on production):**
- **The design spec (0125)** — `Marketing → Design`, and free/public at **`/brand`**.
  `lib/design/*` is pure (zero network, no Node APIs), so both pages render ONE
  `components/design/DesignStudio`; the signed-in one adds saving and publishing to agents.
  - **A brand spec is TWO layers and almost every hand-written DESIGN.md is only the second.**
    Deterministic (hex, fonts, scale — a model must never guess these) and judgement (what each
    colour is FOR, voice, the never-list). The exported file puts the values in a fenced JSON block
    to be lifted verbatim, prose underneath. That is why a spec derived from a PDF alone "needs
    tinkering" — it is all layer one, re-derived differently on every run.
  - **Colours come from the MODAL EXACT PIXEL, canvas smoothing OFF.** Quantising is the textbook
    approach and shifts a flat brand colour by up to eight per channel; buckets only GROUP and each
    reports its most common exact member. An SVG is read as TEXT first — `fill="#0A2540"` is what
    the designer typed. **Pantone and CMYK are NAMED, never converted** (no free lookup;
    device-dependent) and fonts come from a WHITELIST, because an invented font name in a file whose
    purpose is to be believed literally is worse than none.
  - Four generated files, four readers, one source: `DESIGN.md`, `design.json`, `tokens.css`,
    `tailwind.tokens.js`. Plus an Agent Plugins 1.0 zip — a design spec is a SKILL, not a new file
    type, because the spec defines one place instructions live and `check:plugin` gates that shape.
  - `get_design` is a READ-only agent tool and answers a missing spec with a WARNING, never `{}` —
    a model handed an empty object reads it as "this brand has no rules".
  - **`normalizeTokens` had to move out of `lib/design/store.ts` into `tokens.ts`**: store imports
    `lib/rpc` → supabase-js, so the public page whose whole pitch is "talks to no server" shipped the
    database client. 604 kB → 122 kB. Watch for this whenever a `use client` lib is shared with a
    marketing route.
- **The remaining plan limits (0126)** — see item 2 below.
- **The public style library (0127)** — publish a spec from the studio; it lands at
  `/brand/library` and `/brand/style/<slug>`.
  - **The published row is a frozen SNAPSHOT of the tokens, never a pointer to
    `workspaces.design_tokens`, and must not become one.** Editing a draft must not rewrite a page
    strangers bookmarked, and a public route reading a tenant's live row is one scoping bug from
    serving an unlaunched brand. Same call the shareable-dashboards design makes.
  - Reads are **server components using the service role**, so NOTHING was added to `keep_public` —
    fewer anon-reachable DEFINER functions is strictly better, and 0105 exists because that list
    grew by accident for sixty migrations. Only the three WRITE/own-list functions are in
    `/api/rpc`'s ALLOWED.
  - `/brand/style/<slug>` resolves a **built-in FIRST, the library second**, and
    `reserved_design_slug` refuses the six names at publish time — the ordering is the safety
    property, exactly as with custom objects in the CRUD monolith.
  - Publishing needs an account and is capped at 10/workspace: that IS the moderation. `author_url`
    is the only field that becomes a link, so it is http/https-only in SQL and `rel="nofollow ugc"`
    on the page.
  - A library outage renders an **empty state, never a 500** — `listPublishedStyles` returns `[]` on
    any failure and the page says nobody has published one yet.
  - **A SQL-language function body is validated at CREATE**, so `design_slugify` had to be defined
    *after* the `unaccent_or_self` helper it calls; the first ordering rolled the whole migration
    back.

**The three things to pick up, in order:**
1. **Investor update.** A newsletter template that pulls runway, revenue trend and pipeline movement,
   drafted by the copilot from real numbers rather than a blank page, reviewed before it sends. It is
   the monthly chore every founder hates and the one feature people tell each other about. The
   primitives all exist — this is assembly, not new machinery.
2. ~~**Plan enforcement**~~ — **done. 0108 did `maxRecords`; 0126 did the other five** (seats,
   positions, candidates, automations, e-signatures per month) plus the hole in the first: deals and
   orders were records nobody counted, because both have dedicated RPCs rather than a branch of
   `create_record`, which is where the guard sits. **A limit enforced in ONE function is enforced
   only for the paths that go through it** — check every writer when adding one. Settings → Plans
   draws the usage from `get_plan_usage`, the SAME function the enforcement reads.
   **`audit_log` is still sold on Enterprise with no table behind it.** That is what remains here.
3. **Shareable dashboards** (the Dune-style ask). The architecture decision is settled and is the
   whole feature: **publish a frozen SNAPSHOT, never a live query.** A link that runs a query means
   any bug in that path is a tenant-wide breach; a link that serves a stored JSON blob computed at
   publish time has a blast radius of exactly what was published. Plus: 128-bit unguessable token,
   revocable, no drill-down or re-query on the public view, `noindex`, and a full preview of every
   row and number BEFORE publishing — most leaks are somebody not realising "revenue by client"
   names the clients.

## Owner actions outstanding (not code — things only the owner can do)
These are the difference between "shipped" and "working", and every one of them
is currently blocking something visible. Ask before assuming any is done.
- ~~Run 0140~~ — run by the owner 2026-12.
- **Run 0141 and 0142** (applicant links; currencies), then pick the reporting currency on Finance.
- **Stripe webhook: add `customer.subscription.updated` and `customer.subscription.deleted`**, and turn
  on the Customer portal, or a cancelled plan stays active. Steps in `docs/going-live.md`.
- **Run 0139** (fixes three functions that are BROKEN IN PRODUCTION today: HR → Analytics,
  Cal.com booking webhooks, overdue-invoice reminders — see "Calling every function" below).
- **Run 0135–0138** (booking pages, time & leave, receipts, surveys) — `npm run migrate`; book one
  meeting, pick the country's holidays on Time off, scan one receipt, send yourself one survey.
- ~~Run 0125–0134~~ — **all applied, probed in `pg_proc` 2026-10-14.** Still to do by hand:
  connect a Google Places key on Find leads for live Google results (optional — the free source
  needs nothing), and optionally a free **`CEIDG_API_TOKEN`** so sole traders fill in too.
- ~~Run migrations 0103–0107~~ — **ALL APPLIED AND VERIFIED against production (2026-08-14)**, by
  probing `pg_proc` rather than believing a report: 0 anon-callable DEFINER functions (was 69),
  `service_role` still holds the CRUD monolith so `/api/rpc` is unaffected, `builtin_extras_write`
  closed, `webhook_endpoints` + its three RPCs present, `get_nav_activity` on `applied_at` and
  returning a row.
- ~~Set `PUBLIC_REPO_TOKEN`~~ — **already set.** The mirror ran on the 2026-08-14 push and really
  pushed (`0d24c32..3bd28a8` to `RunButter/runbutter`); the workflow log was read rather than the
  green tick trusted, because it reports success when it SKIPS too.
  ⚠️ Noticed while reading it: the public repo has a "changes must be made through a pull request"
  rule and the mirror token **bypasses it on every push** (`remote: Bypassed rule violations`). That
  protection is decorative while the mirror exists — decide deliberately whether to drop the rule or
  scope the token.
- **Re-authorize the MCP connector.** The token expired mid-session, so the 45 agent tools have been
  verified against SQL — every RPC exists and accepts its arguments — and **never against a real
  conversation on a real workspace**. That is the largest remaining unknown in the copilot, and it
  cannot be closed from a sandbox that cannot reach supabase.co.
- **`npm run publish:oss` once more**, then set **`PUBLIC_REPO_TOKEN`** in
  `CasperCrypto/hirebtr` → Settings → Secrets → Actions, and mirroring becomes automatic
  (`.github/workflows/mirror.yml`, steps in `docs/going-live.md`).
- **`npm publish`** `packages/create-runbutter` — the README's `npx create-runbutter` 404s until then.
- **`POST /api/sanctions/refresh`** once, or screening answers `no_data` forever.
- **Cron jobs**: newsletters, sequences, posts, agents (`x-cron-secret: <service-role key>`);
  finance reminders and the Excel sweep (`CRON_SECRET`). Nothing sends or syncs without them.
- **Publish a GitHub release**, or Settings → Updates stays blank.
- ~~Merge the Dependabot PRs~~ — done on this repo (2026-08). #24/#25/#26 applied and closed, #27
  closed as unmergeable; see the CI section for what was held back and why. Two follow-ups remain,
  each its own branch: **Tiptap v2→v3** (all eight packages plus `tiptap-markdown`) and
  **`@privy-io/react-auth` ≥ 3.36** (needs the `@farcaster/mini-app-solana` resolution sorted). The
  **Stripe major** still needs a look at the API version pinned in `lib/billing/stripe.ts`.

## Commits
**This file IS committed** so cloud/web sessions (which clone from GitHub and never see local files)
start with context. Keep it accurate; it is the first thing every session reads.
**Before publishing history, scan it** — `git log --all --diff-filter=A --name-only` for `.env`-shaped
files and a `git grep` for key-shaped strings across `git rev-list --all`. Done 2026-08 over all 147
commits: clean, no `.env` ever committed. Publishing a repo publishes every commit, and a key deleted
in commit 40 is still readable in commit 12.
Exclude `tsconfig.tsbuildinfo`, `.claude/`, `HANDOFF.md`. Exclude `package-lock.json`
**except when dependencies changed** — then it MUST be committed, or Render's `npm ci` fails and the old
build keeps serving (this silently blocked two deploys). End commit bodies with the `Co-Authored-By`
trailer. Standing rule: **commit + push after every finished task, don't ask.**

### Two repos, one set of commits
- **`CasperCrypto/hirebtr` is the working repo.** Render deploys from it, cloud sessions clone it,
  every commit lands here first. **`RunButter/runbutter` is the same code, published.**
- There is **no second set of commits**. The public repo is a copy of `main` — you never "commit to
  the org", you push the commits you already made to a second remote. `npm run publish:oss` does it
  (adds the `public` remote on first use, pushes `origin` first so the public copy can never be
  ahead of what Render is serving, and **refuses a non-fast-forward** — force-pushing a public repo
  rewrites history under everyone who cloned or forked it).
- **`"Already up to date"` is not evidence that you are up to date.** An old local clone had
  `origin` = `CasperCrypto/talent-insight` (the stale mirror), so `git pull` reported success while
  sitting ~100 commits behind, and publishing from it would have pushed months-old code to the
  public repo. `publish:oss` therefore **refuses to run unless `origin` is `CasperCrypto/hirebtr`**,
  and prints the URL it actually found. The scripts are **Node, never bash** — this is run from
  PowerShell, where a `.sh` is not executable and `bash` is on PATH only if Git for Windows was
  installed with that option.
- A cloud session can only reach the repo it was started from: `add_repo` refuses cross-owner adds,
  so a session on `CasperCrypto/hirebtr` **cannot push to `RunButter/runbutter`**. Publishing is a
  one-command local step, by design of the sandbox rather than by choice.
- **`.github/workflows/mirror.yml` automates it** once `PUBLIC_REPO_TOKEN` is set (see
  `docs/going-live.md`), so nobody has to open a terminal. **The token needs BOTH Contents and
  Workflows write** (classic: `repo` + `workflow`) — GitHub refuses any PAT that touches
  `.github/workflows/` without it, so the mirror works until the first commit that changes CI and
  then fails on that commit only. The checkout step also needs `persist-credentials: false`, or
  checkout's own `http.extraheader` overrides the token and the push goes out as
  `github-actions[bot]`, which has no access to another org. It **refuses to push when the public repo
  is ahead** — which happens the first time a contributor's PR merges there, and force-pushing would
  delete their merged work while reporting success.
- **THE MIRROR IS A BRIDGE AND IT EXPIRES.** It is one-way, so it is safe only while contributions
  arrive through this repo. The moment PRs land on `RunButter/runbutter`, two repos stop being
  tenable: move cloud sessions to the org repo, archive this one, and delete `mirror.yml`,
  `publish:oss` and this whole section.
- **The sandbox working tree sometimes rolls back to an old commit mid-session** (seen repeatedly,
  always to the same commit). Pushed work is safe; recover with
  `git fetch origin <branch> && git reset --hard origin/<branch>`, then `npm install` and recreate
  `.env.local`. Symptom: `scripts/` suddenly holds one file and `npm run migrate` "does not exist".

## Known open issues
1. **Billing needs `STRIPE_WEBHOOK_SECRET` to be a real signing secret.** With a placeholder,
   checkout completes at Stripe and the plan never upgrades, silently — the webhook is the only
   thing that writes the new plan. Test and live mode have DIFFERENT signing secrets.
   Three more things learned the hard way, all in `docs/going-live.md`:
   - **Never construct an SDK client at module scope.** `new Stripe(undefined)` throws, Next
     evaluates route modules while collecting page data, and an instance with no Stripe key could
     not BUILD. `lib/billing/stripe.ts` resolves per request and returns null; callers answer 503.
     The Dockerfile used to pass a fake key to get past it, which hid the bug from us and left it
     in place for everyone else.
   - **Price ids are `NEXT_PUBLIC_STRIPE_TEAM_PRICE_ID` / `..._BUSINESS_...`** (old
     `STARTER`/`PRO` names still read as a fallback). `NEXT_PUBLIC_*` is inlined at build time, so
     changing one is a redeploy. A `prod_…` id where a `price_…` belongs is caught with a message
     that says which is which.
   - **The webhook derives the plan from the PRICE id first**, then `metadata.plan`, then the
     CHEAPEST paid tier, never the most expensive.
2. ~~Onboarding provisioning is fragile~~ — **fixed by 0076.** `ensure_workspace()` creates company +
   membership + template + `accounts` row in ONE transaction behind a verified Privy token
   (`/api/onboarding/provision`), so it cannot half-succeed and leave someone with no workspace. It is
   also idempotent, so a double-submitted form no longer makes two companies.
3. ~~Automations dispatcher needs a cron~~ — **the built-in scheduler (2026-10) runs it** on any
   long-lived server; only Vercel still needs the cron. That line also claimed event triggers "fire
   instantly", which was true only for REST writes and webhooks — see the 0132 section.
4. **No cognitive test exists** — `cognitive_score`/`cognitive_data` are stored null and hidden in the UI.
   Market "skills + Big-5", never "cognitive/IQ".
5. ~~RLS open on the legacy ATS tables~~ — **fixed by 0076 + 0077.** `company_users` was
   anon-WRITABLE and `hr_company_id()` resolved from it alone, so a forged row read another
   tenant's candidates, CVs and assessment results. 0076 hardens the resolver to cross-check
   `accounts` (so the bypass dies even with the policies open) and moves provisioning server-side;
   0077 drops the policies. **0077 must run only AFTER the app carrying 0076's client changes is
   deployed** — it is the point of no return, and running it early breaks login and registration.
   0076 also fixes a latent bug it exposed: `redeem_invite` never created an `accounts` row, so
   every invited member would have been locked out by the hardening.

## Plan matrix (`lib/plans.ts` is the source of truth)
This section was stale for a long time — it still described the ATS-era
Starter $99 / Professional $299 tiers, which no longer exist in code. The real
tiers are **per seat**, priced for a whole-company tool rather than a recruiter
seat, and the landing page renders them straight from `lib/plans.ts`:

| Plan | Price | Seats | Records | Positions | Candidates | Automations | E-sign/mo |
|---|---|---|---|---|---|---|---|
| Free | $0 | 2 | 500 | 1 | 25 | 0 | 0 |
| Team | $8/seat | ∞ | 25,000 | 10 | 1,000 | 20 | 10 |
| Business | $33/seat | ∞ | ∞ | ∞ | ∞ | ∞ | ∞ |
| Enterprise | Custom | ∞ | ∞ | ∞ | ∞ | ∞ | ∞ |

Team adds automations, e-signatures, forms and short links; Business adds AI
agents, the REST API + MCP, attribution and scheduled reports; Enterprise adds
SSO/SAML and the audit log — **neither exists yet, nor HRIS export**, so all three are labelled
"on the roadmap" in `FEATURE_LABELS` and on the landing page. Drop the suffix in the commit that
ships each. Test with `UPDATE companies SET plan='business' WHERE …`.
**Don't restate these numbers anywhere else** — that is how this drifted. The
landing page reads `PLANS`; anything new should too.

## Env vars
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
**`NEXT_PUBLIC_PRIVY_APP_ID`** (login breaks without it — no hardcoded fallback), `RESEND_API_KEY`,
Stripe + Google keys. `SECRETS_MASTER_KEY` is optional (falls back to a key derived from the service-role key).
**`.env.example` is the full list and says what breaks without each one** — it was 17 vars short and
is now complete (verified by diffing `process.env` usage against it). The ones most often missed:
`NEXT_PUBLIC_SITE_URL` (every unsubscribe and tracking link points at the wrong host without it),
`CRON_SECRET` (the reminder and Excel sweeps refuse to run — an unauthenticated endpoint that mails
customers or writes into workbooks is not a safe default), `RESEND_WEBHOOK_SECRET`, and
`MS_CLIENT_ID`/`MS_CLIENT_SECRET` for the Excel sync.
**The two cron secrets are NOT interchangeable:** automations/newsletters/sequences authenticate with
`x-cron-secret: <service-role key>`; finance reminders and `/api/excel/sync` use `CRON_SECRET`.

-- ============================================================================
-- RunButter — 0142_currency.sql
--
-- 0121 gave money a currency and converted the KPIs. Everything around it was
-- left behind, in four ways, all of them silent:
--
--  * Nothing could SET a currency. Invoices, expenses, deals and orders were
--    all written as USD whatever the company used: create/update_record ignored
--    the key, and base_currency had an RPC no screen called.
--  * list/get_record did not return it, so every table printed a dollar sign.
--  * get_finance_analytics (Home, Finance), the bank ledger totals and the cash
--    forecast still added PLN to EUR to USD, one to one.
--  * A bank balance total did the same in the browser.
--
-- Changing the reporting currency has a trap of its own: a company that has been
-- typing zloty into a product that stamped USD would have every old invoice
-- CONVERTED, four times too big. So set_workspace_currency asks whether existing
-- amounts were really in the new currency and, if so, corrects the label.
-- ============================================================================

-- A currency to store: the one given, else the workspace's own. A code that is
-- not three letters is refused, never swapped for a default nobody chose.
create or replace function workspace_currency(p_workspace uuid, p_given text)
returns text language plpgsql stable security definer set search_path = public as $$
declare v text := upper(btrim(coalesce(p_given, '')));
begin
  if v = '' then
    return coalesce((select base_currency from workspaces where id = p_workspace), 'USD');
  end if;
  if v !~ '^[A-Z]{3}$' then raise exception 'INVALID_CURRENCY'; end if;
  return v;
end $$;
revoke all on function workspace_currency(uuid, text) from public, anon, authenticated;
grant execute on function workspace_currency(uuid, text) to service_role;

/*
 * Change the reporting currency. p_relabel = true means "the amounts already
 * here were in the new currency all along": every row labelled with the OLD
 * reporting currency gets the new label and keeps its number. Rows in any other
 * currency were labelled deliberately and are never touched.
 */
create or replace function set_workspace_currency(p_privy text, p_workspace uuid, p_currency text, p_relabel boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v text := upper(btrim(coalesce(p_currency, ''))); v_old text; n int := 0; k int; t text;
begin
  if not exists (select 1 from accounts a where a.privy_user_id = p_privy and a.workspace_id = p_workspace
                    and coalesce(a.role, 'member') in ('owner', 'admin')) then
    raise exception 'NOT_ALLOWED';
  end if;
  if v !~ '^[A-Z]{3}$' then raise exception 'INVALID_CURRENCY'; end if;
  select coalesce(base_currency, 'USD') into v_old from workspaces where id = p_workspace for update;
  if v_old is distinct from v and coalesce(p_relabel, false) then
    -- Bookkeeping, not an event: no "an invoice changed" automation per row.
    perform set_config('app.automation_depth', '1', true);
    foreach t in array array['invoices','expenses','transactions','bank_accounts','pipeline_records','orders'] loop
      -- Table names come from the literal list above; values are parameters.
      execute format('update %I set currency = $1 where workspace_id = $2 and upper(coalesce(currency, $3)) = upper($3)', t)
        using v, p_workspace, v_old;
      get diagnostics k = row_count; n := n + k;
    end loop;
  end if;
  update workspaces set base_currency = v where id = p_workspace;
  return jsonb_build_object('currency', v, 'relabelled', n);
end $$;
revoke all on function set_workspace_currency(text, uuid, text, boolean) from public, anon, authenticated;
grant execute on function set_workspace_currency(text, uuid, text, boolean) to service_role;

-- ── Redefined in full. Extend THESE definitions from here on. ───────────────

CREATE OR REPLACE FUNCTION public.list_records(p_privy text, p_workspace uuid, p_object text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_obj uuid;
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;

  if p_object = 'people' then
    return builtin_extras_addmany(p_workspace, p_object, coalesce((select jsonb_agg(jsonb_build_object(
      'id', pe.id, 'name', trim(coalesce(pe.first_name,'')||' '||coalesce(pe.last_name,'')),
      'title', pe.title, 'company', co.name, 'email', pe.email, 'source', pe.source,
      'synergy', (select ps.overall from psychometrics ps where ps.person_id=pe.id order by ps.assessed_at desc limit 1)
    ) order by pe.created_at desc)
    from people pe left join organizations co on co.id = pe.primary_company_id
    where pe.workspace_id=p_workspace), '[]'::jsonb));

  elsif p_object in ('companies','organizations') then
    return builtin_extras_addmany(p_workspace, p_object, coalesce((select jsonb_agg(jsonb_build_object(
      'id', o.id, 'name', o.name, 'domain', o.domain, 'industry', o.industry, 'employee_count', o.employee_count,
      'tax_id', o.tax_id, 'address', o.address, 'country', o.country,
      'phone', o.phone, 'email', o.email, 'website', o.website,
      'regon', o.regon, 'krs', o.krs, 'bank_account', o.bank_account
    ) order by o.created_at desc) from organizations o where o.workspace_id=p_workspace), '[]'::jsonb));

  elsif p_object = 'invoices' then
    return builtin_extras_addmany(p_workspace, p_object, coalesce((select jsonb_agg(jsonb_build_object(
      'id', i.id, 'number', i.number, 'company', o.name, 'kind', i.kind, 'direction', i.direction,
      'category', i.category, 'amount', i.amount, 'currency', i.currency, 'status', i.status, 'due_at', i.due_at
    ) order by i.created_at desc)
    from invoices i left join organizations o on o.id = i.organization_id
    where i.workspace_id=p_workspace), '[]'::jsonb));

  elsif p_object = 'expenses' then
    return builtin_extras_addmany(p_workspace, p_object, coalesce((select jsonb_agg(jsonb_build_object(
      'id', e.id, 'vendor', e.vendor, 'category', e.category, 'amount', e.amount, 'currency', e.currency, 'status', e.status, 'spent_at', e.spent_at
    ) order by e.created_at desc) from expenses e where e.workspace_id=p_workspace), '[]'::jsonb));

  elsif p_object = 'transactions' then
    return builtin_extras_addmany(p_workspace, p_object, coalesce((select jsonb_agg(jsonb_build_object(
      'id', t.id, 'txn_date', t.txn_date, 'description', t.description, 'amount', t.amount, 'currency', t.currency,
      'category', t.category, 'method', t.method, 'status', t.status, 'tax_rate', t.tax_rate,
      'account', ba.name, 'bank_account_id', t.bank_account_id,
      'matched_invoice_id', t.matched_invoice_id, 'matched_expense_id', t.matched_expense_id
    ) order by t.txn_date desc, t.created_at desc)
    from transactions t left join bank_accounts ba on ba.id = t.bank_account_id
    where t.workspace_id=p_workspace), '[]'::jsonb));

  elsif p_object = 'products' then
    return builtin_extras_addmany(p_workspace, p_object, coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'image', p.image_url, 'sku', p.sku, 'category', p.category, 'unit_price', p.unit_price, 'unit', p.unit,
      'stock', case when p.track_stock then p.stock end,
      -- Computed here rather than in the client so the table, the CSV feed, the
      -- Excel sync and every agent agree on what "low" means.
      'low_stock', p.track_stock and p.low_stock_at is not null and p.stock <= p.low_stock_at
    ) order by p.created_at desc) from products p where p.workspace_id=p_workspace), '[]'::jsonb));

  elsif p_object = 'campaigns' then
    return builtin_extras_addmany(p_workspace, p_object, coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'channel', c.channel, 'status', c.status,
      'budget', c.budget, 'spend', c.spend, 'leads', c.leads, 'starts_on', c.starts_on, 'ends_on', c.ends_on
    ) order by c.created_at desc) from campaigns c where c.workspace_id=p_workspace), '[]'::jsonb));

  elsif p_object = 'projects' then
    return builtin_extras_addmany(p_workspace, p_object, coalesce((select jsonb_agg(jsonb_build_object(
      'id', pr.id, 'name', pr.name, 'identifier', pr.identifier, 'status', pr.status,
      'issues', (select count(*) from issues i where i.project_id = pr.id)
    ) order by pr.created_at desc) from projects pr where pr.workspace_id=p_workspace), '[]'::jsonb));

  elsif p_object = 'issues' then
    return builtin_extras_addmany(p_workspace, p_object, coalesce((select jsonb_agg(jsonb_build_object(
      'id', i.id, 'name', i.title, 'project', pr.name, 'status', i.status,
      'priority', i.priority, 'due_date', i.due_date,
      'assignee', (select a.full_name from accounts a where a.id = i.assignee_account_id)
    ) order by i.sort_order)
    from issues i left join projects pr on pr.id = i.project_id
    where i.workspace_id=p_workspace), '[]'::jsonb));

  elsif p_object = 'assets' then
    return builtin_extras_addmany(p_workspace, p_object, coalesce((select jsonb_agg(jsonb_build_object(
      'id', a.id, 'name', a.name, 'category', a.category, 'serial_number', a.serial_number, 'status', a.status,
      'assigned_to', (select trim(coalesce(pe.first_name,'')||' '||coalesce(pe.last_name,'')) from people pe where pe.id=a.assigned_to_person_id)
    ) order by a.created_at desc) from assets a where a.workspace_id=p_workspace), '[]'::jsonb));
  end if;

  -- ── Custom objects (0087) ──────────────────────────────────────────────────
  -- LAST, after every built-in has matched. That ordering is the safety
  -- property: a custom object can never shadow a built-in one, whatever it is
  -- called. reserved_object_slug refuses the name at creation too, so the
  -- collision is impossible rather than merely lost.
  v_obj := (select id from custom_objects
             where workspace_id = p_workspace and slug = p_object and enabled);
  if v_obj is not null then
    return coalesce((select jsonb_agg(
      -- id and name are spliced on top of the row's own data, so a custom
      -- object presents the same shape as a built-in one and every consumer
      -- (the table, the CSV feed, the agent tools) works unchanged.
      -- Links resolved to names (0089), then id and name spliced on top, so a
      -- custom object presents the same shape as a built-in one and every
      -- consumer (the table, the CSV feed, the agent tools) works unchanged.
      r.data
        || custom_relation_labels(p_workspace, v_obj, r.data)
        || jsonb_build_object('id', r.id, 'name', custom_record_label(v_obj, r.data))
      order by r.created_at desc
    ) from custom_records r where r.object_id = v_obj), '[]'::jsonb);
  end if;

  return '[]'::jsonb;
end $function$;
revoke all on function list_records(text, uuid, text) from public, anon, authenticated;
grant execute on function list_records(text, uuid, text) to service_role;

CREATE OR REPLACE FUNCTION public.get_record(p_privy text, p_object text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare my uuid[] := (select array_agg(workspace_id) from accounts where privy_user_id = p_privy);
begin
  if p_object in ('companies','organizations') then
    return builtin_extras_add(p_object, p_id, (select to_jsonb(t) from (select id, name, domain, industry, employee_count, tax_id, address, country, phone, email, website, regon, krs, bank_account from organizations where id=p_id and workspace_id = any(my)) t));
  elsif p_object = 'people' then
    return builtin_extras_add(p_object, p_id, (select to_jsonb(t) from (select id, first_name, last_name, email, phone, title, source from people where id=p_id and workspace_id = any(my)) t));
  elsif p_object = 'invoices' then
    return builtin_extras_add(p_object, p_id, (select to_jsonb(t) from (select id, number, organization_id, kind, direction, amount, currency, status, category, issued_at, due_at, notes from invoices where id=p_id and workspace_id = any(my)) t));
  elsif p_object = 'expenses' then
    return builtin_extras_add(p_object, p_id, (select to_jsonb(t) from (select id, vendor, category, amount, currency, status, spent_at, notes from expenses where id=p_id and workspace_id = any(my)) t));
  elsif p_object = 'transactions' then
    return builtin_extras_add(p_object, p_id, (select to_jsonb(t) from (select id, txn_date, description, amount, currency, category, method, status, tax_rate, bank_account_id, notes from transactions where id=p_id and workspace_id = any(my)) t));
  elsif p_object = 'products' then
    return builtin_extras_add(p_object, p_id, (select to_jsonb(t) from (select id, name, sku, description, unit_price, unit, category, image_url, stock, low_stock_at, track_stock from products where id=p_id and workspace_id = any(my)) t));
  elsif p_object = 'campaigns' then
    return builtin_extras_add(p_object, p_id, (select to_jsonb(t) from (select id, name, channel, status, budget, spend, leads, starts_on, ends_on, notes from campaigns where id=p_id and workspace_id = any(my)) t));
  elsif p_object = 'projects' then
    return builtin_extras_add(p_object, p_id, (select to_jsonb(t) from (select id, name, identifier, status, description from projects where id=p_id and workspace_id = any(my)) t));
  elsif p_object = 'issues' then
    return builtin_extras_add(p_object, p_id, (select to_jsonb(t) from (select id, title, status, priority, due_date, description from issues where id=p_id and workspace_id = any(my)) t));
  elsif p_object = 'assets' then
    return builtin_extras_add(p_object, p_id, (select to_jsonb(t) from (select id, name, category, serial_number, status, assigned_to_person_id, purchased_at, notes from assets where id=p_id and workspace_id = any(my)) t));
  end if;

  -- ── Custom objects (0087) ──────────────────────────────────────────────────
  -- Tenancy comes from `my` in SQL, exactly like every branch above: a foreign
  -- record id resolves to no row rather than to someone else's data.
  return (select r.data
                   || custom_relation_labels(o.workspace_id, r.object_id, r.data)
                   || jsonb_build_object('id', r.id,
                        'name', custom_record_label(r.object_id, r.data))
            from custom_records r
            join custom_objects o on o.id = r.object_id
           where r.id = p_id and o.slug = p_object and r.workspace_id = any(my));
end $function$;
revoke all on function get_record(text, text, uuid) from public, anon, authenticated;
grant execute on function get_record(text, text, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.create_record(p_privy text, p_workspace uuid, p_object text, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_obj uuid; v_id uuid;
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;
  -- Plan ceiling (0108). Here rather than in a trigger because every writer —
  -- the browser, /api/v1/records, /api/mcp, agents, CSV import and the Excel
  -- sync — reaches a row through this function, and a per-row trigger would
  -- re-count the whole workspace on every row of a bulk import.
  perform enforce_record_limit(p_workspace, 1);
  if p_object in ('companies','organizations') then
    insert into organizations (workspace_id, name, domain, industry, employee_count, tax_id, address, country,
                               phone, email, website, regon, krs, bank_account)
    values (p_workspace, p_data->>'name',
            coalesce(nullif(p_data->>'domain',''), company_domain(company_website(p_data->>'website'))),
            nullif(p_data->>'industry',''), nullif(p_data->>'employee_count','')::int,
            nullif(p_data->>'tax_id',''), nullif(p_data->>'address',''), nullif(p_data->>'country',''),
            nullif(p_data->>'phone',''), nullif(lower(p_data->>'email'),''), company_website(p_data->>'website'),
            nullif(p_data->>'regon',''), nullif(p_data->>'krs',''), nullif(p_data->>'bank_account',''))
    returning id into v_id;
  elsif p_object = 'people' then
    -- primary_company_id is NEW here, and it is the same defect as issues below:
    -- update_record has accepted it since 0088 and this branch never did, so a
    -- person added to the CRM was never attached to their company. In a CRM
    -- that is not a missing field, it is the relation the product is FOR — and
    -- it failed silently, because create_record simply ignores a key it does
    -- not name.
    insert into people (workspace_id, first_name, last_name, email, phone, title, source, primary_company_id)
    values (p_workspace, p_data->>'first_name', nullif(p_data->>'last_name',''), nullif(p_data->>'email',''), nullif(p_data->>'phone',''), nullif(p_data->>'title',''), nullif(p_data->>'source',''),
            (select o.id from organizations o
              where o.id = nullif(p_data->>'primary_company_id','')::uuid and o.workspace_id = p_workspace))
    returning id into v_id;
  elsif p_object = 'invoices' then
    insert into invoices (workspace_id, number, organization_id, kind, direction, amount, currency, status, category, issued_at, due_at, notes)
    values (p_workspace, nullif(p_data->>'number',''), nullif(p_data->>'organization_id','')::uuid, coalesce(nullif(p_data->>'kind',''),'invoice'), coalesce(nullif(p_data->>'direction',''),'income'),
            coalesce(nullif(p_data->>'amount','')::numeric,0), workspace_currency(p_workspace, p_data->>'currency'), coalesce(nullif(p_data->>'status',''),'draft'), nullif(p_data->>'category',''),
            nullif(p_data->>'issued_at','')::date, nullif(p_data->>'due_at','')::date, nullif(p_data->>'notes',''))
    returning id into v_id;
  elsif p_object = 'expenses' then
    insert into expenses (workspace_id, vendor, category, amount, currency, status, spent_at, notes)
    values (p_workspace, nullif(p_data->>'vendor',''), coalesce(nullif(p_data->>'category',''),'other'), coalesce(nullif(p_data->>'amount','')::numeric,0), workspace_currency(p_workspace, p_data->>'currency'), coalesce(nullif(p_data->>'status',''),'pending'), nullif(p_data->>'spent_at','')::date, nullif(p_data->>'notes',''))
    returning id into v_id;
  elsif p_object = 'transactions' then
    insert into transactions (workspace_id, bank_account_id, txn_date, description, amount, currency, category, method, status, tax_rate, tags, notes)
    values (p_workspace, nullif(p_data->>'bank_account_id','')::uuid,
            coalesce(nullif(p_data->>'txn_date','')::date, now()::date), nullif(p_data->>'description',''),
            coalesce(nullif(regexp_replace(coalesce(p_data->>'amount',''), '[^0-9.-]', '', 'g'),'')::numeric, 0),
            workspace_currency(p_workspace, coalesce(nullif(p_data->>'currency',''),
              (select ba.currency from bank_accounts ba
                where ba.id = nullif(p_data->>'bank_account_id','')::uuid and ba.workspace_id = p_workspace))), nullif(p_data->>'category',''),
            coalesce(nullif(p_data->>'method',''),'transfer'), coalesce(nullif(p_data->>'status',''),'posted'),
            nullif(p_data->>'tax_rate','')::numeric,
            case when nullif(p_data->>'tags','') is not null then string_to_array(p_data->>'tags', ',') else '{}'::text[] end,
            nullif(p_data->>'notes',''))
    returning id into v_id;
  elsif p_object = 'products' then
    insert into products (workspace_id, name, sku, description, unit_price, unit, category, image_url,
                          stock, low_stock_at, track_stock)
    values (p_workspace, p_data->>'name', nullif(p_data->>'sku',''), nullif(p_data->>'description',''), coalesce(nullif(p_data->>'unit_price','')::numeric,0), nullif(p_data->>'unit',''), nullif(p_data->>'category',''), nullif(p_data->>'image_url',''),
            coalesce(nullif(p_data->>'stock','')::numeric, 0),
            nullif(p_data->>'low_stock_at','')::numeric,
            -- Tracking is OPT-IN per product. A services business selling
            -- consulting days would otherwise get a stock count of zero on
            -- every line and a low-stock warning on all of them.
            coalesce(nullif(p_data->>'track_stock','')::boolean, false))
    returning id into v_id;
  elsif p_object = 'campaigns' then
    insert into campaigns (workspace_id, name, channel, status, budget, spend, leads, starts_on, ends_on, notes)
    values (p_workspace, p_data->>'name', coalesce(nullif(p_data->>'channel',''),'email'), coalesce(nullif(p_data->>'status',''),'planned'),
            coalesce(nullif(p_data->>'budget','')::numeric,0), coalesce(nullif(p_data->>'spend','')::numeric,0), coalesce(nullif(p_data->>'leads','')::int,0),
            nullif(p_data->>'starts_on','')::date, nullif(p_data->>'ends_on','')::date, nullif(p_data->>'notes',''))
    returning id into v_id;
  elsif p_object = 'projects' then
    insert into projects (workspace_id, name, identifier, status, description)
    values (p_workspace, p_data->>'name', nullif(p_data->>'identifier',''), coalesce(nullif(p_data->>'status',''),'active'), nullif(p_data->>'description',''))
    returning id into v_id;
  elsif p_object = 'issues' then
    -- project_id is NEW here. update_record has accepted it since 0088 and this
    -- branch never has, so every issue ever created through the product was
    -- orphaned the moment it was made: it appeared in the Issues table, and it
    -- was absent from the project board, the project page and the roadmap with
    -- nothing anywhere saying why.
    --
    -- Checked against the workspace rather than trusted, for the reason
    -- create_pipeline_record gives about company_id: issues.project_id carries
    -- no foreign key, so an id from another tenant would otherwise be stored
    -- and then render as a blank project forever.
    insert into issues (workspace_id, title, status, priority, due_date, description, project_id)
    values (p_workspace, p_data->>'title', coalesce(nullif(p_data->>'status',''),'backlog'), coalesce(nullif(p_data->>'priority',''),'none'), nullif(p_data->>'due_date','')::date, nullif(p_data->>'description',''),
            (select pr.id from projects pr
              where pr.id = nullif(p_data->>'project_id','')::uuid and pr.workspace_id = p_workspace))
    returning id into v_id;
  elsif p_object = 'assets' then
    -- Entirely new. `assets` appears in list_records and in delete_record's
    -- table map, and it has a nav entry and a page — but it had no create or
    -- update branch, so the Add button on Team → Assets raised UNKNOWN_OBJECT.
    -- The object was readable and deletable and nothing else.
    -- `category` is NOT NULL DEFAULT 'other', and passing an explicit null
    -- OVERRIDES a default rather than falling back to it — so every attempt to
    -- add an asset without picking a category has raised a constraint violation
    -- since 0088 shipped this branch. 0088 fixed the missing branch and the
    -- branch it added was itself broken; the form does not mark category
    -- required, so this is the ordinary path, not an edge case.
    insert into assets (workspace_id, name, category, serial_number, status, notes, assigned_to_person_id)
    values (p_workspace, coalesce(nullif(p_data->>'name',''),'Untitled'), coalesce(nullif(p_data->>'category',''),'other'),
            nullif(p_data->>'serial_number',''), coalesce(nullif(p_data->>'status',''),'available'),
            nullif(p_data->>'notes',''), nullif(p_data->>'assigned_to_person_id','')::uuid)
    returning id into v_id;
  else
    -- ── Custom objects (0087) ────────────────────────────────────────────────
    v_obj := (select id from custom_objects
               where workspace_id = p_workspace and slug = p_object and enabled);
    if v_obj is null then raise exception 'UNKNOWN_OBJECT: %', p_object; end if;
    -- build_custom_data validates every value against its field and drops
    -- anything undeclared, so a payload cannot widen the row's shape.
    insert into custom_records (workspace_id, object_id, data, created_by_privy)
    values (p_workspace, v_obj, build_custom_data(v_obj, coalesce(p_data, '{}'::jsonb)), p_privy)
    returning id into v_id;
  end if;
  -- Fields this workspace added to a built-in object (0097). v_obj is set only
  -- by the custom-object branch, so this runs for built-ins and nothing else —
  -- a custom object's values were already validated by build_custom_data.
  if v_obj is null then
    perform builtin_extras_write(p_workspace, p_object, v_id, coalesce(p_data, '{}'::jsonb), false);
  end if;
  return v_id;
end $function$;
revoke all on function create_record(text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function create_record(text, uuid, text, jsonb) to service_role;

CREATE OR REPLACE FUNCTION public.update_record(p_privy text, p_object text, p_id uuid, p_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; v_obj uuid; v_existing jsonb; my uuid[] := (select array_agg(workspace_id) from accounts where privy_user_id = p_privy);
begin
  if p_object in ('companies','organizations') then
    update organizations set
      name           = case when p_data ? 'name' then coalesce(nullif(p_data->>'name',''), name) else name end,
      domain         = case when p_data ? 'domain' and nullif(p_data->>'domain','') is not null then p_data->>'domain'
                            when p_data ? 'website' and company_website(p_data->>'website') is not null
                              then company_domain(company_website(p_data->>'website'))
                            when p_data ? 'domain' then null
                            else domain end,
      industry       = case when p_data ? 'industry' then nullif(p_data->>'industry','') else industry end,
      employee_count = case when p_data ? 'employee_count' then nullif(p_data->>'employee_count','')::int else employee_count end,
      tax_id         = case when p_data ? 'tax_id' then nullif(p_data->>'tax_id','') else tax_id end,
      address        = case when p_data ? 'address' then nullif(p_data->>'address','') else address end,
      country        = case when p_data ? 'country' then nullif(p_data->>'country','') else country end,
      phone          = case when p_data ? 'phone' then nullif(p_data->>'phone','') else phone end,
      email          = case when p_data ? 'email' then nullif(lower(p_data->>'email'),'') else email end,
      website        = case when p_data ? 'website' then company_website(p_data->>'website') else website end,
      regon          = case when p_data ? 'regon' then nullif(p_data->>'regon','') else regon end,
      krs            = case when p_data ? 'krs' then nullif(p_data->>'krs','') else krs end,
      bank_account   = case when p_data ? 'bank_account' then nullif(p_data->>'bank_account','') else bank_account end
    where id=p_id and workspace_id = any(my);

  elsif p_object = 'people' then
    update people set
      first_name = case when p_data ? 'first_name' then nullif(p_data->>'first_name','') else first_name end,
      last_name  = case when p_data ? 'last_name' then nullif(p_data->>'last_name','') else last_name end,
      email      = case when p_data ? 'email' then nullif(p_data->>'email','') else email end,
      phone      = case when p_data ? 'phone' then nullif(p_data->>'phone','') else phone end,
      title      = case when p_data ? 'title' then nullif(p_data->>'title','') else title end,
      source     = case when p_data ? 'source' then nullif(p_data->>'source','') else source end,
      -- New here: a person could be attached to a company at creation and never
      -- moved afterwards, because this column was absent from the update path.
      primary_company_id = case when p_data ? 'primary_company_id'
                                then nullif(p_data->>'primary_company_id','')::uuid
                                else primary_company_id end
    where id=p_id and workspace_id = any(my);

  elsif p_object = 'invoices' then
    update invoices set
      number          = case when p_data ? 'number' then nullif(p_data->>'number','') else number end,
      organization_id = case when p_data ? 'organization_id' then nullif(p_data->>'organization_id','')::uuid else organization_id end,
      kind            = case when p_data ? 'kind' then coalesce(nullif(p_data->>'kind',''), kind) else kind end,
      direction       = case when p_data ? 'direction' then coalesce(nullif(p_data->>'direction',''), direction) else direction end,
      amount          = case when p_data ? 'amount' then coalesce(nullif(p_data->>'amount','')::numeric, amount) else amount end,
      currency        = case when p_data ? 'currency' then workspace_currency(workspace_id, coalesce(nullif(p_data->>'currency',''), currency)) else currency end,
      status          = case when p_data ? 'status' then coalesce(nullif(p_data->>'status',''), status) else status end,
      category        = case when p_data ? 'category' then nullif(p_data->>'category','') else category end,
      issued_at       = case when p_data ? 'issued_at' then nullif(p_data->>'issued_at','')::date else issued_at end,
      due_at          = case when p_data ? 'due_at' then nullif(p_data->>'due_at','')::date else due_at end,
      notes           = case when p_data ? 'notes' then nullif(p_data->>'notes','') else notes end
    where id=p_id and workspace_id = any(my);

  elsif p_object = 'expenses' then
    update expenses set
      vendor   = case when p_data ? 'vendor' then nullif(p_data->>'vendor','') else vendor end,
      category = case when p_data ? 'category' then coalesce(nullif(p_data->>'category',''), category) else category end,
      amount   = case when p_data ? 'amount' then coalesce(nullif(p_data->>'amount','')::numeric, amount) else amount end,
      currency = case when p_data ? 'currency' then workspace_currency(workspace_id, coalesce(nullif(p_data->>'currency',''), currency)) else currency end,
      status   = case when p_data ? 'status' then coalesce(nullif(p_data->>'status',''), status) else status end,
      spent_at = case when p_data ? 'spent_at' then nullif(p_data->>'spent_at','')::date else spent_at end,
      notes    = case when p_data ? 'notes' then nullif(p_data->>'notes','') else notes end
    where id=p_id and workspace_id = any(my);

  elsif p_object = 'transactions' then
    -- Unchanged. This branch was already correct, and is what the rest of the
    -- function has now been made to match.
    update transactions set
      bank_account_id = case when p_data ? 'bank_account_id' then nullif(p_data->>'bank_account_id','')::uuid else bank_account_id end,
      txn_date = coalesce(nullif(p_data->>'txn_date','')::date, txn_date),
      description = case when p_data ? 'description' then nullif(p_data->>'description','') else description end,
      amount = coalesce(nullif(regexp_replace(coalesce(p_data->>'amount',''), '[^0-9.-]', '', 'g'),'')::numeric, amount),
      category = case when p_data ? 'category' then nullif(p_data->>'category','') else category end,
      method = coalesce(nullif(p_data->>'method',''), method),
      status = coalesce(nullif(p_data->>'status',''), status),
      tax_rate = case when p_data ? 'tax_rate' then nullif(p_data->>'tax_rate','')::numeric else tax_rate end,
      notes = case when p_data ? 'notes' then nullif(p_data->>'notes','') else notes end
    where id=p_id and workspace_id = any(my);

  elsif p_object = 'products' then
    update products set
      name        = case when p_data ? 'name' then coalesce(nullif(p_data->>'name',''), name) else name end,
      sku         = case when p_data ? 'sku' then nullif(p_data->>'sku','') else sku end,
      description = case when p_data ? 'description' then nullif(p_data->>'description','') else description end,
      unit_price  = case when p_data ? 'unit_price' then coalesce(nullif(p_data->>'unit_price','')::numeric, unit_price) else unit_price end,
      unit        = case when p_data ? 'unit' then nullif(p_data->>'unit','') else unit end,
      -- Absent leaves it alone, present writes it — 0088's rule. Stock is
      -- editable here for a stocktake; ORDERS move it through move_stock, which
      -- is the only path that keeps a reason on the record.
      stock        = case when p_data ? 'stock' then coalesce(nullif(p_data->>'stock','')::numeric, stock) else stock end,
      low_stock_at = case when p_data ? 'low_stock_at' then nullif(p_data->>'low_stock_at','')::numeric else low_stock_at end,
      track_stock  = case when p_data ? 'track_stock' then coalesce(nullif(p_data->>'track_stock','')::boolean, track_stock) else track_stock end,
      category    = case when p_data ? 'category' then nullif(p_data->>'category','') else category end,
      image_url   = case when p_data ? 'image_url' then nullif(p_data->>'image_url','') else image_url end
    where id=p_id and workspace_id = any(my);

  elsif p_object = 'campaigns' then
    update campaigns set
      name      = case when p_data ? 'name' then coalesce(nullif(p_data->>'name',''), name) else name end,
      channel   = case when p_data ? 'channel' then coalesce(nullif(p_data->>'channel',''), channel) else channel end,
      status    = case when p_data ? 'status' then coalesce(nullif(p_data->>'status',''), status) else status end,
      budget    = case when p_data ? 'budget' then coalesce(nullif(p_data->>'budget','')::numeric, budget) else budget end,
      spend     = case when p_data ? 'spend' then coalesce(nullif(p_data->>'spend','')::numeric, spend) else spend end,
      leads     = case when p_data ? 'leads' then coalesce(nullif(p_data->>'leads','')::int, leads) else leads end,
      starts_on = case when p_data ? 'starts_on' then nullif(p_data->>'starts_on','')::date else starts_on end,
      ends_on   = case when p_data ? 'ends_on' then nullif(p_data->>'ends_on','')::date else ends_on end,
      notes     = case when p_data ? 'notes' then nullif(p_data->>'notes','') else notes end
    where id=p_id and workspace_id = any(my);

  elsif p_object = 'projects' then
    update projects set
      name        = case when p_data ? 'name' then coalesce(nullif(p_data->>'name',''), name) else name end,
      identifier  = case when p_data ? 'identifier' then nullif(p_data->>'identifier','') else identifier end,
      status      = case when p_data ? 'status' then coalesce(nullif(p_data->>'status',''), status) else status end,
      description = case when p_data ? 'description' then nullif(p_data->>'description','') else description end
    where id=p_id and workspace_id = any(my);

  elsif p_object = 'issues' then
    update issues set
      title       = case when p_data ? 'title' then coalesce(nullif(p_data->>'title',''), title) else title end,
      status      = case when p_data ? 'status' then coalesce(nullif(p_data->>'status',''), status) else status end,
      priority    = case when p_data ? 'priority' then coalesce(nullif(p_data->>'priority',''), priority) else priority end,
      due_date    = case when p_data ? 'due_date' then nullif(p_data->>'due_date','')::date else due_date end,
      description = case when p_data ? 'description' then nullif(p_data->>'description','') else description end,
      -- New here, same reason as people.primary_company_id.
      project_id  = case when p_data ? 'project_id' then nullif(p_data->>'project_id','')::uuid else project_id end
    where id=p_id and workspace_id = any(my);

  elsif p_object = 'assets' then
    -- Entirely new: `assets` had no update branch at all, so it fell through to
    -- the UNKNOWN_OBJECT error and an asset could never be edited.
    update assets set
      name          = case when p_data ? 'name' then coalesce(nullif(p_data->>'name',''), name) else name end,
      category      = case when p_data ? 'category' then nullif(p_data->>'category','') else category end,
      serial_number = case when p_data ? 'serial_number' then nullif(p_data->>'serial_number','') else serial_number end,
      status        = case when p_data ? 'status' then coalesce(nullif(p_data->>'status',''), status) else status end,
      notes         = case when p_data ? 'notes' then nullif(p_data->>'notes','') else notes end,
      assigned_to_person_id = case when p_data ? 'assigned_to_person_id'
                                   then nullif(p_data->>'assigned_to_person_id','')::uuid
                                   else assigned_to_person_id end
    where id=p_id and workspace_id = any(my);

  else
    -- ── Custom objects (0087) ────────────────────────────────────────────────
    select r.id, r.object_id, r.data into v_id, v_obj, v_existing
      from custom_records r join custom_objects o on o.id = r.object_id
     where r.id = p_id and o.slug = p_object and r.workspace_id = any(my);
    if v_id is null then raise exception 'UNKNOWN_OBJECT: %', p_object; end if;
    update custom_records set data = build_custom_data(v_obj, coalesce(p_data, '{}'::jsonb), v_existing)
     where id = v_id;
  end if;

  -- Fields this workspace added to a built-in object (0097). Partial, matching
  -- the named columns above: a key that is absent leaves its value alone.
  if v_obj is null then
    perform builtin_extras_write(
      (select workspace_id from accounts where privy_user_id = p_privy and workspace_id = any(my) limit 1),
      p_object, p_id, coalesce(p_data, '{}'::jsonb), true);
  end if;
end $function$;
revoke all on function update_record(text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function update_record(text, text, uuid, jsonb) to service_role;

CREATE OR REPLACE FUNCTION public.get_my_workspace(p_privy text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare rec record; v_ws uuid;
begin
  v_ws := effective_workspace(p_privy);
  if v_ws is null then return null; end if;
  select ws.id, ws.name, ws.slug, ws.plan, a.role, ws.base_currency into rec
  from accounts a join workspaces ws on ws.id = a.workspace_id
  where a.privy_user_id = p_privy and ws.id = v_ws;
  if rec.id is null then return null; end if;
  return jsonb_build_object('id', rec.id, 'name', rec.name, 'slug', rec.slug,
                            'plan', rec.plan, 'role', rec.role,
                            'base_currency', coalesce(rec.base_currency, 'USD'));
end $function$;
revoke all on function get_my_workspace(text) from public, anon, authenticated;
grant execute on function get_my_workspace(text) to service_role;

CREATE OR REPLACE FUNCTION public.get_finance_analytics(p_privy text, p_workspace uuid, p_months integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_months int := greatest(1, least(coalesce(p_months, 12), 36));
  v_start  date := (date_trunc('month', now()) - ((v_months - 1) || ' months')::interval)::date;
  v_series jsonb;
  v_revenue numeric;
  v_costs   numeric;
  v_outstanding numeric;
  v_payable numeric;
  v_base text;
  v_unconv numeric;
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;
  select coalesce(base_currency, 'USD') into v_base from workspaces where id = p_workspace;

  with months as (
    select generate_series(date_trunc('month', v_start), date_trunc('month', now()), interval '1 month') as m
  ),
  rev as (
    select date_trunc('month', coalesce(issued_at, created_at::date)) as m, sum(fx_convert(amount, currency, v_base, coalesce(issued_at, created_at::date))) as total
    from invoices
    where workspace_id = p_workspace and status = 'paid'
      and direction = 'income' and kind = 'invoice'
      and coalesce(issued_at, created_at::date) >= v_start
    group by 1
  ),
  cost as (
    select m, sum(total) as total from (
      select date_trunc('month', coalesce(spent_at, created_at::date)) as m, sum(fx_convert(amount, currency, v_base, coalesce(spent_at, created_at::date))) as total
      from expenses
      where workspace_id = p_workspace and status in ('approved','paid')
        and coalesce(spent_at, created_at::date) >= v_start
      group by 1
      union all
      select date_trunc('month', coalesce(issued_at, created_at::date)) as m, sum(fx_convert(amount, currency, v_base, coalesce(issued_at, created_at::date))) as total
      from invoices
      where workspace_id = p_workspace and status = 'paid'
        and direction = 'cost' and kind = 'invoice'
        and coalesce(issued_at, created_at::date) >= v_start
      group by 1
    ) u group by m
  )
  select jsonb_agg(jsonb_build_object(
    'month',   to_char(months.m, 'YYYY-MM'),
    'label',   to_char(months.m, 'Mon'),
    'revenue', round(coalesce(rev.total, 0), 2),
    'costs',   round(coalesce(cost.total, 0), 2)
  ) order by months.m)
  into v_series
  from months
  left join rev  on rev.m  = months.m
  left join cost on cost.m = months.m;

  select coalesce(sum(fx_convert(amount, currency, v_base, coalesce(issued_at, created_at::date))), 0) into v_revenue from invoices
    where workspace_id = p_workspace and status = 'paid'
      and direction = 'income' and kind = 'invoice'
      and coalesce(issued_at, created_at::date) >= v_start;

  select coalesce(sum(amount), 0) into v_costs from (
    select fx_convert(amount, currency, v_base, coalesce(spent_at, created_at::date)) as amount from expenses
      where workspace_id = p_workspace and status in ('approved','paid')
        and coalesce(spent_at, created_at::date) >= v_start
    union all
    select fx_convert(amount, currency, v_base, coalesce(issued_at, created_at::date)) from invoices
      where workspace_id = p_workspace and status = 'paid'
        and direction = 'cost' and kind = 'invoice'
        and coalesce(issued_at, created_at::date) >= v_start
  ) c;

  select coalesce(sum(fx_convert(amount, currency, v_base, coalesce(issued_at, created_at::date))), 0) into v_outstanding from invoices
    where workspace_id = p_workspace and status in ('sent','overdue')
      and direction = 'income' and kind = 'invoice';
  select coalesce(sum(fx_convert(amount, currency, v_base, coalesce(issued_at, created_at::date))), 0) into v_payable from invoices
    where workspace_id = p_workspace and status in ('sent','overdue')
      and direction = 'cost' and kind = 'invoice';

  -- What no rate could convert is COUNTED, never folded in or dropped unsaid.
  select count(*) into v_unconv from (
    select 1 from invoices
      where workspace_id = p_workspace and coalesce(kind,'invoice') <> 'offer'
        and status in ('paid','sent','overdue')
        and (status <> 'paid' or coalesce(issued_at, created_at::date) >= v_start)
        and amount is not null and fx_convert(amount, currency, v_base, coalesce(issued_at, created_at::date)) is null
    union all
    select 1 from expenses
      where workspace_id = p_workspace and status in ('approved','paid')
        and coalesce(spent_at, created_at::date) >= v_start
        and amount is not null and fx_convert(amount, currency, v_base, coalesce(spent_at, created_at::date)) is null
  ) u;

  return jsonb_build_object(
    'currency',    v_base,
    'unconverted', v_unconv,
    'months',      v_months,
    'revenue',     round(v_revenue, 2),
    'costs',       round(v_costs, 2),
    'net',         round(v_revenue - v_costs, 2),
    'outstanding', round(v_outstanding, 2),
    'payable',     round(v_payable, 2),
    'margin',      case when v_revenue > 0 then round(((v_revenue - v_costs) / v_revenue) * 100) else 0 end,
    'series',      coalesce(v_series, '[]'::jsonb)
  );
end $function$;
revoke all on function get_finance_analytics(text, uuid, integer) from public, anon, authenticated;
grant execute on function get_finance_analytics(text, uuid, integer) to service_role;

CREATE OR REPLACE FUNCTION public.get_bank_accounts(p_privy text, p_workspace uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id', ba.id, 'name', ba.name, 'currency', ba.currency, 'institution', ba.institution,
    'opening_balance', ba.opening_balance,
    'balance', ba.opening_balance + coalesce((select sum(t.amount) from transactions t where t.bank_account_id=ba.id and t.status <> 'excluded'), 0),
    -- The same money in the reporting currency, so a total across accounts adds
    -- like with like. NULL when no rate is known; the screen says so.
    'base_balance', round(fx_convert(ba.opening_balance + coalesce((select sum(t.amount) from transactions t where t.bank_account_id=ba.id and t.status <> 'excluded'), 0), ba.currency,
      (select coalesce(w.base_currency, 'USD') from workspaces w where w.id = p_workspace), current_date), 2),
    'txn_count', (select count(*) from transactions t where t.bank_account_id=ba.id)
  ) order by ba.created_at) from bank_accounts ba where ba.workspace_id=p_workspace), '[]'::jsonb);
end $function$;
revoke all on function get_bank_accounts(text, uuid) from public, anon, authenticated;
grant execute on function get_bank_accounts(text, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.get_transactions_ledger(p_privy text, p_workspace uuid, p_account uuid DEFAULT NULL::uuid, p_months integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_months int := greatest(1, least(coalesce(p_months, 12), 36));
  v_start  date := (date_trunc('month', now()) - ((v_months - 1) || ' months')::interval)::date;
  v_rows jsonb; v_in numeric; v_out numeric; v_count int; v_unrec int; v_cur text; v_unconv int;
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;

  -- One account: its own currency. All of them: the reporting currency.
  select coalesce((select ba.currency from bank_accounts ba where ba.id = p_account and ba.workspace_id = p_workspace),
                  w.base_currency, 'USD') into v_cur
    from workspaces w where w.id = p_workspace;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'txn_date', t.txn_date, 'description', t.description, 'amount', t.amount, 'currency', t.currency,
    'category', t.category, 'method', t.method, 'status', t.status, 'tax_rate', t.tax_rate,
    'account', ba.name, 'bank_account_id', t.bank_account_id,
    'matched_invoice_id', t.matched_invoice_id, 'matched_expense_id', t.matched_expense_id,
    'match', case
      when t.matched_invoice_id is not null then 'Invoice '||coalesce((select nullif(number,'') from invoices where id=t.matched_invoice_id), '#')
      when t.matched_expense_id is not null then coalesce((select nullif(vendor,'') from expenses where id=t.matched_expense_id), 'Expense')
      else null end,
    'match_kind', case when t.matched_invoice_id is not null then 'invoice' when t.matched_expense_id is not null then 'expense' else null end
  ) order by t.txn_date desc, t.created_at desc), '[]'::jsonb)
  into v_rows
  from transactions t left join bank_accounts ba on ba.id = t.bank_account_id
  where t.workspace_id = p_workspace and t.txn_date >= v_start
    and (p_account is null or t.bank_account_id = p_account);

  select
    coalesce(sum(fx_convert(amount, currency, v_cur, txn_date)) filter (where amount > 0 and status <> 'excluded'), 0),
    coalesce(-sum(fx_convert(amount, currency, v_cur, txn_date)) filter (where amount < 0 and status <> 'excluded'), 0),
    count(*) filter (where status <> 'excluded'),
    count(*) filter (where status <> 'excluded' and matched_invoice_id is null and matched_expense_id is null),
    count(*) filter (where status <> 'excluded' and fx_convert(amount, currency, v_cur, txn_date) is null)
  into v_in, v_out, v_count, v_unrec, v_unconv
  from transactions
  where workspace_id = p_workspace and txn_date >= v_start
    and (p_account is null or bank_account_id = p_account);

  return jsonb_build_object(
    'months', v_months,
    'summary', jsonb_build_object('currency', v_cur, 'unconverted', v_unconv, 'inflow', round(v_in, 2), 'outflow', round(v_out, 2), 'net', round(v_in - v_out, 2), 'count', v_count, 'unreconciled', v_unrec),
    'rows', v_rows
  );
end $function$;
revoke all on function get_transactions_ledger(text, uuid, uuid, integer) from public, anon, authenticated;
grant execute on function get_transactions_ledger(text, uuid, uuid, integer) to service_role;

CREATE OR REPLACE FUNCTION public.get_cash_forecast_basis(p_privy text, p_workspace uuid, p_months integer DEFAULT 6)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_cash numeric;
  v_win int := greatest(coalesce(p_months, 6), 2);
  v_since date := (now() - make_interval(months => v_win))::date;
  v_this  text := to_char(now(), 'YYYY-MM');
  v_lag numeric; v_lag_n int;
  v_months_seen int;
  v_base text;
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;
  select coalesce(base_currency, 'USD') into v_base from workspaces where id = p_workspace;

  -- Same formula as get_bank_accounts (0031) and get_finance_kpis (0115).
  -- There is no stored balance column and a third definition would be a third
  -- opportunity for this screen to disagree with the other two.
  select coalesce(sum(fx_convert(
           ba.opening_balance + coalesce((
             select sum(t.amount) from transactions t
              where t.bank_account_id = ba.id and t.status <> 'excluded'), 0),
           ba.currency, v_base, current_date)), 0)
    into v_cash from bank_accounts ba where ba.workspace_id = p_workspace;

  -- Negative = paid before due. Kept signed, because a workspace whose clients
  -- pay early should see an earlier forecast, not a flat zero.
  select avg(paid_at::date - due_at), count(*) into v_lag, v_lag_n
    from invoices
   where workspace_id = p_workspace and coalesce(direction,'income') = 'income'
     and paid_at is not null and due_at is not null;

  -- How many COMPLETE months of history exist. The run-rate averages below are
  -- divided by this rather than by the window, or a workspace two months old
  -- has its burn divided by six and reads as four times safer than it is.
  select count(distinct m) into v_months_seen from (
    select to_char(coalesce(issued_at, due_at), 'YYYY-MM') as m from invoices
     where workspace_id = p_workspace and coalesce(issued_at, due_at) >= v_since
       and to_char(coalesce(issued_at, due_at), 'YYYY-MM') < v_this
    union
    select to_char(coalesce(spent_at, created_at::date), 'YYYY-MM') from expenses
     where workspace_id = p_workspace and coalesce(spent_at, created_at::date) >= v_since
       and to_char(coalesce(spent_at, created_at::date), 'YYYY-MM') < v_this
  ) s where m is not null;

  return jsonb_build_object(
    'currency', v_base,
    'cash', round(v_cash, 2),
    'window_months', v_win,
    'months_of_history', coalesce(v_months_seen, 0),

    -- NULL, not 0. "Everyone pays exactly on time" is a claim, and 0115 does
    -- not backfill paid_at, so a workspace that has never marked an invoice
    -- paid genuinely does not know.
    'collection_lag_days', case when v_lag_n > 0 then round(v_lag::numeric, 1) end,
    'collection_lag_based_on', v_lag_n,

    /*
     * THE PARTIAL MONTH IS EXCLUDED EVERYWHERE BELOW, the same rule
     * lib/finance/runway.ts and monthlyMomentum already apply. On the 2nd of
     * the month the ledger holds two days of spend; averaged in, it halves the
     * apparent burn and doubles the forecast — wrong at the start of every
     * month, cheerful, and quietly correct again by the 28th.
     */
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('month', m, 'revenue', rev, 'costs', cost) order by m)
      from (
        select m,
               coalesce(round(sum(case when src = 'rev' then amt else 0 end), 2), 0) as rev,
               coalesce(round(sum(case when src = 'cost' then amt else 0 end), 2), 0) as cost
        from (
          select to_char(coalesce(issued_at, due_at), 'YYYY-MM') as m, 'rev' as src, fx_convert(amount, currency, v_base, coalesce(issued_at, due_at, current_date)) as amt
            from invoices
           where workspace_id = p_workspace and coalesce(direction,'income') = 'income'
             and coalesce(kind,'invoice') <> 'offer' and coalesce(issued_at, due_at) >= v_since
          union all
          select to_char(coalesce(spent_at, created_at::date), 'YYYY-MM'), 'cost', fx_convert(amount, currency, v_base, coalesce(spent_at, created_at::date))
            from expenses
           where workspace_id = p_workspace and coalesce(spent_at, created_at::date) >= v_since
        ) x where m is not null and m < v_this
        group by m
      ) h
    ), '[]'::jsonb),

    -- Money already invoiced and not yet in. An invoice with no due date is
    -- given today's date rather than dropped: it is owed now, and dropping it
    -- would silently shrink the forecast by however much it is worth.
    'receivables', coalesce((
      select jsonb_agg(jsonb_build_object('d', d, 'v', v) order by d)
      from (select coalesce(due_at, current_date) as d, coalesce(round(sum(fx_convert(amount, currency, v_base, coalesce(issued_at, due_at, current_date))), 2), 0) as v
              from invoices
             where workspace_id = p_workspace and coalesce(direction,'income') = 'income'
               and coalesce(kind,'invoice') <> 'offer' and coalesce(status,'') <> 'paid'
             group by 1) r
    ), '[]'::jsonb),

    'payables', coalesce((
      select jsonb_agg(jsonb_build_object('d', d, 'v', v) order by d)
      from (select coalesce(due_at, current_date) as d, coalesce(round(sum(fx_convert(amount, currency, v_base, coalesce(issued_at, due_at, current_date))), 2), 0) as v
              from invoices
             where workspace_id = p_workspace and direction = 'cost'
               and coalesce(kind,'invoice') <> 'offer' and coalesce(status,'') <> 'paid'
             group by 1) p
    ), '[]'::jsonb),

    /*
     * RECURRING REVENUE, INFERRED RATHER THAN DECLARED.
     *
     * A client who has invoiced in three or more distinct months is treated as
     * ongoing: their average month is expected to keep arriving after the
     * invoiced pipeline runs out. Three is the threshold because two could be
     * one project split in half, and this number becomes the flat part of the
     * forecast — the part somebody plans hiring against.
     *
     * It is labelled "inferred" on screen and editable. A subscription field
     * would be more honest still, and nothing in this product has one.
     */
    'recurring_clients', coalesce((
      select jsonb_agg(jsonb_build_object('label', name, 'monthly', monthly, 'months', n) order by monthly desc)
      from (
        select coalesce(o.name, 'Unassigned') as name,
               count(distinct to_char(coalesce(i.issued_at, i.due_at), 'YYYY-MM')) as n,
               round(coalesce(sum(fx_convert(i.amount, i.currency, v_base, coalesce(i.issued_at, i.due_at))), 0) / greatest(count(distinct to_char(coalesce(i.issued_at, i.due_at), 'YYYY-MM')), 1), 2) as monthly
          from invoices i
          left join organizations o on o.id = i.organization_id
         where i.workspace_id = p_workspace and coalesce(i.direction,'income') = 'income'
           and coalesce(i.kind,'invoice') <> 'offer'
           and coalesce(i.issued_at, i.due_at) >= v_since
           and to_char(coalesce(i.issued_at, i.due_at), 'YYYY-MM') < v_this
         group by 1
        having count(distinct to_char(coalesce(i.issued_at, i.due_at), 'YYYY-MM')) >= 3
         order by 3 desc limit 12
      ) rc
    ), '[]'::jsonb),

    /*
     * Costs split by how sticky they are, because the two behave completely
     * differently under a scenario: payroll does not fall when revenue does,
     * and a "cut costs 20%" lever that shaves payroll is describing layoffs
     * without saying so.
     *
     * FIXED = a category billed in at least three distinct months. Same
     * threshold and same reasoning as recurring revenue.
     */
    'cost_mix', coalesce((
      select jsonb_agg(jsonb_build_object(
               'label', cat, 'monthly', monthly, 'months', n,
               'fixed', n >= 3) order by monthly desc)
      from (
        select coalesce(nullif(category,''), 'other') as cat,
               count(distinct to_char(coalesce(spent_at, created_at::date), 'YYYY-MM')) as n,
               round(coalesce(sum(fx_convert(amount, currency, v_base, coalesce(spent_at, created_at::date))), 0) / greatest(count(distinct to_char(coalesce(spent_at, created_at::date), 'YYYY-MM')), 1), 2) as monthly
          from expenses
         where workspace_id = p_workspace
           and coalesce(spent_at, created_at::date) >= v_since
           and to_char(coalesce(spent_at, created_at::date), 'YYYY-MM') < v_this
         group by 1 order by 3 desc limit 12
      ) cm
    ), '[]'::jsonb)
  );
end $function$;
revoke all on function get_cash_forecast_basis(text, uuid, integer) from public, anon, authenticated;
grant execute on function get_cash_forecast_basis(text, uuid, integer) to service_role;

CREATE OR REPLACE FUNCTION public.get_pipeline_board(p_privy text, p_pipeline uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_workspace uuid;
begin
  select workspace_id into v_workspace from pipelines where id = p_pipeline;
  if v_workspace is null then raise exception 'PIPELINE_NOT_FOUND'; end if;
  if not is_workspace_member(v_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;

  return jsonb_build_object(
    'stages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'color', s.color, 'stage_type', s.stage_type
      ) order by s.position)
      from pipeline_stages s where s.pipeline_id = p_pipeline), '[]'::jsonb),
    'records', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'stage_id', r.stage_id, 'title', r.title, 'amount', r.amount, 'currency', r.currency,
        'status', r.status, 'position', r.position, 'close_date', r.close_date,
        'person', case when pe.id is null then null else jsonb_build_object(
          'id', pe.id, 'name', trim(coalesce(pe.first_name,'')||' '||coalesce(pe.last_name,'')),
          'title', pe.title, 'avatar_url', pe.avatar_url) end,
        'company', case when co.id is null then null else jsonb_build_object(
          'id', co.id, 'name', co.name, 'domain', co.domain) end
      ) order by r.position)
      from pipeline_records r
      left join people pe on pe.id = r.person_id
      left join organizations co on co.id = r.company_id and co.workspace_id = v_workspace
      where r.pipeline_id = p_pipeline), '[]'::jsonb)
  );
end $function$;
revoke all on function get_pipeline_board(text, uuid) from public, anon, authenticated;
grant execute on function get_pipeline_board(text, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.get_calendar(p_privy text, p_workspace uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_from timestamptz := p_from::timestamptz; v_to timestamptz := (p_to + 1)::timestamptz;
        v_admin boolean; v_wd int[];
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;
  if p_to < p_from or (p_to - p_from) > 400 then raise exception 'BAD_RANGE'; end if;
  v_admin := time_is_admin(p_privy, p_workspace);
  v_wd := leave_work_days(p_workspace);
  return coalesce((
    select jsonb_agg(x.ev order by x.ev->>'at')
    from (
      select jsonb_build_object(
               'kind', 'invoice', 'id', i.id,
               'title', coalesce(nullif(i.number,''), 'Invoice') ||
                        coalesce(' · ' || o.name, ''),
               'at', i.due_at, 'all_day', true,
               'amount', i.amount, 'currency', i.currency, 'status', i.status,
               'href', '/objects/invoices?ref=' || i.id) as ev
        from invoices i
        left join organizations o on o.id = i.organization_id
       where i.workspace_id = p_workspace
         and coalesce(i.direction,'income') = 'income'
         and coalesce(i.kind,'invoice') <> 'offer'
         and coalesce(i.status,'') <> 'paid'
         and i.due_at >= p_from and i.due_at <= p_to

      union all
      select jsonb_build_object(
               'kind', 'bill', 'id', i.id,
               'title', coalesce(nullif(i.number,''), 'Bill'),
               'at', i.due_at, 'all_day', true,
               'amount', i.amount, 'currency', i.currency, 'status', i.status,
               'href', '/objects/invoices?ref=' || i.id)
        from invoices i
       where i.workspace_id = p_workspace and i.direction = 'cost'
         and coalesce(i.kind,'invoice') <> 'offer'
         and coalesce(i.status,'') <> 'paid'
         and i.due_at >= p_from and i.due_at <= p_to

      union all
      select jsonb_build_object(
               'kind', 'issue', 'id', s.id, 'title', s.title,
               'at', s.due_date, 'all_day', true,
               'status', s.status, 'project', pr.name,
               'href', '/objects/issues?ref=' || s.id)
        from issues s
        left join projects pr on pr.id = s.project_id
       where s.workspace_id = p_workspace
         and coalesce(s.status,'') not in ('done','cancelled')
         and s.due_date >= p_from and s.due_date <= p_to

      union all
      select jsonb_build_object(
               'kind', 'post', 'id', p.id,
               'title', left(coalesce(nullif(p.content,''), 'Post'), 80),
               'at', p.scheduled_at, 'all_day', false,
               'status', p.status, 'platform', p.platform,
               'href', '/marketing/posts')
        from posts p
       where p.workspace_id = p_workspace
         and p.scheduled_at >= v_from and p.scheduled_at < v_to

      union all
      select jsonb_build_object(
               'kind', 'newsletter', 'id', n.id, 'title', coalesce(nullif(n.subject,''), 'Newsletter'),
               'at', n.scheduled_at, 'all_day', false, 'status', n.status,
               'href', '/marketing/newsletters')
        from newsletters n
       where n.workspace_id = p_workspace
         and n.scheduled_at >= v_from and n.scheduled_at < v_to

      union all
      select jsonb_build_object(
               'kind', 'campaign', 'id', c.id, 'title', c.name || ' starts',
               'at', c.starts_on, 'all_day', true,
               'href', '/objects/campaigns?ref=' || c.id)
        from campaigns c
       where c.workspace_id = p_workspace and c.starts_on >= p_from and c.starts_on <= p_to
      union all
      select jsonb_build_object(
               'kind', 'campaign', 'id', c.id, 'title', c.name || ' ends',
               'at', c.ends_on, 'all_day', true,
               'href', '/objects/campaigns?ref=' || c.id)
        from campaigns c
       where c.workspace_id = p_workspace and c.ends_on >= p_from and c.ends_on <= p_to

      union all
      -- Meetings: Cal.com bookings and booking pages (0135). A cancelled
      -- booking keeps its row (the history) but is not an event.
      select jsonb_build_object(
               'kind', 'meeting', 'id', m.id,
               'title', coalesce(nullif(m.title,''), 'Meeting') ||
                        case when m.source = 'booking' then '' else coalesce(' · ' || m.attendee_name, '') end,
               'at', m.starts_at, 'ends_at', m.ends_at, 'all_day', false,
               'join_url', m.join_url,
               'href', case when m.source = 'booking' then '/calendar/booking' else '/calendar' end)
        from meetings m
       where m.workspace_id = p_workspace
         and coalesce(m.status, 'confirmed') <> 'cancelled'
         and m.starts_at >= v_from and m.starts_at < v_to

      union all
      select jsonb_build_object(
               'kind', 'interview', 'id', iv.id,
               'title', 'Interview · ' || coalesce(nullif(ca.full_name,''), 'Candidate'),
               'at', iv.scheduled_at, 'all_day', false,
               'status', iv.status, 'join_url', iv.google_meet_link,
               'href', '/dashboard/interviews')
        from interviews iv
        join candidates ca on ca.id = iv.candidate_id
       where ca.company_id = p_workspace
         and coalesce(iv.status,'') <> 'cancelled'
         and iv.scheduled_at >= v_from and iv.scheduled_at < v_to

      union all
      select jsonb_build_object(
               'kind', 'deal', 'id', r.id,
               'title', coalesce(nullif(r.title,''), o.name, 'Deal') ||
                        case when nullif(r.title,'') is not null and o.name is not null then ' · ' || o.name else '' end,
               'at', r.close_date, 'all_day', true,
               'amount', r.amount, 'currency', r.currency, 'status', r.status,
               'href', '/pipelines/sales/board?view=calendar')
        from pipeline_records r
        join pipelines pl on pl.id = r.pipeline_id and pl.kind = 'sales'
        left join organizations o on o.id = r.company_id and o.workspace_id = p_workspace
       where r.workspace_id = p_workspace
         and r.status = 'active'
         and r.close_date >= p_from and r.close_date <= p_to

      union all
      -- Time off (0136): one chip per working day. Everybody sees WHO is off;
      -- the type (sick leave is health data) only the person and admins.
      select jsonb_build_object(
               'kind', 'leave', 'id', lr.id || ':' || d::date,
               'title', time_member_name(p_workspace, lr.privy_user_id) ||
                        case when v_admin or lr.privy_user_id = p_privy
                             then ' · ' || coalesce((select t.name from leave_types t where t.id = lr.leave_type_id), 'Off')
                             else ' · Off' end,
               'at', d::date, 'all_day', true, 'status', lr.status,
               'href', '/time/off')
        from leave_requests lr,
             generate_series(greatest(lr.start_date, p_from), least(lr.end_date, p_to), interval '1 day') d
       where lr.workspace_id = p_workspace and lr.status = 'approved'
         and lr.start_date <= p_to and lr.end_date >= p_from
         and extract(isodow from d)::int = any(v_wd)
         and not exists (select 1 from public_holidays h where h.workspace_id = p_workspace and h.day = d::date)

      union all
      select jsonb_build_object(
               'kind', 'holiday', 'id', 'holiday:' || h.day, 'title', h.name,
               'at', h.day, 'all_day', true, 'href', '/time/off')
        from public_holidays h
       where h.workspace_id = p_workspace and h.day >= p_from and h.day <= p_to
    ) x
  ), '[]'::jsonb);
end $function$;
revoke all on function get_calendar(text, uuid, date, date) from public, anon, authenticated;
grant execute on function get_calendar(text, uuid, date, date) to service_role;

CREATE OR REPLACE FUNCTION public.create_pipeline_record(p_privy text, p_workspace uuid, p_pipeline uuid, p_stage uuid DEFAULT NULL::uuid, p_title text DEFAULT NULL::text, p_amount numeric DEFAULT NULL::numeric, p_company uuid DEFAULT NULL::uuid, p_person uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_stage uuid; v_id uuid; v_title text;
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;

  -- A deal is a record somebody typed, and it was not counted as one.
  perform enforce_record_limit(p_workspace, 1);

  if not exists (select 1 from pipelines where id = p_pipeline and workspace_id = p_workspace) then
    raise exception 'PIPELINE_NOT_FOUND';
  end if;

  -- A stage from another pipeline would put the card in a column nobody can see.
  v_stage := (select s.id from pipeline_stages s
               where s.id = p_stage and s.pipeline_id = p_pipeline);
  if v_stage is null then
    v_stage := (select s.id from pipeline_stages s
                 where s.pipeline_id = p_pipeline order by s.position limit 1);
  end if;
  if v_stage is null then raise exception 'PIPELINE_HAS_NO_STAGES'; end if;

  if p_company is not null
     and not exists (select 1 from organizations o where o.id = p_company and o.workspace_id = p_workspace) then
    raise exception 'COMPANY_NOT_FOUND';
  end if;
  if p_person is not null
     and not exists (select 1 from people pe where pe.id = p_person and pe.workspace_id = p_workspace) then
    raise exception 'PERSON_NOT_FOUND';
  end if;

  v_title := nullif(btrim(coalesce(p_title, '')), '');
  if v_title is null and p_company is null and p_person is null then
    raise exception 'NEEDS_A_SUBJECT: give it a name, a company or a person';
  end if;

  insert into pipeline_records (workspace_id, pipeline_id, stage_id, person_id, company_id,
                                title, amount, currency, status, position)
  values (p_workspace, p_pipeline, v_stage, p_person, p_company,
          v_title, p_amount, workspace_currency(p_workspace, null),
          coalesce((select case when s.stage_type = 'open' then 'active' else s.stage_type end
                    from pipeline_stages s where s.id = v_stage), 'active'),
          -- New cards go to the TOP of their column. Appending puts the thing
          -- you just typed below everything you have not looked at in a month.
          coalesce((select min(r.position) from pipeline_records r
                     where r.pipeline_id = p_pipeline and r.stage_id = v_stage), 0) - 1)
  returning id into v_id;

  return v_id;
end $function$;
revoke all on function create_pipeline_record(text, uuid, uuid, uuid, text, numeric, uuid, uuid) from public, anon, authenticated;
grant execute on function create_pipeline_record(text, uuid, uuid, uuid, text, numeric, uuid, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.create_bank_account(p_privy text, p_workspace uuid, p_name text, p_currency text, p_opening numeric, p_institution text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid;
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;
  insert into bank_accounts (workspace_id, name, currency, opening_balance, institution)
  values (p_workspace, coalesce(nullif(p_name,''),'Account'), workspace_currency(p_workspace, p_currency), coalesce(p_opening,0), nullif(p_institution,''))
  returning id into v_id;
  return v_id;
end $function$;
revoke all on function create_bank_account(text, uuid, text, text, numeric, text) from public, anon, authenticated;
grant execute on function create_bank_account(text, uuid, text, text, numeric, text) to service_role;

CREATE OR REPLACE FUNCTION public.save_order(p_privy text, p_workspace uuid, p_id uuid, p_data jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; v_status text; v_was_applied boolean := false; it jsonb; n int := 0;
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;
  v_status := coalesce(nullif(p_data->>'status',''), 'draft');
  if not order_holds_stock(v_status)
     and v_status not in ('draft','pending','cancelled','refunded') then
    raise exception 'INVALID_STATUS';
  end if;

  -- Only on CREATE. Editing an order somebody already has must never be
  -- refused for being over a limit — that would strand rows a workspace is
  -- already holding, uneditable, which is a worse product than one that let
  -- them in.
  if p_id is null then
    perform enforce_record_limit(p_workspace, 1);
    insert into orders (workspace_id, number, organization_id, person_id, status, currency,
                        placed_at, ship_to, notes)
    values (p_workspace, nullif(p_data->>'number',''),
            -- Both ids are re-checked against the workspace, as
            -- create_pipeline_record does: neither column is trusted from the
            -- client, and a foreign id would render as a blank customer forever.
            (select o.id from organizations o where o.id = nullif(p_data->>'organization_id','')::uuid and o.workspace_id = p_workspace),
            (select pe.id from people pe where pe.id = nullif(p_data->>'person_id','')::uuid and pe.workspace_id = p_workspace),
            v_status, workspace_currency(p_workspace, p_data->>'currency'),
            nullif(p_data->>'placed_at','')::date, nullif(p_data->>'ship_to',''), nullif(p_data->>'notes',''))
    returning id into v_id;
  else
    select stock_applied into v_was_applied from orders where id = p_id and workspace_id = p_workspace;
    if v_was_applied is null then raise exception 'NOT_FOUND'; end if;
    -- Give the stock back before the lines change underneath it.
    if v_was_applied then perform apply_order_stock(p_id, false); end if;

    update orders set
      number          = case when p_data ? 'number' then nullif(p_data->>'number','') else number end,
      organization_id = case when p_data ? 'organization_id'
                             then (select o.id from organizations o where o.id = nullif(p_data->>'organization_id','')::uuid and o.workspace_id = p_workspace)
                             else organization_id end,
      person_id       = case when p_data ? 'person_id'
                             then (select pe.id from people pe where pe.id = nullif(p_data->>'person_id','')::uuid and pe.workspace_id = p_workspace)
                             else person_id end,
      status          = case when p_data ? 'status' then v_status else status end,
      currency        = case when p_data ? 'currency' then coalesce(nullif(p_data->>'currency',''), currency) else currency end,
      placed_at       = case when p_data ? 'placed_at' then nullif(p_data->>'placed_at','')::date else placed_at end,
      ship_to         = case when p_data ? 'ship_to' then nullif(p_data->>'ship_to','') else ship_to end,
      notes           = case when p_data ? 'notes' then nullif(p_data->>'notes','') else notes end
     where id = p_id and workspace_id = p_workspace returning id into v_id;
  end if;

  -- Items only when the key is PRESENT, so a status-only update does not wipe
  -- the lines. 0088's rule, applied to a child collection.
  if p_data ? 'items' then
    delete from order_items where order_id = v_id;
    for it in select * from jsonb_array_elements(coalesce(p_data->'items', '[]'::jsonb)) loop
      insert into order_items (order_id, product_id, name, sku, quantity, unit_price, position)
      select v_id,
             pr.id,
             -- Snapshot: the product's name today, kept forever. Falls back to
             -- whatever the client sent when the line is not a catalogue item.
             coalesce(pr.name, nullif(it->>'name',''), 'Item'),
             coalesce(pr.sku, nullif(it->>'sku','')),
             coalesce(nullif(it->>'quantity','')::numeric, 1),
             -- An explicit price wins, so a discount survives; otherwise the
             -- catalogue price at the moment of the order.
             coalesce(nullif(it->>'unit_price','')::numeric, pr.unit_price, 0),
             n
        from (select 1) _
        left join products pr on pr.id = nullif(it->>'product_id','')::uuid
                             and pr.workspace_id = p_workspace;
      n := n + 1;
    end loop;
  end if;

  -- Re-apply if this order's status still holds stock.
  select status into v_status from orders where id = v_id;
  if order_holds_stock(v_status) then perform apply_order_stock(v_id, true); end if;
  return v_id;
end $function$;
revoke all on function save_order(text, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function save_order(text, uuid, uuid, jsonb) to service_role;

notify pgrst, 'reload schema';

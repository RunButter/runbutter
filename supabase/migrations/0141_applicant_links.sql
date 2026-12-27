-- 0141: links that arrive through the public application form.
--
-- apply_to_position stored whatever was typed as a LinkedIn URL, and
-- set_candidate_cv whatever was sent as the CV url. Both are rendered as links
-- (and the CV as an iframe) on the recruiter's screen, so `javascript:…` in
-- either ran a stranger's script in a signed-in session.
--
-- Same signatures, so `create or replace` keeps the grants 0105 decided:
-- both are on its keep_public list because an applicant has no account.

create or replace function applicant_link(p_url text)
returns text language sql immutable set search_path = public as $$
  select case
    when p_url is null or btrim(p_url) = '' then null
    when btrim(p_url) ~* '^https?://[^[:space:]]+$' then left(btrim(p_url), 500)
    -- "linkedin.com/in/jan" is what people actually type.
    when btrim(p_url) ~* '^[a-z0-9-]+(\.[a-z0-9-]+)+(/[^[:space:]]*)?$' then left('https://' || btrim(p_url), 500)
    else null
  end;
$$;
revoke all on function applicant_link(text) from public, anon, authenticated;
grant execute on function applicant_link(text) to service_role;

create or replace function set_candidate_cv(p_candidate_id uuid, p_access_token uuid, p_cv_url text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  -- Only a file in this applicant's own folder of the CV bucket.
  if p_cv_url is null
     or p_cv_url !~* ('^https?://[^[:space:]]+/storage/v1/object/(public/)?candidate-cvs/' || p_candidate_id::text || '/[^[:space:]]+$') then
    return false;
  end if;
  update candidates set cv_url = p_cv_url
   where id = p_candidate_id and access_token = p_access_token;
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

create or replace function apply_to_position(
  p_position_id uuid, p_full_name text, p_email text, p_phone text, p_linkedin text, p_source text,
  p_utm_source text, p_utm_medium text, p_utm_campaign text, p_referrer text, p_tracking_link_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_company uuid; v_title text; v_id uuid; v_token uuid;
begin
  select company_id, title into v_company, v_title from positions where id = p_position_id;
  if v_company is null then raise exception 'Position not found'; end if;
  -- Honour the plan candidate cap, but fail OPEN (as the old client did) if the
  -- cap function is absent, so infra gaps never block a genuine applicant.
  begin
    if not company_can_accept_candidate(v_company) then
      raise exception 'This position is no longer accepting applications.';
    end if;
  exception
    when undefined_function then null;
  end;

  insert into candidates (
    company_id, position_id, full_name, email, phone, linkedin_url, status,
    source, utm_source, utm_medium, utm_campaign, referrer, tracking_link_id
  ) values (
    v_company, p_position_id, p_full_name, p_email, nullif(p_phone,''), applicant_link(p_linkedin),
    'applied', coalesce(nullif(p_source,''),'direct'), p_utm_source, p_utm_medium,
    p_utm_campaign, p_referrer, p_tracking_link_id
  ) returning id, access_token into v_id, v_token;

  insert into activity_log (company_id, candidate_id, action, details)
  values (v_company, v_id, 'application_submitted',
          jsonb_build_object('position_title', v_title, 'cv_uploaded', true));

  return jsonb_build_object('id', v_id, 'access_token', v_token);
end $$;

-- Links already stored that could never be opened safely.
update candidates set linkedin_url = null where linkedin_url ~* '^[[:space:]]*(javascript|data|vbscript):';
update candidates set cv_url = null where cv_url is not null and cv_url !~* '^https?://';

notify pgrst, 'reload schema';

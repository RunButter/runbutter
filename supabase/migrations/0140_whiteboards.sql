-- ============================================================================
-- RunButter — 0140_whiteboards.sql
-- Maps become Whiteboards: the same canvas (0067), plus a linked customer and a
-- thumbnail the gallery can draw without downloading every board.
--
-- WHY NOT A NEW TABLE. A whiteboard is a mind map with more node types (sticky,
-- frame, text). The graph is still React Flow's own { nodes, edges } shape and
-- still loaded and saved whole, so a second table would be the same row twice.
--
-- THE PREVIEW IS COMPUTED IN SQL, NEVER STORED. get_mind_maps returns, per board,
-- at most 80 nodes reduced to type, position, size, colour and the first 40
-- characters of text. A stored thumbnail would be a second copy of the board that
-- drifts the moment a client forgets to refresh it, and an image blob in the list
-- query is exactly the payload 0067's list was written to avoid.
--
-- THE CUSTOMER IS CHECKED AGAINST THE BOARD'S WORKSPACE. organization_id is a real
-- foreign key, but a FK proves the company EXISTS, not that it is OURS — without
-- the check a board could be linked to another tenant's company and the gallery
-- would print that company's name.
-- create_mind_map is NOT changed (adding parameters would make an overload); a
-- board made from a template goes through create_whiteboard instead.
-- ============================================================================

alter table mind_maps add column if not exists organization_id uuid references organizations(id) on delete set null;
create index if not exists idx_mind_maps_org on mind_maps(organization_id) where organization_id is not null;

create or replace function mind_map_preview(p_graph jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    't', coalesce(n->>'type', 'box'),
    'x', round(coalesce((n->'position'->>'x')::numeric, 0)),
    'y', round(coalesce((n->'position'->>'y')::numeric, 0)),
    'w', round(coalesce((n->'style'->>'width')::numeric, (n->>'width')::numeric, (n->'measured'->>'width')::numeric,
              case coalesce(n->>'type','box') when 'sticky' then 160 when 'frame' then 420 when 'text' then 220 else 180 end)),
    'h', round(coalesce((n->'style'->>'height')::numeric, (n->>'height')::numeric, (n->'measured'->>'height')::numeric,
              case coalesce(n->>'type','box') when 'sticky' then 110 when 'frame' then 300 when 'text' then 32 else 56 end)),
    'c', n->'data'->>'color',
    'l', left(coalesce(n->'data'->>'label', ''), 40)
  )), '[]'::jsonb)
  from (
    select n from jsonb_array_elements(case when jsonb_typeof(p_graph->'nodes') = 'array' then p_graph->'nodes' else '[]'::jsonb end) n
    limit 80
  ) s
$$;

create or replace function get_mind_maps(p_privy text, p_workspace uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.updated_at desc) from (
    select m.id, m.title, m.created_at, m.updated_at,
           coalesce(jsonb_array_length(m.graph->'nodes'), 0) as node_count,
           coalesce(jsonb_array_length(m.graph->'edges'), 0) as edge_count,
           m.organization_id,
           o.name as organization_name,
           o.domain as organization_domain,
           mind_map_preview(m.graph) as preview
    from mind_maps m
    left join organizations o on o.id = m.organization_id and o.workspace_id = m.workspace_id
    where m.workspace_id = p_workspace
    order by m.updated_at desc
  ) x), '[]'::jsonb);
end $$;

create or replace function get_mind_map(p_privy text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ws uuid; v_out jsonb;
begin
  select workspace_id into v_ws from mind_maps where id = p_id;
  if v_ws is null or not is_workspace_member(v_ws, p_privy) then
    raise exception 'NOT_FOUND_OR_FORBIDDEN';
  end if;
  select jsonb_build_object('id', m.id, 'title', m.title, 'graph', m.graph,
                            'updated_at', m.updated_at,
                            'organization_id', m.organization_id,
                            'organization_name', o.name)
    into v_out
    from mind_maps m
    left join organizations o on o.id = m.organization_id and o.workspace_id = m.workspace_id
   where m.id = p_id;
  return v_out;
end $$;

create or replace function create_whiteboard(
  p_privy text, p_workspace uuid, p_title text default null,
  p_graph jsonb default null, p_organization uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not is_workspace_member(p_workspace, p_privy) then raise exception 'NOT_A_MEMBER'; end if;
  if p_graph is not null then
    if jsonb_typeof(p_graph) <> 'object'
       or jsonb_typeof(p_graph->'nodes') <> 'array'
       or jsonb_typeof(p_graph->'edges') <> 'array' then
      raise exception 'BAD_GRAPH';
    end if;
    if pg_column_size(p_graph) > 2 * 1024 * 1024 then raise exception 'GRAPH_TOO_LARGE'; end if;
  end if;
  if p_organization is not null and not exists (
    select 1 from organizations where id = p_organization and workspace_id = p_workspace
  ) then
    raise exception 'UNKNOWN_COMPANY';
  end if;
  insert into mind_maps (workspace_id, title, graph, organization_id, created_by)
  values (p_workspace, coalesce(nullif(trim(p_title), ''), 'Untitled board'),
          coalesce(p_graph, '{"nodes":[],"edges":[]}'::jsonb), p_organization, p_privy)
  returning id into v_id;
  return v_id;
end $$;

-- NULL clears the link: this is a dedicated setter for exactly that reason (the
-- 0130 close-date lesson — a parameter on save_mind_map could never say "unset").
create or replace function set_mind_map_company(p_privy text, p_id uuid, p_organization uuid default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_ws uuid;
begin
  select workspace_id into v_ws from mind_maps where id = p_id;
  if v_ws is null or not is_workspace_member(v_ws, p_privy) then
    raise exception 'NOT_FOUND_OR_FORBIDDEN';
  end if;
  if p_organization is not null and not exists (
    select 1 from organizations where id = p_organization and workspace_id = v_ws
  ) then
    raise exception 'UNKNOWN_COMPANY';
  end if;
  update mind_maps set organization_id = p_organization, updated_at = now() where id = p_id;
  return true;
end $$;

revoke all on function mind_map_preview(jsonb)                                   from public, anon, authenticated;
revoke all on function get_mind_maps(text, uuid)                                 from public, anon, authenticated;
revoke all on function get_mind_map(text, uuid)                                  from public, anon, authenticated;
revoke all on function create_whiteboard(text, uuid, text, jsonb, uuid)          from public, anon, authenticated;
revoke all on function set_mind_map_company(text, uuid, uuid)                    from public, anon, authenticated;
grant execute on function mind_map_preview(jsonb)                                to service_role;
grant execute on function get_mind_maps(text, uuid)                              to service_role;
grant execute on function get_mind_map(text, uuid)                               to service_role;
grant execute on function create_whiteboard(text, uuid, text, jsonb, uuid)       to service_role;
grant execute on function set_mind_map_company(text, uuid, uuid)                 to service_role;

notify pgrst, 'reload schema';

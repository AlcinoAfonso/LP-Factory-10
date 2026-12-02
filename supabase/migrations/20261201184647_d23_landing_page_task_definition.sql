alter table public.account_landing_page_records
  add column creation_brief jsonb,
  add constraint account_landing_page_records_creation_brief check (
    creation_brief is null or (
      version_number is null and name is not null
      and jsonb_typeof(creation_brief) = 'object'
      and jsonb_typeof(creation_brief -> 'tasks') = 'object'
      and jsonb_typeof(creation_brief #> '{officialNiche,description}') = 'string'
      and jsonb_typeof(creation_brief #> '{officialNiche,revision}') = 'string'
    ) is true
  );

create function public.create_account_landing_page_brief_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid, p_name text, p_brief jsonb
) returns uuid
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1
    from public.accounts a join public.account_users m on m.account_id = a.id
   where a.id = p_account_id and a.status = 'active'
     and m.user_id = p_actor_id and m.status = 'active'
     and m.role in ('owner', 'admin', 'editor')
   for share of a, m;
  if not found then
    raise exception 'landing_page_access_denied' using errcode = '42501';
  end if;

  if nullif(btrim(p_name), '') is null or p_brief is null then
    raise exception 'landing_page_invalid_brief' using errcode = '22023';
  end if;

  insert into public.account_landing_page_records
    (id, account_id, landing_page_id, status, name, creation_brief, created_by)
  values (p_landing_page_id, p_account_id, p_landing_page_id, 'draft', btrim(p_name), p_brief, p_actor_id)
  on conflict (id) do nothing;

  if found then
    insert into public.audit_logs
      (table_name, record_id, action, event, user_id, actor_user_id, account_id)
    values ('account_landing_page_records', p_landing_page_id, 'insert',
            'landing_page_created', p_actor_id, p_actor_id, p_account_id);
  elsif not exists (
    select 1 from public.account_landing_page_records
     where account_id = p_account_id and identity_id = p_landing_page_id
       and created_by = p_actor_id and name = btrim(p_name) and creation_brief = p_brief
  ) then
    raise exception 'landing_page_identity_conflict' using errcode = '23505';
  end if;

  return p_landing_page_id;
end;
$$;

create function public.rename_account_landing_page_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid, p_name text
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  current_name text;
  next_name text := nullif(btrim(p_name), '');
begin
  perform 1
    from public.accounts a join public.account_users m on m.account_id = a.id
   where a.id = p_account_id and a.status = 'active'
     and m.user_id = p_actor_id and m.status = 'active'
     and m.role in ('owner', 'admin', 'editor')
   for share of a, m;
  if not found then
    raise exception 'landing_page_access_denied' using errcode = '42501';
  end if;

  if next_name is null then
    raise exception 'landing_page_invalid_name' using errcode = '22023';
  end if;

  select name into current_name from public.account_landing_page_records
   where account_id = p_account_id and identity_id = p_landing_page_id
   for update;
  if not found then
    raise exception 'landing_page_not_found' using errcode = 'P0002';
  end if;

  if current_name is distinct from next_name then
    update public.account_landing_page_records set name = next_name
     where account_id = p_account_id and identity_id = p_landing_page_id;
    insert into public.audit_logs
      (table_name, record_id, action, event, user_id, actor_user_id, account_id)
    values ('account_landing_page_records', p_landing_page_id, 'update',
            'landing_page_renamed', p_actor_id, p_actor_id, p_account_id);
  end if;

  return next_name;
end;
$$;

revoke all on function public.create_account_landing_page_brief_v1(uuid, uuid, uuid, text, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.rename_account_landing_page_v1(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;

do $$
declare
  role_name text;
begin
  foreach role_name in array array['ai_readonly', 'readonly'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on function public.create_account_landing_page_brief_v1(uuid,uuid,uuid,text,jsonb) from %I', role_name);
      execute format('revoke all on function public.rename_account_landing_page_v1(uuid,uuid,uuid,text) from %I', role_name);
    end if;
  end loop;
end;
$$;

grant execute on function public.create_account_landing_page_brief_v1(uuid, uuid, uuid, text, jsonb)
  to service_role;
grant execute on function public.rename_account_landing_page_v1(uuid, uuid, uuid, text)
  to service_role;

-- A confirmed management name survives the first delivery, including in-flight legacy LPs.
create or replace function public.append_account_landing_page_version_v1(
  p_account_id uuid, p_landing_page_id uuid, p_version_id uuid, p_actor_id uuid,
  p_name text, p_niche_description text, p_tasks jsonb, p_context_snapshot jsonb,
  p_origin text, p_entry_file text, p_files text[]
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  existing public.account_landing_page_records%rowtype;
  next_version integer;
  saved_at timestamptz;
begin
  perform 1
    from public.accounts a join public.account_users m on m.account_id = a.id
   where a.id = p_account_id and a.status = 'active'
     and m.user_id = p_actor_id and m.status = 'active'
     and m.role in ('owner', 'admin', 'editor')
   for share of a, m;
  if not found then
    raise exception 'landing_page_access_denied' using errcode = '42501';
  end if;

  perform 1 from public.account_landing_page_records
   where account_id = p_account_id and identity_id = p_landing_page_id
   for update;
  if not found then
    raise exception 'landing_page_not_found' using errcode = 'P0002';
  end if;

  if nullif(btrim(p_name), '') is null
     or p_files is null or cardinality(p_files) = 0
     or (p_entry_file ~* '[.]html?$' and p_entry_file = any (p_files)) is not true
     or cardinality(p_files) <> (select count(distinct f.path) from unnest(p_files) as f(path))
     or exists (
       select 1 from unnest(p_files) as f(path)
        where f.path = '' or f.path ~ '(^/|/$|//|(^|/)[.]{1,2}(/|$)|[[:cntrl:]%?#])'
          or strpos(f.path, chr(92)) > 0 or octet_length(f.path) > 913
     ) then
    raise exception 'landing_page_invalid_manifest' using errcode = '22023';
  end if;

  select * into existing from public.account_landing_page_records where id = p_version_id;
  if found then
    if existing.version_number is not null and
       (existing.account_id, existing.landing_page_id, existing.created_by,
        existing.suggested_name, existing.niche_description, existing.tasks, existing.context_snapshot,
        existing.version_origin, existing.entry_file, existing.files)
       is not distinct from
       (p_account_id, p_landing_page_id, p_actor_id, btrim(p_name), p_niche_description,
        p_tasks, p_context_snapshot, p_origin, p_entry_file, p_files) then
      return existing.version_number;
    end if;
    raise exception 'landing_page_version_conflict' using errcode = '23505';
  end if;

  if exists (
    select 1 from unnest(p_files) as f(path)
     where not exists (
       select 1 from storage.objects o
        where o.bucket_id = 'landing-page-version-files'
          and o.name = p_account_id::text || '/' || p_landing_page_id::text ||
                       '/' || p_version_id::text || '/' || f.path
     )
  ) then
    raise exception 'landing_page_files_missing' using errcode = '22023';
  end if;

  select coalesce(max(version_number), 0) + 1 into next_version
    from public.account_landing_page_records
   where account_id = p_account_id and landing_page_id = p_landing_page_id;

  saved_at := clock_timestamp();
  insert into public.account_landing_page_records
    (id, account_id, landing_page_id, version_number, suggested_name, niche_description, tasks,
     context_snapshot, version_origin, entry_file, files, created_by, created_at)
  values
    (p_version_id, p_account_id, p_landing_page_id, next_version, btrim(p_name), p_niche_description,
     p_tasks, p_context_snapshot, p_origin, p_entry_file, p_files, p_actor_id, saved_at);

  if next_version = 1 then
    update public.account_landing_page_records set name = btrim(p_name)
     where account_id = p_account_id and identity_id = p_landing_page_id and name is null;
  end if;

  insert into public.audit_logs
    (table_name, record_id, action, event, user_id, actor_user_id, account_id, changes_json)
  values ('account_landing_page_records', p_version_id, 'insert', 'landing_page_version_saved',
          p_actor_id, p_actor_id, p_account_id,
          jsonb_build_object('landing_page_id', p_landing_page_id, 'version_number', next_version,
                             'origin', p_origin, 'executed_by_ai', p_origin in ('ai_generation', 'ai_adjustment')));

  return next_version;
end;
$$;

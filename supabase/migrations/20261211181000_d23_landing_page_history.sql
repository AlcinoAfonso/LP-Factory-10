begin;

alter table public.account_landing_page_records
  add column recovered_from_version_id uuid,
  add column manual_save_leases jsonb,
  add constraint account_landing_page_records_version_scope unique (account_id, landing_page_id, id),
  add constraint account_landing_page_records_recovery_source_fk
    foreign key (account_id, landing_page_id, recovered_from_version_id)
    references public.account_landing_page_records (account_id, landing_page_id, id) on delete restrict,
  add constraint account_landing_page_records_history_shape check (
    (manual_save_leases is null or (version_number is null and jsonb_typeof(manual_save_leases) = 'object'))
    and (recovered_from_version_id is null or
      (version_number is not null and version_origin = 'recovery' and recovered_from_version_id <> id))
  ),
  drop constraint account_landing_page_records_shape,
  add constraint account_landing_page_records_shape check (
    (case when version_number is null then
      id = landing_page_id and status in ('draft', 'archived')
      and (name is null or btrim(name) <> '')
      and suggested_name is null and niche_description is null and tasks is null and context_snapshot is null
      and version_origin is null and entry_file is null and files is null
    else
      id <> landing_page_id and version_number > 0 and name is null and status is null
      and btrim(suggested_name) <> '' and btrim(niche_description) <> '' and jsonb_typeof(tasks) = 'object'
      and jsonb_typeof(context_snapshot) = 'object'
      and version_origin in ('ai_generation', 'ai_adjustment', 'manual_edit', 'recovery')
      and entry_file ~* '[.]html?$' and entry_file = any (files)
    end) is true
  );

create function public.check_landing_page_history_actor(p_account_id uuid, p_actor_id uuid)
returns void language plpgsql set search_path = ''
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
end;
$$;

create function public.set_account_landing_page_archived_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid, p_archived boolean
) returns text language plpgsql security definer set search_path = ''
as $$
declare
  current_page public.account_landing_page_records%rowtype;
  next_status text;
begin
  perform public.check_landing_page_history_actor(p_account_id, p_actor_id);
  if p_archived is null then
    raise exception 'landing_page_invalid_state' using errcode = '22023';
  end if;
  next_status := case when p_archived then 'archived' else 'draft' end;
  select * into current_page from public.account_landing_page_records
   where account_id = p_account_id and identity_id = p_landing_page_id
   for no key update nowait;
  if not found then
    raise exception 'landing_page_not_found' using errcode = 'P0002';
  end if;
  if current_page.status = next_status then
    return next_status;
  end if;

  if p_archived and (
    exists (select 1 from jsonb_each_text(current_page.manual_save_leases) as lease
             where lease.value::timestamptz > clock_timestamp())
    or exists (
      select 1 from public.account_dialogues
       where account_id = p_account_id and landing_page_identity_id = p_landing_page_id
         and origin = 'landing_page_creative'
         and (pending_turn_token is not null or
              (creative_generation_id is not null and not creative_occurrence_closed))
    )
  ) then
    raise exception 'landing_page_busy' using errcode = '55000';
  end if;

  update public.account_landing_page_records set status = next_status, manual_save_leases = null
   where id = current_page.id;
  insert into public.audit_logs
    (table_name, record_id, action, event, user_id, actor_user_id, account_id, changes_json)
  values ('account_landing_page_records', current_page.id, 'update',
          case when p_archived then 'landing_page_archived' else 'landing_page_unarchived' end,
          p_actor_id, p_actor_id, p_account_id,
          jsonb_build_object('from', current_page.status, 'to', next_status));
  return next_status;
exception when lock_not_available then
  raise exception 'landing_page_busy' using errcode = '55000';
end;
$$;

-- A lease covers materialization and Storage writes outside the database transaction.
-- The function runtime is capped at 300 seconds. Separate leases preserve concurrent saves.
create function public.set_landing_page_manual_save_lease_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid, p_lease_id uuid, p_active boolean
) returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  current_page public.account_landing_page_records%rowtype;
  live_leases jsonb;
begin
  perform public.check_landing_page_history_actor(p_account_id, p_actor_id);
  if p_lease_id is null or p_active is null then
    raise exception 'landing_page_invalid_lease' using errcode = '22023';
  end if;
  select * into current_page from public.account_landing_page_records
   where account_id = p_account_id and identity_id = p_landing_page_id
   for no key update;
  if not found then
    raise exception 'landing_page_not_found' using errcode = 'P0002';
  end if;
  if p_active and current_page.status = 'archived' then
    raise exception 'landing_page_archived' using errcode = '55000';
  end if;
  select coalesce(jsonb_object_agg(lease.key, lease.value), '{}'::jsonb) into live_leases
    from jsonb_each_text(current_page.manual_save_leases) as lease
   where lease.value::timestamptz > clock_timestamp();
  if p_active then
    live_leases := live_leases || jsonb_build_object(p_lease_id::text, clock_timestamp() + interval '6 minutes');
  else
    live_leases := live_leases - p_lease_id::text;
  end if;
  update public.account_landing_page_records set manual_save_leases = nullif(live_leases, '{}'::jsonb)
   where id = current_page.id;
  return true;
end;
$$;

create function public.recover_account_landing_page_version_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid, p_source_id uuid, p_version_id uuid
) returns integer language plpgsql security definer set search_path = ''
as $$
declare
  page_status text;
  source_version public.account_landing_page_records%rowtype;
  existing public.account_landing_page_records%rowtype;
  latest_number integer;
  saved_number integer;
begin
  perform public.check_landing_page_history_actor(p_account_id, p_actor_id);
  select status into page_status from public.account_landing_page_records
   where account_id = p_account_id and identity_id = p_landing_page_id
   for update;
  if not found then
    raise exception 'landing_page_not_found' using errcode = 'P0002';
  end if;
  if page_status = 'archived' then
    raise exception 'landing_page_archived' using errcode = '55000';
  end if;

  select * into source_version from public.account_landing_page_records
   where account_id = p_account_id and landing_page_id = p_landing_page_id
     and id = p_source_id and version_number is not null;
  if not found then
    raise exception 'landing_page_not_found' using errcode = 'P0002';
  end if;
  select * into existing from public.account_landing_page_records where id = p_version_id;
  if found then
    if existing.version_origin = 'recovery' and
       (existing.account_id, existing.landing_page_id, existing.created_by, existing.recovered_from_version_id)
       is not distinct from (p_account_id, p_landing_page_id, p_actor_id, p_source_id) then
      return existing.version_number;
    end if;
    raise exception 'landing_page_version_conflict' using errcode = '23505';
  end if;

  select max(version_number) into latest_number
    from public.account_landing_page_records
   where account_id = p_account_id and landing_page_id = p_landing_page_id;
  if source_version.version_number = latest_number then
    raise exception 'landing_page_source_is_latest' using errcode = '22023';
  end if;
  saved_number := public.append_account_landing_page_version_v1(
    p_account_id, p_landing_page_id, p_version_id, p_actor_id, source_version.suggested_name,
    source_version.niche_description, source_version.tasks, source_version.context_snapshot,
    'recovery', source_version.entry_file, source_version.files
  );
  update public.account_landing_page_records set recovered_from_version_id = p_source_id
   where id = p_version_id;
  return saved_number;
end;
$$;

-- The existing append RPC already locks the identity before assigning a version number.
-- This guard also covers older app instances while Production rolls forward.
create function public.guard_archived_landing_page_record()
returns trigger language plpgsql set search_path = ''
as $$
declare
  page_status text;
begin
  if tg_op = 'UPDATE' then
    if old.version_number is null and old.status = 'archived' and new.name is distinct from old.name then
      raise exception 'landing_page_archived' using errcode = '55000';
    end if;
  elsif new.version_number is not null then
    select status into page_status from public.account_landing_page_records
     where account_id = new.account_id and identity_id = new.landing_page_id for no key update;
    if page_status = 'archived' then
      raise exception 'landing_page_archived' using errcode = '55000';
    end if;
  end if;
  return new;
end;
$$;

create trigger guard_archived_landing_page_record
before insert or update of name on public.account_landing_page_records
for each row execute function public.guard_archived_landing_page_record();

-- A claim takes the identity lock while holding the dialogue lock. Archiving
-- reads committed dialogue state without locking that row, so the order cannot cycle.
create function public.guard_archived_landing_page_dialogue()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  page_status text;
begin
  if new.origin <> 'landing_page_creative' then
    return new;
  end if;
  if tg_op = 'UPDATE' and
      (new.pending_turn_token is null or new.pending_turn_token is not distinct from old.pending_turn_token) and
      (new.creative_generation_id is null or new.creative_generation_id is not distinct from old.creative_generation_id) then
    return new;
  end if;
  select status into page_status from public.account_landing_page_records
   where account_id = new.account_id and identity_id = new.landing_page_identity_id for no key update;
  if page_status = 'archived' then
    raise exception 'landing_page_archived' using errcode = '55000';
  end if;
  return new;
end;
$$;

create trigger guard_archived_landing_page_dialogue
before insert or update of pending_turn_token, creative_generation_id on public.account_dialogues
for each row execute function public.guard_archived_landing_page_dialogue();

do $$
declare
  signature text;
  role_name text;
begin
  foreach signature in array array[
    'check_landing_page_history_actor(uuid,uuid)',
    'set_account_landing_page_archived_v1(uuid,uuid,uuid,boolean)',
    'set_landing_page_manual_save_lease_v1(uuid,uuid,uuid,uuid,boolean)',
    'recover_account_landing_page_version_v1(uuid,uuid,uuid,uuid,uuid)',
    'guard_archived_landing_page_record()',
    'guard_archived_landing_page_dialogue()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', signature);
    foreach role_name in array array['ai_readonly', 'readonly'] loop
      if exists (select 1 from pg_roles where rolname = role_name) then
        execute format('revoke all on function public.%s from %I', signature, role_name);
      end if;
    end loop;
  end loop;
end;
$$;

grant execute on function public.set_account_landing_page_archived_v1(uuid,uuid,uuid,boolean),
  public.set_landing_page_manual_save_lease_v1(uuid,uuid,uuid,uuid,boolean),
  public.recover_account_landing_page_version_v1(uuid,uuid,uuid,uuid,uuid) to service_role;

commit;

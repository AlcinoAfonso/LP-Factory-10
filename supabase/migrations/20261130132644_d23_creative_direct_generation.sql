begin;

-- Keep existing approvals and histories. A direct click authorizes generation without a fabricated synthesis.
alter table public.account_dialogues
  drop constraint account_dialogues_creative_shape,
  add constraint account_dialogues_creative_shape check (
    (case when origin = 'landing_page_creative' then
      landing_page_identity_id is not null and id = landing_page_identity_id
      and creative_niche_description is not null and btrim(creative_niche_description) <> ''
      and (num_nonnulls(creative_approved_message_id, creative_approved_by, creative_approved_at) in (0, 3)
        or (creative_approved_message_id is null and num_nonnulls(creative_approved_by, creative_approved_at) = 2
          and pending_turn_token is null))
      and (creative_generation_state is null and
           num_nonnulls(creative_generation_id, creative_generation_started_at, creative_delivery) = 0
        or creative_generation_id is not null and creative_approved_by is not null
           and creative_environment is not null
           and (case creative_generation_state
             when 'generating' then creative_generation_started_at is not null and creative_delivery is null
             when 'saving' then jsonb_typeof(creative_delivery) = 'object'
             when 'saved' then creative_generation_started_at is null and creative_delivery is null
             when 'failed' then creative_generation_started_at is null
             when 'uncertain' then creative_generation_started_at is null
             else false end))
      and (not creative_occurrence_closed or coalesce(creative_generation_state in ('saved', 'failed'), false))
    else
      num_nonnulls(landing_page_identity_id, creative_niche_description,
                   creative_approved_message_id, creative_approved_by, creative_approved_at,
                   creative_environment, creative_generation_id, creative_generation_state,
                   creative_generation_started_at, creative_delivery) = 0
      and cardinality(creative_failed_turn_ids) = 0 and not creative_occurrence_closed
    end) is true
  );

-- Preserve the old contracts, but never accept a new turn or synthesis approval after direct authorization.
create or replace function public.claim_landing_page_creative_turn_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid, p_message_id uuid, p_message text, p_environment text
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  perform 1 from public.account_dialogues d
    join public.accounts a on a.id = d.account_id
    join public.account_users m on m.account_id = a.id
   where d.account_id = p_account_id and d.landing_page_identity_id = p_landing_page_id
     and d.origin = 'landing_page_creative' and d.ended_at is null
     and d.pending_turn_token is null and d.creative_approved_by is null
     and (d.creative_environment is null or d.creative_environment = p_environment)
     and a.status = 'active' and m.user_id = p_actor_id and m.status = 'active'
     and m.role in ('owner', 'admin', 'editor')
   for update of d;
  if not found or p_message_id is null or nullif(btrim(p_message), '') is null
    or (p_environment in ('development', 'preview', 'production')) is not true then
    return false;
  end if;

  insert into public.account_pending_setup_messages (id, creative_dialogue_id, ordinal, role, content)
  select p_message_id, p_landing_page_id, coalesce(max(ordinal), 0) + 1, 'user', p_message
    from public.account_pending_setup_messages where creative_dialogue_id = p_landing_page_id
  on conflict (id) do nothing;
  if not found then return false; end if;

  update public.account_dialogues set pending_turn_token = p_message_id,
    pending_turn_started_at = clock_timestamp(), creative_environment = p_environment
   where id = p_landing_page_id;
  return true;
end;
$$;

create or replace function public.complete_landing_page_creative_turn_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid,
  p_message_id uuid, p_reply_id uuid, p_reply text, p_synthesis boolean
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  perform 1 from public.account_dialogues d
    join public.accounts a on a.id = d.account_id
    join public.account_users m on m.account_id = a.id
   where d.account_id = p_account_id and d.landing_page_identity_id = p_landing_page_id
     and d.origin = 'landing_page_creative' and d.ended_at is null
     and d.pending_turn_token = p_message_id and d.creative_approved_by is null
     and a.status = 'active' and m.user_id = p_actor_id and m.status = 'active'
     and m.role in ('owner', 'admin', 'editor')
   for update of d;
  if not found or p_reply_id is null or nullif(btrim(p_reply), '') is null or p_synthesis is null then
    return false;
  end if;

  insert into public.account_pending_setup_messages (id, creative_dialogue_id, ordinal, role, content, creative_synthesis)
  select p_reply_id, p_landing_page_id, coalesce(max(ordinal), 0) + 1, 'assistant', p_reply, p_synthesis
    from public.account_pending_setup_messages where creative_dialogue_id = p_landing_page_id;

  update public.account_dialogues set pending_turn_token = null, pending_turn_started_at = null
   where id = p_landing_page_id;
  return true;
end;
$$;

create or replace function public.approve_landing_page_creative_tasks_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid, p_message_id uuid,
  p_generation_id uuid, p_environment text
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  dialogue public.account_dialogues%rowtype;
  latest public.account_pending_setup_messages%rowtype;
begin
  if not exists (
    select 1 from public.accounts a join public.account_users m on m.account_id = a.id
    where a.id = p_account_id and a.status = 'active' and m.user_id = p_actor_id
      and m.status = 'active' and m.role in ('owner', 'admin', 'editor')
  ) then
    raise exception 'landing_page_access_denied' using errcode = '42501';
  end if;

  select * into dialogue from public.account_dialogues
   where account_id = p_account_id and landing_page_identity_id = p_landing_page_id
     and origin = 'landing_page_creative' and ended_at is null for update;
  if not found or dialogue.pending_turn_token is not null or dialogue.creative_generation_state is not null
    or p_message_id is null or p_generation_id is null or p_generation_id = p_landing_page_id
    or p_environment is distinct from dialogue.creative_environment
    or dialogue.creative_environment is null
    or (dialogue.creative_approved_message_id is null and dialogue.creative_approved_by is not null)
    or (dialogue.creative_approved_message_id is not null and dialogue.creative_approved_message_id <> p_message_id)
    or exists (select 1 from public.account_landing_page_records v
      where v.account_id = p_account_id and v.landing_page_id = p_landing_page_id and v.version_number is not null) then
    return false;
  end if;

  select * into latest from public.account_pending_setup_messages
   where creative_dialogue_id = p_landing_page_id order by ordinal desc limit 1;
  if not found or not latest.creative_synthesis or latest.id <> p_message_id then
    return false;
  end if;
  update public.account_dialogues set
    creative_approved_message_id = latest.id, creative_approved_at = coalesce(dialogue.creative_approved_at, clock_timestamp()),
    creative_approved_by = coalesce(dialogue.creative_approved_by, p_actor_id),
    creative_generation_id = p_generation_id, creative_generation_state = 'generating',
    creative_generation_started_at = clock_timestamp()
   where id = dialogue.id;
  return true;
end;
$$;

create function public.claim_landing_page_creative_generation_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid,
  p_generation_id uuid, p_environment text
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  dialogue public.account_dialogues%rowtype;
begin
  perform 1 from public.accounts a join public.account_users m on m.account_id = a.id
   where a.id = p_account_id and a.status = 'active' and m.user_id = p_actor_id
     and m.status = 'active' and m.role in ('owner', 'admin', 'editor')
   for share of a, m;
  if not found then
    raise exception 'landing_page_access_denied' using errcode = '42501';
  end if;

  select * into dialogue from public.account_dialogues
   where account_id = p_account_id and landing_page_identity_id = p_landing_page_id
     and origin = 'landing_page_creative' and ended_at is null for update;
  if not found or dialogue.pending_turn_token is not null or dialogue.creative_generation_state is not null
    or p_generation_id is null or p_generation_id = p_landing_page_id
    or (p_environment in ('development', 'preview', 'production')) is not true
    or (dialogue.creative_environment is not null and dialogue.creative_environment <> p_environment)
    or exists (select 1 from public.account_landing_page_records v
      where v.account_id = p_account_id and v.landing_page_id = p_landing_page_id and v.version_number is not null) then
    return false;
  end if;

  update public.account_dialogues set
    creative_approved_at = coalesce(dialogue.creative_approved_at, clock_timestamp()),
    creative_approved_by = coalesce(dialogue.creative_approved_by, p_actor_id),
    creative_environment = p_environment,
    creative_generation_id = p_generation_id, creative_generation_state = 'generating',
    creative_generation_started_at = clock_timestamp()
   where id = dialogue.id;
  return true;
end;
$$;

revoke all on function public.claim_landing_page_creative_generation_v1(uuid,uuid,uuid,uuid,text)
  from public, anon, authenticated, service_role;
do $$
declare
  role_name text;
begin
  foreach role_name in array array['ai_readonly', 'readonly'] loop
    if to_regrole(role_name) is not null then
      execute format('revoke all on function public.claim_landing_page_creative_generation_v1(uuid,uuid,uuid,uuid,text) from %I', role_name);
    end if;
  end loop;
end;
$$;
grant execute on function public.claim_landing_page_creative_generation_v1(uuid,uuid,uuid,uuid,text) to service_role;

notify pgrst, 'reload schema';

commit;

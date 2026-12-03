begin;

alter table public.account_dialogues
  add column landing_page_identity_id uuid unique,
  add column creative_niche_description text,
  add column creative_approved_message_id uuid,
  add column creative_approved_by uuid references auth.users(id) on delete restrict,
  add column creative_approved_at timestamptz,
  add column creative_environment text check (creative_environment in ('development', 'preview', 'production')),
  add column creative_failed_turn_ids uuid[] not null default '{}',
  add column creative_generation_id uuid,
  add column creative_generation_state text,
  add column creative_generation_started_at timestamptz,
  add column creative_delivery jsonb,
  add column creative_occurrence_closed boolean not null default false,
  drop constraint account_dialogues_origin_check,
  add constraint account_dialogues_origin_check
    check (origin in ('pending_setup', 'account_niche', 'landing_page_creative')),
  add constraint account_dialogues_landing_page_identity_fk
    foreign key (account_id, landing_page_identity_id)
    references public.account_landing_page_records(account_id, identity_id) on delete restrict,
  add constraint account_dialogues_creative_shape check (
    (case when origin = 'landing_page_creative' then
      landing_page_identity_id is not null and id = landing_page_identity_id
      and creative_niche_description is not null and btrim(creative_niche_description) <> ''
      and num_nonnulls(creative_approved_message_id, creative_approved_by, creative_approved_at) in (0, 3)
      and (creative_generation_state is null and
           num_nonnulls(creative_generation_id, creative_generation_started_at, creative_delivery) = 0
        or creative_generation_id is not null and creative_approved_message_id is not null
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

alter table public.account_pending_setup_messages
  add column creative_dialogue_id uuid references public.account_dialogues(landing_page_identity_id) on delete restrict,
  add column creative_synthesis boolean not null default false,
  add constraint account_messages_creative_ordinal_key unique (creative_dialogue_id, ordinal),
  add constraint account_messages_creative_approval_key unique (id, creative_dialogue_id),
  drop constraint account_messages_one_journey_check,
  add constraint account_messages_one_journey_check
    check (num_nonnulls(conversation_id, dialogue_id, creative_dialogue_id) = 1),
  drop constraint account_pending_setup_messages_content_chk,
  add constraint account_pending_setup_messages_content_chk
    check (char_length(btrim(content)) >= 1
      and (creative_dialogue_id is not null or char_length(btrim(content)) <= 4000)),
  add constraint account_messages_creative_synthesis_check
    check (not creative_synthesis or (creative_dialogue_id is not null and role = 'assistant'));

alter table public.account_dialogues
  add constraint account_dialogues_creative_approval_fk
    foreign key (creative_approved_message_id, landing_page_identity_id)
    references public.account_pending_setup_messages(id, creative_dialogue_id) on delete restrict;

-- Reuse the identity writer, including membership and audit, in the same transaction.
create function public.open_landing_page_creative_dialogue_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid, p_niche text
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
begin
  if nullif(btrim(p_niche), '') is null then
    raise exception 'landing_page_niche_required' using errcode = '22023';
  end if;
  perform public.create_account_landing_page_identity_v1(p_account_id, p_landing_page_id, p_actor_id);

  insert into public.account_dialogues (id, account_id, user_id, origin,
    landing_page_identity_id, creative_niche_description)
  values (p_landing_page_id, p_account_id, p_actor_id, 'landing_page_creative',
    p_landing_page_id, p_niche)
  on conflict (landing_page_identity_id) do nothing;

  return p_landing_page_id;
end;
$$;

create function public.claim_landing_page_creative_turn_v1(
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
     and d.pending_turn_token is null and d.creative_approved_message_id is null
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

create function public.complete_landing_page_creative_turn_v1(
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
     and d.pending_turn_token = p_message_id and d.creative_approved_message_id is null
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

create function public.fail_landing_page_creative_turn_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid, p_message_id uuid, p_expired_only boolean
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  update public.account_dialogues d set
    creative_failed_turn_ids = array_append(d.creative_failed_turn_ids, p_message_id),
    pending_turn_token = null, pending_turn_started_at = null
  from public.accounts a join public.account_users m on m.account_id = a.id
  where d.account_id = p_account_id and d.landing_page_identity_id = p_landing_page_id
    and d.origin = 'landing_page_creative' and d.ended_at is null
    and d.pending_turn_token = p_message_id
    and (p_expired_only is false or d.pending_turn_started_at <= clock_timestamp() - interval '5 minutes')
    and a.id = d.account_id and a.status = 'active' and m.user_id = p_actor_id and m.status = 'active'
    and m.role in ('owner', 'admin', 'editor');
  return found;
end;
$$;

-- Compare under lock to the last message the user could have approved.
create function public.approve_landing_page_creative_tasks_v1(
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

revoke all on function public.open_landing_page_creative_dialogue_v1(uuid,uuid,uuid,text),
  public.claim_landing_page_creative_turn_v1(uuid,uuid,uuid,uuid,text,text),
  public.complete_landing_page_creative_turn_v1(uuid,uuid,uuid,uuid,uuid,text,boolean),
  public.fail_landing_page_creative_turn_v1(uuid,uuid,uuid,uuid,boolean),
  public.approve_landing_page_creative_tasks_v1(uuid,uuid,uuid,uuid,uuid,text) from public, anon, authenticated, service_role;
do $$
declare
  role_name text;
begin
  foreach role_name in array array['ai_readonly', 'readonly'] loop
    if to_regrole(role_name) is not null then
      execute format('revoke all on function public.open_landing_page_creative_dialogue_v1(uuid,uuid,uuid,text), public.claim_landing_page_creative_turn_v1(uuid,uuid,uuid,uuid,text,text), public.complete_landing_page_creative_turn_v1(uuid,uuid,uuid,uuid,uuid,text,boolean), public.fail_landing_page_creative_turn_v1(uuid,uuid,uuid,uuid,boolean), public.approve_landing_page_creative_tasks_v1(uuid,uuid,uuid,uuid,uuid,text) from %I', role_name);
    end if;
  end loop;
end;
$$;
grant execute on function public.open_landing_page_creative_dialogue_v1(uuid,uuid,uuid,text),
  public.claim_landing_page_creative_turn_v1(uuid,uuid,uuid,uuid,text,text),
  public.complete_landing_page_creative_turn_v1(uuid,uuid,uuid,uuid,uuid,text,boolean),
  public.fail_landing_page_creative_turn_v1(uuid,uuid,uuid,uuid,boolean),
  public.approve_landing_page_creative_tasks_v1(uuid,uuid,uuid,uuid,uuid,text) to service_role;

notify pgrst, 'reload schema';

commit;

alter table public.account_dialogues
  add column creative_background_configuration jsonb,
  add column creative_response_id text,
  add column creative_background_terminal jsonb,
  add constraint account_dialogues_creative_background_check check (
    (creative_background_configuration is null and creative_response_id is null
      and creative_background_terminal is null)
    or (origin = 'landing_page_creative' and creative_generation_id is not null
      and creative_environment is not null and creative_approved_by is not null
      and jsonb_typeof(creative_background_configuration) is not distinct from 'object'
      and (creative_background_terminal is null or jsonb_typeof(creative_background_terminal) = 'object')
      and (creative_response_id is null or creative_response_id ~ '^resp_[A-Za-z0-9_-]+$'))
  );

create unique index account_dialogues_creative_background_generation
  on public.account_dialogues (creative_generation_id) where creative_background_configuration is not null;
create unique index account_dialogues_creative_background_response
  on public.account_dialogues (creative_response_id) where creative_response_id is not null;

create function public.claim_landing_page_creative_background_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid, p_message_id uuid,
  p_generation_id uuid, p_environment text, p_configuration jsonb
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  claimed boolean;
begin
  if jsonb_typeof(p_configuration) is distinct from 'object' then
    raise exception 'landing_page_background_configuration_invalid' using errcode = '22023';
  end if;
  if p_message_id is null then
    claimed := public.claim_landing_page_creative_generation_v1(
      p_account_id, p_landing_page_id, p_actor_id, p_generation_id, p_environment);
  else
    claimed := public.approve_landing_page_creative_tasks_v1(
      p_account_id, p_landing_page_id, p_actor_id, p_message_id, p_generation_id, p_environment);
  end if;
  if claimed is not true then
    return false;
  end if;
  update public.account_dialogues set creative_background_configuration = p_configuration
   where account_id = p_account_id and landing_page_identity_id = p_landing_page_id
     and origin = 'landing_page_creative' and creative_generation_id = p_generation_id;
  if not found then
    raise exception 'landing_page_background_claim_failed';
  end if;
  return true;
end;
$$;

revoke all on function public.claim_landing_page_creative_background_v1(uuid,uuid,uuid,uuid,uuid,text,jsonb)
  from public, anon, authenticated, service_role;
do $$
declare
  role_name text;
begin
  foreach role_name in array array['ai_readonly', 'readonly'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on function public.claim_landing_page_creative_background_v1(uuid,uuid,uuid,uuid,uuid,text,jsonb) from %I', role_name);
    end if;
  end loop;
end;
$$;
grant execute on function public.claim_landing_page_creative_background_v1(uuid,uuid,uuid,uuid,uuid,text,jsonb)
  to service_role;

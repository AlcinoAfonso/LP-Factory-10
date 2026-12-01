alter table public.account_dialogues
  add column creative_input_snapshot jsonb,
  add constraint account_dialogues_creative_input_snapshot_check check (
    creative_input_snapshot is null or (
      origin = 'landing_page_creative'
      and creative_approved_message_id is null
      and creative_generation_id is not null
      and creative_background_configuration ->> 'promptVersion' = 'd23a-creation-v3'
      and jsonb_typeof(creative_input_snapshot) = 'object'
      and jsonb_typeof(creative_input_snapshot -> 'brief') = 'object'
      and jsonb_typeof(creative_input_snapshot -> 'images') = 'array'
      and creative_input_snapshot #>> '{brief,officialNiche,description}' = creative_niche_description
    ) is true
  );

-- Keep the existing dialogue opening/lock, actor check and admission identity.
create function public.claim_landing_page_creative_brief_v1(
  p_account_id uuid, p_landing_page_id uuid, p_actor_id uuid, p_generation_id uuid,
  p_environment text, p_configuration jsonb, p_snapshot jsonb
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  brief jsonb;
begin
  select r.creation_brief into brief
    from public.account_landing_page_records r
   where r.account_id = p_account_id and r.identity_id = p_landing_page_id
     and r.created_by = p_actor_id;
  if brief is null then
    return false;
  end if;

  if (p_snapshot -> 'brief') is distinct from brief
    or (p_configuration ->> 'promptVersion') is distinct from 'd23a-creation-v3' then
    raise exception 'landing_page_creative_snapshot_invalid' using errcode = '22023';
  end if;

  perform public.open_landing_page_creative_dialogue_v1(
    p_account_id, p_landing_page_id, p_actor_id, brief #>> '{officialNiche,description}'
  );
  if not public.claim_landing_page_creative_background_v1(
    p_account_id, p_landing_page_id, p_actor_id, null, p_generation_id, p_environment, p_configuration
  ) then
    return false;
  end if;
  update public.account_dialogues set creative_input_snapshot = p_snapshot
   where account_id = p_account_id and landing_page_identity_id = p_landing_page_id
     and origin = 'landing_page_creative' and creative_generation_id = p_generation_id;

  return true;
end;
$$;

revoke all on function public.claim_landing_page_creative_brief_v1(uuid,uuid,uuid,uuid,text,jsonb,jsonb)
  from public, anon, authenticated, service_role;
do $$
declare
  role_name text;
begin
  foreach role_name in array array['ai_readonly', 'readonly'] loop
    if to_regrole(role_name) is not null then
      execute format('revoke all on function public.claim_landing_page_creative_brief_v1(uuid,uuid,uuid,uuid,text,jsonb,jsonb) from %I', role_name);
    end if;
  end loop;
end;
$$;
grant execute on function public.claim_landing_page_creative_brief_v1(uuid,uuid,uuid,uuid,text,jsonb,jsonb) to service_role;

notify pgrst, 'reload schema';

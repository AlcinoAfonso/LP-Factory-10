alter table public.account_dialogues
  drop constraint account_dialogues_creative_input_snapshot_check,
  add constraint account_dialogues_creative_input_snapshot_check check (
    creative_input_snapshot is null or (
      origin = 'landing_page_creative'
      and creative_approved_message_id is null
      and creative_generation_id is not null
      and jsonb_typeof(creative_background_configuration -> 'promptVersion') = 'string'
      and creative_background_configuration ->> 'promptVersion' <> ''
      and jsonb_typeof(creative_input_snapshot) = 'object'
      and jsonb_typeof(creative_input_snapshot -> 'brief') = 'object'
      and jsonb_typeof(creative_input_snapshot -> 'images') = 'array'
      and creative_input_snapshot #>> '{brief,officialNiche,description}' = creative_niche_description
    ) is true
  );

create or replace function public.claim_landing_page_creative_brief_v1(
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
    or jsonb_typeof(p_configuration -> 'promptVersion') is distinct from 'string'
    or p_configuration ->> 'promptVersion' = '' then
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

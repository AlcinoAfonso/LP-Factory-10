-- E21 / D23A R5: add one Creative technical workload to existing lifecycle.
-- The Bootstrap is not an OpenAI operational image proof; D23A must QA before billable use.
begin;
alter table public.openai_workload_operational_configurations
  add column candidate_image_model text,
  add constraint openai_creative_candidate_image_model_chk check (
    candidate_image_model is null or (workload='landing_page_creative' and
      candidate_model is not null and candidate_image_model ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$')
  );
alter table public.openai_workload_configuration_revisions
  add column image_model text,
  add constraint openai_creative_revision_image_model_chk check (
    (workload='landing_page_creative' and image_model is not null and
      image_model ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$') or
    (workload <> 'landing_page_creative' and image_model is null)
  );

-- Preserve each current CHECK expression, extending only the allowlist member.
do $$
declare r record; v_count integer:=0;
begin
  for r in select c.conname,c.conrelid,pg_get_expr(c.conbin,c.conrelid) as expression
    from pg_constraint c where c.contype='c' and c.conrelid in (
      'public.openai_workload_configuration_revisions'::regclass,
      'public.openai_workload_operational_configurations'::regclass,
      'public.openai_workload_configuration_activations'::regclass,
      'public.openai_cost_executions'::regclass)
      and c.conname in (
        'openai_workload_configuration_revisions_workload_chk','openai_workload_configuration_revisions_modality_chk',
        'openai_workload_operational_configurations_workload_chk','openai_workload_operational_configurations_modality_chk',
        'openai_workload_configuration_activations_workload_chk','openai_workload_configuration_activations_modality_chk',
        'openai_cost_executions_workload_check') loop
    v_count:=v_count+1;
    execute format('alter table %s drop constraint %I',r.conrelid::regclass,r.conname);
    execute format('alter table %s add constraint %I check ((%s) or (workload=%L%s))',
      r.conrelid::regclass,r.conname,r.expression,'landing_page_creative',
      case when r.conname like '%modality_chk' then ' and modality=''responses_text''' else '' end);
  end loop;
  if v_count <> 7 then raise exception 'e21_creative_allowlist_incomplete'; end if;
end $;

-- Financial coverage keeps its own historical cut; only admit the new workload ID.
-- Register the cut prospectively at the authorized first-use gate, not at bootstrap.
do $
declare v_expression text;
begin
  select pg_get_expr(c.conbin,c.conrelid) into v_expression
    from pg_constraint c
    where c.conrelid='public.openai_cost_coverage'::regclass
      and c.conname='openai_cost_coverage_workload_check' and c.contype='c';
  if v_expression is null then raise exception 'e21_coverage_allowlist_missing'; end if;
  alter table public.openai_cost_coverage drop constraint openai_cost_coverage_workload_check;
  execute format('alter table public.openai_cost_coverage add constraint openai_cost_coverage_workload_check check ((%s) or workload=%L)',
    v_expression, 'landing_page_creative');
end $;

alter table public.openai_workload_operational_configurations
  drop constraint openai_workload_candidate_service_tier_chk,
  add constraint openai_workload_candidate_service_tier_chk check (
    candidate_service_tier is null or (
      candidate_model is not null and modality='responses_text' and (
        (candidate_model='gpt-6-luna' and candidate_service_tier in ('default','fast')) or
        (candidate_model='gpt-6.1-sol' and candidate_service_tier in ('default','fast','ultrafast')) or
        (candidate_model='gpt-6.1-terra' and candidate_service_tier in ('default','fast')) or
        (workload in ('communication_base_agent','landing_page_creative') and candidate_model='gpt-6.2-sol' and candidate_service_tier='default')
      )
    )
  );
alter table public.openai_workload_configuration_revisions
  drop constraint openai_workload_revision_service_tier_chk,
  add constraint openai_workload_revision_service_tier_chk check (
    (service_tier is null and workload not in ('communication_base_agent','landing_page_creative')) or
    (service_tier is not null and modality='responses_text' and (
      (model='gpt-6-luna' and service_tier in ('default','fast')) or
      (model='gpt-6.1-sol' and service_tier in ('default','fast','ultrafast')) or
      (model='gpt-6.1-terra' and service_tier in ('default','fast')) or
      (workload in ('communication_base_agent','landing_page_creative') and model='gpt-6.2-sol' and service_tier='default')
    ))
  );
alter table public.openai_workload_configuration_revisions
  drop constraint openai_workload_revision_tier_proof_chk,
  add constraint openai_workload_revision_tier_proof_chk check (
    case
      when service_tier is null then not (proof_metadata ?| array['requested_service_tier','applied_service_tier'])
      when ((workload='communication_base_agent' and revision_number=1 and reasoning_effort='medium') or
            (workload='landing_page_creative' and revision_number=1 and reasoning_effort='high'))
        and model='gpt-6.2-sol' and service_tier='default' and proof_metadata->>'proof_kind'='bootstrap'
      then not (proof_metadata ?| array['requested_service_tier','applied_service_tier'])
      else coalesce(
        proof_metadata->>'proof_kind'='operational' and
        proof_metadata->>'requested_service_tier'=service_tier and
        (proof_metadata->>'applied_service_tier'=service_tier or
          (service_tier='fast' and proof_metadata->>'applied_service_tier'='priority')), false)
    end
  );

-- Existing v2 semantics preserved, expanded only to allow the new workload.
CREATE OR REPLACE FUNCTION public.save_openai_workload_configuration_candidate_v2(p_environment text, p_workload text, p_model text, p_reasoning_effort text, p_quality text, p_actor_user_id uuid, p_expected_version bigint, p_service_tier text)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_version bigint;
begin
  if p_service_tier is null or not coalesce(
    (p_model = 'gpt-6-luna' and p_service_tier in ('default', 'fast')) or
    (p_model = 'gpt-6.1-sol' and p_service_tier in ('default', 'fast', 'ultrafast')) or
    (p_model = 'gpt-6.1-terra' and p_service_tier in ('default', 'fast')) or
    (p_workload in ('communication_base_agent', 'landing_page_creative') and p_model = 'gpt-6.2-sol' and p_service_tier = 'default'), false
  ) then
    raise exception using errcode = '22023', message = 'candidate_service_tier_not_allowed';
  end if;
  perform 1 from public.openai_workload_operational_configurations
    where environment = p_environment and workload = p_workload for update;
  update public.openai_workload_operational_configurations
    set candidate_service_tier = null
    where environment = p_environment and workload = p_workload;
  v_version := public.save_openai_workload_configuration_candidate_v1(
    p_environment, p_workload, p_model, p_reasoning_effort, p_quality,
    p_actor_user_id, p_expected_version
  );
  update public.openai_workload_operational_configurations
    set candidate_service_tier = p_service_tier
    where environment = p_environment and workload = p_workload;
  return v_version;
end;
$function$


create function public.save_openai_workload_configuration_candidate_v3(
  p_environment text,p_workload text,p_model text,p_reasoning_effort text,p_quality text,
  p_actor_user_id uuid,p_expected_version bigint,p_service_tier text,p_image_model text
) returns bigint language plpgsql security invoker set search_path=pg_catalog as $$
declare v_version bigint;
begin
  if p_workload <> 'landing_page_creative' or p_image_model is null or
    p_image_model !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$' then
    raise exception using errcode='22023',message='creative_image_model_invalid';
  end if;
  perform 1 from public.openai_model_catalog_models m
    where m.modality='image_generation' and m.model=p_image_model and m.available_for_selection;
  if not found then raise exception using errcode='22023',message='creative_image_model_not_available'; end if;
  perform 1 from public.openai_model_catalog_parameters p
    where p.modality='image_generation' and p.model=p_image_model and
      p.parameter_kind='quality' and p.available_for_selection;
  if not found then raise exception using errcode='22023',message='creative_image_model_not_available'; end if;
  v_version := public.save_openai_workload_configuration_candidate_v2(
    p_environment,p_workload,p_model,p_reasoning_effort,p_quality,p_actor_user_id,p_expected_version,p_service_tier);
  update public.openai_workload_operational_configurations
    set candidate_image_model=p_image_model
    where environment=p_environment and workload=p_workload;
  return v_version;
end;$$;

-- Clone v1 promotion without replacing it. Locks, evidence and version checks are inherited.
CREATE OR REPLACE FUNCTION public.promote_openai_workload_configuration_candidate_v2(p_environment text, p_workload text, p_proof_metadata jsonb, p_actor_user_id uuid, p_expected_version bigint)
 RETURNS TABLE(candidate_revision_id uuid, candidate_revision_number bigint, configuration_version bigint)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_configuration public.openai_workload_operational_configurations%rowtype;
  v_parameter_kind text;
  v_parameter_value text;
  v_model_available boolean;
  v_parameter_available boolean;
  v_revision_id uuid;
  v_revision_number bigint;
  v_next_version bigint;
begin
  if p_environment is null
     or p_workload is null
     or p_proof_metadata is null
     or p_actor_user_id is null
     or p_expected_version is null then
    raise exception using errcode = '22004', message = 'required_promotion_input_missing';
  end if;

  select configuration.*
  into v_configuration
  from public.openai_workload_operational_configurations configuration
  where configuration.environment = p_environment
    and configuration.workload = p_workload
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'openai_workload_configuration_not_found';
  end if;
  if v_configuration.configuration_version <> p_expected_version then
    perform public.raise_postgrest_safe_conflict_v1(
      'openai_workload_configuration_stale_version'
    );
  end if;
  if p_workload <> 'landing_page_creative' or v_configuration.candidate_image_model is null then
    raise exception using errcode = '22023', message = 'creative_image_model_required';
  end if;
  if v_configuration.candidate_model is null
     or v_configuration.pending_revision_id is not null then
    raise exception using errcode = '55000', message = 'candidate_not_promotable';
  end if;

  if not coalesce(
    (
      jsonb_typeof(p_proof_metadata) = 'object'
      and p_proof_metadata ?& array['schema_version', 'proof_kind', 'proof_result', 'source']
      and jsonb_typeof(p_proof_metadata -> 'schema_version') = 'number'
      and p_proof_metadata ->> 'schema_version' = '1'
      and jsonb_typeof(p_proof_metadata -> 'proof_kind') = 'string'
      and p_proof_metadata ->> 'proof_kind' = 'operational'
      and jsonb_typeof(p_proof_metadata -> 'proof_result') = 'string'
      and p_proof_metadata ->> 'proof_result' = 'approved'
      and jsonb_typeof(p_proof_metadata -> 'source') = 'string'
      and p_proof_metadata ->> 'source' = 'openai_api'
      and case
        when not (p_proof_metadata ? 'request_id')
          or p_proof_metadata -> 'request_id' = 'null'::jsonb then true
        when jsonb_typeof(p_proof_metadata -> 'request_id') = 'string' then
          char_length(p_proof_metadata ->> 'request_id') between 1 and 128
          and p_proof_metadata ->> 'request_id' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
        else false
      end
      and case
        when not (p_proof_metadata ? 'provider_request_id')
          or p_proof_metadata -> 'provider_request_id' = 'null'::jsonb then true
        when jsonb_typeof(p_proof_metadata -> 'provider_request_id') = 'string' then
          char_length(p_proof_metadata ->> 'provider_request_id') between 1 and 128
          and p_proof_metadata ->> 'provider_request_id' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
        else false
      end
      and case
        when not (p_proof_metadata ? 'latency_ms')
          or p_proof_metadata -> 'latency_ms' = 'null'::jsonb then true
        when jsonb_typeof(p_proof_metadata -> 'latency_ms') = 'number'
          and p_proof_metadata ->> 'latency_ms' ~ '^(0|[1-9][0-9]*)$' then
          (p_proof_metadata ->> 'latency_ms')::numeric <= 900000
        else false
      end
      and case
        when not (p_proof_metadata ? 'contract_version')
          or p_proof_metadata -> 'contract_version' = 'null'::jsonb then true
        when jsonb_typeof(p_proof_metadata -> 'contract_version') = 'number'
          and p_proof_metadata ->> 'contract_version' ~ '^[1-9][0-9]*$' then
          (p_proof_metadata ->> 'contract_version')::numeric <= 1000
        else false
      end
      and p_proof_metadata - array[
        'requested_service_tier',
        'applied_service_tier',
        'schema_version',
        'proof_kind',
        'proof_result',
        'request_id',
        'provider_request_id',
        'latency_ms',
        'contract_version',
        'source'
      ] = '{}'::jsonb
    ),
    false
  ) then
    raise exception using errcode = '22023', message = 'proof_metadata_not_allowed';
  end if;

  if not coalesce(case when v_configuration.candidate_service_tier is null then
    not (p_proof_metadata ?| array['requested_service_tier', 'applied_service_tier'])
  else p_proof_metadata ->> 'requested_service_tier' = v_configuration.candidate_service_tier and
    (p_proof_metadata ->> 'applied_service_tier' = v_configuration.candidate_service_tier or
      (v_configuration.candidate_service_tier = 'fast' and p_proof_metadata ->> 'applied_service_tier' = 'priority'))
  end, false) then
    raise exception using errcode = '22023', message = 'candidate_service_tier_not_proven';
  end if;

  if char_length(v_configuration.candidate_model) not between 1 and 128
     or v_configuration.candidate_model <> btrim(v_configuration.candidate_model)
     or v_configuration.candidate_model !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$' then
    raise exception using errcode = '22023', message = 'candidate_configuration_not_allowed';
  end if;

  if v_configuration.modality = 'responses_text'
     and v_configuration.candidate_reasoning_effort in ('none', 'low', 'medium', 'high', 'xhigh', 'max')
     and v_configuration.candidate_quality is null then
    v_parameter_kind := 'reasoning_effort';
    v_parameter_value := v_configuration.candidate_reasoning_effort;
  elsif v_configuration.modality = 'image_generation'
        and v_configuration.candidate_reasoning_effort is null
        and v_configuration.candidate_quality in ('low', 'medium', 'high') then
    v_parameter_kind := 'quality';
    v_parameter_value := v_configuration.candidate_quality;
  else
    raise exception using errcode = '22023', message = 'candidate_configuration_not_allowed';
  end if;

  if p_workload = 'landing_page_dynamic_market_research'
     and not (
       v_configuration.candidate_model = 'gpt-5.6-luna'
       and v_configuration.candidate_reasoning_effort = 'high'
     ) then
    raise exception using errcode = '22023', message = 'candidate_configuration_not_allowed';
  end if;

  select model.available_for_selection
  into v_model_available
  from public.openai_model_catalog_models model
  where model.modality = v_configuration.modality
    and model.model = v_configuration.candidate_model
  for update;
  if not found or not v_model_available then
    raise exception using errcode = '22023', message = 'candidate_configuration_not_available';
  end if;

  select parameter.available_for_selection
  into v_parameter_available
  from public.openai_model_catalog_parameters parameter
  where parameter.modality = v_configuration.modality
    and parameter.model = v_configuration.candidate_model
    and parameter.parameter_kind = v_parameter_kind
    and parameter.parameter_value = v_parameter_value
  for update;
  if not found or not v_parameter_available then
    raise exception using errcode = '22023', message = 'candidate_configuration_not_available';
  end if;

  -- Validate image model under the same lock ordering after text catalog validation.
  perform 1 from public.openai_model_catalog_models m
    where m.modality='image_generation' and m.model=v_configuration.candidate_image_model
      and m.available_for_selection for update;
  if not found then raise exception using errcode='22023',message='creative_image_model_unavailable'; end if;
  perform 1 from public.openai_model_catalog_parameters p
    where p.modality='image_generation' and p.model=v_configuration.candidate_image_model
      and p.parameter_kind='quality' and p.available_for_selection for update;
  if not found then raise exception using errcode='22023',message='creative_image_model_unavailable'; end if;

  select coalesce(max(revision.revision_number), 0) + 1
  into v_revision_number
  from public.openai_workload_configuration_revisions revision
  where revision.environment = p_environment
    and revision.workload = p_workload;

  insert into public.openai_workload_configuration_revisions (
    environment,
    workload,
    modality,
    revision_number,
    model,
    reasoning_effort,
    quality,
    image_model,
    service_tier,
    validated_by,
    proof_metadata
  ) values (
    p_environment,
    p_workload,
    v_configuration.modality,
    v_revision_number,
    v_configuration.candidate_model,
    v_configuration.candidate_reasoning_effort,
    v_configuration.candidate_quality,
    v_configuration.candidate_image_model,
    v_configuration.candidate_service_tier,
    p_actor_user_id,
    p_proof_metadata
  )
  returning id into v_revision_id;

  update public.openai_workload_operational_configurations configuration
  set
    pending_revision_id = v_revision_id,
    candidate_service_tier = null,
    candidate_model = null,
    candidate_reasoning_effort = null,
    candidate_quality = null,
    candidate_image_model = null,
    candidate_saved_by = null,
    candidate_saved_at = null,
    configuration_version = configuration.configuration_version + 1,
    updated_at = now()
  where configuration.environment = p_environment
    and configuration.workload = p_workload
  returning configuration.configuration_version into v_next_version;
  return query select v_revision_id, v_revision_number, v_next_version;
end;
$function$


create function public.discard_openai_workload_configuration_candidate_v2(
  p_environment text,p_workload text,p_actor_user_id uuid,p_expected_version bigint
) returns bigint language plpgsql security invoker set search_path=pg_catalog as $$
declare v_version bigint;
begin
  if p_workload <> 'landing_page_creative' then
    raise exception using errcode='22023',message='creative_workload_required';
  end if;
  -- Clear the image candidate first: the creative candidate CHECK requires it
  -- to be attached to a non-null text candidate at every intermediate statement.
  perform 1 from public.openai_workload_operational_configurations
    where environment=p_environment and workload=p_workload for update;
  if not found then raise exception using errcode='P0002', message='openai_workload_configuration_not_found'; end if;
  update public.openai_workload_operational_configurations
    set candidate_image_model=null where environment=p_environment and workload=p_workload;
  v_version:=public.discard_openai_workload_configuration_candidate_v1(
    p_environment,p_workload,p_actor_user_id,p_expected_version);
  return v_version;
end;$$;

revoke execute on function
  public.save_openai_workload_configuration_candidate_v3(text,text,text,text,text,uuid,bigint,text,text),
  public.promote_openai_workload_configuration_candidate_v2(text,text,jsonb,uuid,bigint),
  public.discard_openai_workload_configuration_candidate_v2(text,text,uuid,bigint)
  from public,anon,authenticated,ai_readonly,service_role;
grant execute on function
  public.save_openai_workload_configuration_candidate_v3(text,text,text,text,text,uuid,bigint,text,text),
  public.promote_openai_workload_configuration_candidate_v2(text,text,jsonb,uuid,bigint),
  public.discard_openai_workload_configuration_candidate_v2(text,text,uuid,bigint) to service_role;
grant update (candidate_image_model) on public.openai_workload_operational_configurations to service_role;
grant insert (image_model) on public.openai_workload_configuration_revisions to service_role;

do $$
begin
  if not exists (select 1 from public.openai_model_catalog_models where modality='responses_text' and model='gpt-6.2-sol' and available_for_selection)
    or not exists (select 1 from public.openai_model_catalog_parameters where modality='responses_text' and model='gpt-6.2-sol' and parameter_kind='reasoning_effort' and parameter_value='high' and available_for_selection)
    or not exists (select 1 from public.openai_model_catalog_models where modality='image_generation' and model='gpt-image-2.6-sunburst' and available_for_selection) then
    raise exception 'e21_creative_initial_catalog_unavailable';
  end if;
end $$;

insert into public.openai_workload_configuration_revisions
  (environment,workload,modality,revision_number,model,reasoning_effort,quality,image_model,service_tier,validated_by,proof_metadata)
select env,'landing_page_creative','responses_text',1,'gpt-6.2-sol','high',null,
  'gpt-image-2.6-sunburst','default',null,
  '{"schema_version":1,"proof_kind":"bootstrap","proof_result":"approved","source":"repo_catalog"}'::jsonb
from (values ('preview'),('production')) as e(env);
insert into public.openai_workload_operational_configurations
  (environment,workload,modality,active_revision_id)
select environment,workload,modality,id from public.openai_workload_configuration_revisions
  where workload='landing_page_creative' and revision_number=1;
insert into public.openai_workload_configuration_activations
  (environment,workload,modality,activation_number,event_type,previous_revision_id,target_revision_id,actor_user_id)
select environment,workload,modality,1,'bootstrap',null,active_revision_id,null
  from public.openai_workload_operational_configurations where workload='landing_page_creative';
notify pgrst,'reload schema';
commit;

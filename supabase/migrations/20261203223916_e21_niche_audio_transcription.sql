begin;

-- Audio entries extend E21 without exposing an unknown modality to legacy catalogue readers.
create table public.openai_model_catalog_transcription_models (
  model text primary key check (model ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  available_for_selection boolean not null default false,
  catalog_version bigint not null default 1 check (catalog_version > 0),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now()
);
create unique index openai_model_catalog_transcription_models_identity
  on public.openai_model_catalog_transcription_models (lower(model));
alter table public.openai_model_catalog_transcription_models enable row level security;
revoke all on public.openai_model_catalog_transcription_models from public, anon, authenticated, ai_readonly, service_role;
grant select, insert on public.openai_model_catalog_transcription_models to service_role;
grant update (available_for_selection, catalog_version, updated_by, updated_at)
  on public.openai_model_catalog_transcription_models to service_role;

alter table public.openai_workload_operational_configurations
  add column candidate_transcription_model text references public.openai_model_catalog_transcription_models(model),
  add constraint openai_workload_candidate_transcription_scope check (
    candidate_transcription_model is null or
    (workload = 'pending_setup_conversation' and modality = 'responses_text' and candidate_model is not null)
  );
alter table public.openai_workload_configuration_revisions
  add column transcription_model text references public.openai_model_catalog_transcription_models(model),
  add constraint openai_workload_revision_transcription_scope check (
    transcription_model is null or (workload = 'pending_setup_conversation' and modality = 'responses_text')
  );
grant select (candidate_transcription_model), update (candidate_transcription_model)
  on public.openai_workload_operational_configurations to service_role;
grant select (transcription_model), insert (transcription_model)
  on public.openai_workload_configuration_revisions to service_role;

-- Preserve all legacy proof rules and validate the two new keys separately.
do $$
declare
  v_legacy text;
begin
  select pg_get_expr(conbin, conrelid) into strict v_legacy from pg_constraint
    where conrelid = 'public.openai_workload_configuration_revisions'::regclass
      and conname = 'openai_workload_configuration_revisions_proof_metadata_chk';
  v_legacy := regexp_replace(v_legacy, '\mproof_metadata\M',
    '(proof_metadata - array[''transcription_model'', ''transcription_provider_request_id''])', 'g');
  alter table public.openai_workload_configuration_revisions
    drop constraint openai_workload_configuration_revisions_proof_metadata_chk;
  execute format('alter table public.openai_workload_configuration_revisions add constraint openai_workload_configuration_revisions_proof_metadata_chk check (%s)', v_legacy);
end;
$$;
alter table public.openai_workload_configuration_revisions
  add constraint openai_workload_revision_transcription_proof check (case
    when transcription_model is null then not (proof_metadata ?| array['transcription_model', 'transcription_provider_request_id'])
    else coalesce(
      proof_metadata ->> 'proof_kind' = 'operational' and
      jsonb_typeof(proof_metadata -> 'transcription_model') = 'string' and
      proof_metadata ->> 'transcription_model' = transcription_model and
      jsonb_typeof(proof_metadata -> 'transcription_provider_request_id') = 'string' and
      proof_metadata ->> 'transcription_provider_request_id' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$', false)
  end);

-- Legacy save, discard and promotion still reset the candidate in the normal lifecycle.
create function public.clear_openai_candidate_transcription_v1()
returns trigger language plpgsql security invoker set search_path = pg_catalog as $$
begin
  new.candidate_transcription_model := null;
  return new;
end;
$$;
revoke all on function public.clear_openai_candidate_transcription_v1() from public, anon, authenticated, ai_readonly;
create trigger openai_niche_candidate_transcription_reset
  before update of candidate_saved_at on public.openai_workload_operational_configurations
  for each row when (old.candidate_transcription_model is not null)
  execute function public.clear_openai_candidate_transcription_v1();

create function public.save_openai_niche_transcription_candidate_v1(
  p_environment text, p_model text, p_reasoning_effort text, p_actor_user_id uuid,
  p_expected_version bigint, p_service_tier text, p_transcription_model text
)
returns bigint language plpgsql security invoker set search_path = pg_catalog as $$
declare
  v_version bigint;
begin
  if p_service_tier is null then
    v_version := public.save_openai_workload_configuration_candidate_v1(
      p_environment, 'pending_setup_conversation', p_model, p_reasoning_effort, null,
      p_actor_user_id, p_expected_version);
  else
    v_version := public.save_openai_workload_configuration_candidate_v2(
      p_environment, 'pending_setup_conversation', p_model, p_reasoning_effort, null,
      p_actor_user_id, p_expected_version, p_service_tier);
  end if;

  if p_transcription_model is not null then
    perform 1 from public.openai_model_catalog_transcription_models
      where model = p_transcription_model and available_for_selection for update;
    if not found then
      raise exception using errcode = '22023', message = 'transcription_model_not_available';
    end if;
    update public.openai_workload_operational_configurations
    set candidate_transcription_model = p_transcription_model
    where environment = p_environment and workload = 'pending_setup_conversation';
  end if;
  return v_version;
end;
$$;
revoke all on function public.save_openai_niche_transcription_candidate_v1(text,text,text,uuid,bigint,text,text)
  from public, anon, authenticated, ai_readonly;
grant execute on function public.save_openai_niche_transcription_candidate_v1(text,text,text,uuid,bigint,text,text)
  to service_role;

create function public.read_openai_active_niche_transcription_v1(p_environment text)
returns table(model text, revision text) language sql stable security invoker set search_path = pg_catalog as $$
  select r.transcription_model, r.revision_number::text
  from public.openai_workload_operational_configurations c
  join public.openai_workload_configuration_revisions r on r.id = c.active_revision_id
    and r.environment = c.environment and r.workload = c.workload and r.modality = c.modality
  where c.environment = p_environment and c.workload = 'pending_setup_conversation'
    and c.modality = 'responses_text' and r.transcription_model is not null;
$$;
revoke all on function public.read_openai_active_niche_transcription_v1(text)
  from public, anon, authenticated, ai_readonly;
grant execute on function public.read_openai_active_niche_transcription_v1(text) to service_role;

-- Keep the existing lifecycle and textual proof. Audio requires additional proof for its exact candidate.
create or replace function public.promote_openai_workload_configuration_candidate_v1(
  p_environment text,
  p_workload text,
  p_proof_metadata jsonb,
  p_actor_user_id uuid,
  p_expected_version bigint
)
returns table(
  candidate_revision_id uuid,
  candidate_revision_number bigint,
  configuration_version bigint
)
language plpgsql
security invoker
set search_path = pg_catalog
as $$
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
        'transcription_model',
        'transcription_provider_request_id',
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

  if v_configuration.candidate_transcription_model is null then
    if p_proof_metadata ?| array['transcription_model', 'transcription_provider_request_id'] then
      raise exception using errcode = '22023', message = 'transcription_proof_unexpected';
    end if;
  else
    if not coalesce(
      jsonb_typeof(p_proof_metadata -> 'transcription_model') = 'string' and
      (p_proof_metadata ->> 'transcription_model') = v_configuration.candidate_transcription_model and
      jsonb_typeof(p_proof_metadata -> 'transcription_provider_request_id') = 'string' and
      (p_proof_metadata ->> 'transcription_provider_request_id') ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$', false
    ) then
      raise exception using errcode = '22023', message = 'transcription_model_not_proven';
    end if;
    perform 1 from public.openai_model_catalog_transcription_models
      where model = v_configuration.candidate_transcription_model and available_for_selection for update;
    if not found then
      raise exception using errcode = '22023', message = 'transcription_model_not_available';
    end if;
  end if;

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
    service_tier,
    transcription_model,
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
    v_configuration.candidate_service_tier,
    v_configuration.candidate_transcription_model,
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
    candidate_saved_by = null,
    candidate_saved_at = null,
    configuration_version = configuration.configuration_version + 1,
    updated_at = now()
  where configuration.environment = p_environment
    and configuration.workload = p_workload
  returning configuration.configuration_version into v_next_version;
  return query select v_revision_id, v_revision_number, v_next_version;
end;
$$;

notify pgrst, 'reload schema';
commit;

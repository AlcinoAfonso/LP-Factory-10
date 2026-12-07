-- Expand the existing Responses tier policy without changing workload revisions.
begin;

alter table public.openai_workload_operational_configurations
  drop constraint openai_workload_candidate_service_tier_chk,
  add constraint openai_workload_candidate_service_tier_chk check (
    candidate_service_tier is null or (
      candidate_model is not null and modality = 'responses_text' and (
        (candidate_model in ('gpt-6-luna', 'gpt-6.1-terra') and candidate_service_tier in ('default', 'fast')) or
        (candidate_model in ('gpt-6.1-sol', 'gpt-6-astra', 'gpt-6.2-astra') and candidate_service_tier in ('default', 'fast', 'ultrafast')) or
        (workload in ('communication_base_agent', 'landing_page_creative') and candidate_model = 'gpt-6.2-sol' and candidate_service_tier = 'default')
      )
    )
  );

alter table public.openai_workload_configuration_revisions
  drop constraint openai_workload_revision_service_tier_chk,
  add constraint openai_workload_revision_service_tier_chk check (
    (service_tier is null and workload not in ('communication_base_agent', 'landing_page_creative')) or
    (service_tier is not null and modality = 'responses_text' and (
      (model in ('gpt-6-luna', 'gpt-6.1-terra') and service_tier in ('default', 'fast')) or
      (model in ('gpt-6.1-sol', 'gpt-6-astra', 'gpt-6.2-astra') and service_tier in ('default', 'fast', 'ultrafast')) or
      (workload in ('communication_base_agent', 'landing_page_creative') and model = 'gpt-6.2-sol' and service_tier = 'default')
    ))
  );

-- v3 (Creative) and v4 (transcription) delegate explicit text tiers to v2.
create or replace function public.save_openai_workload_configuration_candidate_v2(
  p_environment text, p_workload text, p_model text, p_reasoning_effort text,
  p_quality text, p_actor_user_id uuid, p_expected_version bigint, p_service_tier text
)
returns bigint language plpgsql security invoker set search_path = pg_catalog as $$
declare
  v_version bigint;
begin
  if p_service_tier is null or not coalesce(
    (p_model in ('gpt-6-luna', 'gpt-6.1-terra') and p_service_tier in ('default', 'fast')) or
    (p_model in ('gpt-6.1-sol', 'gpt-6-astra', 'gpt-6.2-astra') and p_service_tier in ('default', 'fast', 'ultrafast')) or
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
$$;

-- Fill documented efforts on available, already registered identities. Preserve
-- existing availability decisions and the Admin Models API gate for new IDs.
insert into public.openai_model_catalog_parameters (
  modality, model, parameter_kind, parameter_value, available_for_selection
)
select model.modality, model.model, 'reasoning_effort', effort.value, true
from public.openai_model_catalog_models model
cross join (values ('low'), ('medium'), ('high'), ('xhigh'), ('max')) effort(value)
where model.modality = 'responses_text'
  and model.model in ('gpt-6-astra', 'gpt-6.2-astra')
  and model.available_for_selection
on conflict (modality, model, parameter_kind, parameter_value) do nothing;

notify pgrst, 'reload schema';
commit;

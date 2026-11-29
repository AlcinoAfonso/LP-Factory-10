-- D10D / D23: extend the existing occurrence lifecycle to the new Landing Page identity.
-- No legacy landing_page economic event or old landing_page FK is reused.
begin;
alter table public.openai_cost_occurrence_lifecycle
  drop constraint openai_cost_occurrence_action,
  add constraint openai_cost_occurrence_action check (
    (product_type is null and (action_kind is null or action_kind in ('niche_resolution', 'initial_attendance')))
    or (product_type is not null and product_type='communication_base' and action_kind is not null and action_kind in
      ('category_3_generate','communication_base_generate','communication_base_adjust'))
    or (product_type is not null and product_type='landing_page' and action_kind is not null and action_kind='landing_page_create')
  ),
  drop constraint openai_cost_occurrence_product_type,
  add constraint openai_cost_occurrence_product_type check (
    product_type is null or product_type in ('communication_base','landing_page')
  );

-- Keep start_openai_cost_execution_v4 as the unchanged Base contract.
-- V5 admits only the new product after verifying a real identity row in account_landing_page_records.
create function public.start_openai_cost_execution_v5(
  p_id uuid,p_workload text,p_environment text,p_execution_origin text,
  p_universe text,p_attribution_status text,p_account_id uuid,
  p_economic_event_kind text,p_economic_event_id uuid,p_landing_page_id uuid,p_taxon_id uuid,
  p_baseline_reference text,p_baseline_version text,p_started_at timestamptz,p_occurrence_id uuid,
  p_product_type text,p_product_instance_id uuid,p_action_kind text
) returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare v_scope public.openai_cost_occurrence_lifecycle%rowtype;
begin
  if p_id is null or p_occurrence_id is null or p_product_type is distinct from 'landing_page'
    or p_action_kind is distinct from 'landing_page_create' or p_universe is distinct from 'client'
    or p_attribution_status is distinct from 'attributed' or p_account_id is null or p_product_instance_id is null
    or p_economic_event_kind is not null or p_economic_event_id is not null
    or p_landing_page_id is not null or p_taxon_id is not null then
    raise exception using errcode='22023',message='openai_lp_occurrence_dimensions_invalid';
  end if;

  -- An identity may exist before the first version; do not infer it from the retired LP table.
  perform 1 from public.account_landing_page_records lp
    where lp.account_id=p_account_id and lp.id=p_product_instance_id
      and lp.landing_page_id=p_product_instance_id and lp.version_number is null
    for share;
  if not found then raise exception using errcode='23503',message='openai_lp_identity_missing'; end if;

  -- Preserve the same locking, identity consistency and execution admission semantics as v4.
  perform pg_advisory_xact_lock(hashtextextended(p_occurrence_id::text, 102110));
  if not exists (select 1 from public.openai_cost_executions where occurrence_id=p_occurrence_id) then
    insert into public.openai_cost_occurrence_lifecycle (
      occurrence_id,product_type,product_instance_id,action_kind
    ) values (p_occurrence_id,p_product_type,p_product_instance_id,p_action_kind);
  end if;
  select * into v_scope from public.openai_cost_occurrence_lifecycle
    where occurrence_id=p_occurrence_id for no key update;
  if not found or v_scope.product_type is distinct from p_product_type
    or v_scope.product_instance_id is distinct from p_product_instance_id
    or v_scope.action_kind is distinct from p_action_kind then
    raise exception using errcode='23505',message='openai_lp_occurrence_dimensions_conflict';
  end if;

  return public.start_openai_cost_execution_v3(
    p_id,p_workload,p_environment,p_execution_origin,p_universe,p_attribution_status,
    p_account_id,p_economic_event_kind,p_economic_event_id,p_landing_page_id,p_taxon_id,
    p_baseline_reference,p_baseline_version,p_started_at,p_occurrence_id
  );
end;
$$;
revoke execute on function public.start_openai_cost_execution_v5(
  uuid,text,text,text,text,text,uuid,text,uuid,uuid,uuid,text,text,timestamptz,uuid,text,uuid,text
) from public,anon,authenticated,ai_readonly,service_role;
grant execute on function public.start_openai_cost_execution_v5(
  uuid,text,text,text,text,text,uuid,text,uuid,uuid,uuid,text,text,timestamptz,uuid,text,uuid,text
) to service_role;
notify pgrst,'reload schema';
commit;

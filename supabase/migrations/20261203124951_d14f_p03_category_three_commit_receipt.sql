begin;

create table public.communication_intelligence_commit_receipts (
  generation_id uuid primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  environment text not null check (environment in ('preview','production')),
  expected_version integer not null check (expected_version > 0),
  request_digest text not null check (request_digest ~ '^[0-9a-f]{64}$')
);
create index communication_intelligence_commit_receipts_account_idx
  on public.communication_intelligence_commit_receipts(account_id);

alter table public.communication_intelligence_commit_receipts enable row level security;
revoke all on public.communication_intelligence_commit_receipts
  from public,anon,authenticated,ai_readonly,service_role;
grant select,insert on public.communication_intelligence_commit_receipts to service_role;

create function public.commit_generated_communication_intelligence_v2(
  p_account_id uuid,
  p_expected_version integer,
  p_expected_catalog jsonb,
  p_expected_niche jsonb,
  p_generated_sections jsonb,
  p_generation_id uuid,
  p_environment text,
  p_request_digest text
) returns text
language plpgsql security invoker set search_path='' as $$
declare
  v_receipt public.communication_intelligence_commit_receipts%rowtype;
begin
  if p_generation_id is null or p_account_id is null or p_expected_version is null or p_expected_version < 1 or
     p_environment is null or p_environment not in ('preview','production') or
     p_request_digest is null or p_request_digest !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_generation_receipt' using errcode='22023';
  end if;

  -- Take the existing catalog lock before reading the receipt. A concurrent
  -- retry observes the first transaction's receipt before trying a write.
  perform pg_catalog.pg_advisory_xact_lock(253,1);
  select * into v_receipt from public.communication_intelligence_commit_receipts where generation_id=p_generation_id;
  if found then
    if (v_receipt.account_id, v_receipt.environment, v_receipt.expected_version, v_receipt.request_digest)
        is distinct from (p_account_id, p_environment, p_expected_version, p_request_digest) then
      raise exception 'generation_receipt_mismatch' using errcode='22023';
    end if;
    return 'replayed';
  end if;

  -- A caller that cannot validate the current write context may confirm history only.
  if p_generated_sections is null then return 'no_receipt'; end if;

  perform public.commit_generated_communication_intelligence_v1(
    p_account_id,p_expected_version,p_expected_catalog,p_expected_niche,p_generated_sections);
  insert into public.communication_intelligence_commit_receipts (
    generation_id,account_id,environment,expected_version,request_digest
  ) values (p_generation_id,p_account_id,p_environment,p_expected_version,p_request_digest);
  return 'saved';
end;
$$;

revoke all on function public.commit_generated_communication_intelligence_v2(uuid,integer,jsonb,jsonb,jsonb,uuid,text,text)
  from public,anon,authenticated,ai_readonly;
grant execute on function public.commit_generated_communication_intelligence_v2(uuid,integer,jsonb,jsonb,jsonb,uuid,text,text)
  to service_role;

commit;

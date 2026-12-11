begin;

insert into auth.users (id, aud, role, email, email_confirmed_at)
values
  ('d17a0000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'd17a-confirmed@example.com', now()),
  ('d17a0000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'd17a-unconfirmed@example.com', null),
  ('d17a0000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'd17a-existing@example.com', now());

insert into public.accounts (id, name, subdomain, status, owner_user_id)
values ('d17a0000-0000-4000-8000-000000000011', 'D17A Conta existente', 'd17a-existing',
  'pending_setup', 'd17a0000-0000-4000-8000-000000000003');

insert into public.account_users (account_id, user_id, role, status)
values ('d17a0000-0000-4000-8000-000000000011', 'd17a0000-0000-4000-8000-000000000003', 'owner', 'active');

insert into public.account_commercial_entitlements
  (account_id, plan_key, plan_name_snapshot, origin, status)
values ('d17a0000-0000-4000-8000-000000000011', 'lite', 'Lite', 'liberacao_manual', 'ativo');

do $$
begin
  if has_function_privilege('anon', 'public.ensure_first_account_for_current_user()', 'execute')
    or not has_function_privilege('authenticated', 'public.ensure_first_account_for_current_user()', 'execute')
  then
    raise exception 'D17A: privilégios do provisionamento divergentes';
  end if;

  if to_regclass('public.plans') is null
    or to_regclass('public.v_account_effective_limits') is not null
    or to_regclass('public.v_account_effective_limits_secure') is not null
    or to_regprocedure('public.get_account_effective_limits(uuid)') is not null
    or to_regprocedure('public.plan_limit_is_unlimited(integer)') is not null
    or to_regprocedure('public.plan_limit_value(integer)') is not null
    or exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'accounts' and column_name = 'plan_id'
    )
  then
    raise exception 'D17A: retirada incompleta ou catálogo de E10.7 indisponível';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'd17a0000-0000-4000-8000-000000000002', true);

do $$
begin
  begin
    perform public.ensure_first_account_for_current_user();
    raise exception 'D17A: cadastro sem e-mail confirmado provisionou uma conta';
  exception when insufficient_privilege then
    if sqlerrm <> 'email_confirmation_required' then
      raise;
    end if;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', 'd17a0000-0000-4000-8000-000000000001', true);

do $$
declare
  first_account record;
  retry_account record;
begin
  select * into strict first_account from public.ensure_first_account_for_current_user();
  select * into strict retry_account from public.ensure_first_account_for_current_user();
  if first_account is distinct from retry_account then
    raise exception 'D17A: tentativa repetida retornou outra conta';
  end if;

  if not exists (
    select 1 from public.v_access_context_v2
    where account_id = first_account.account_id and account_key = first_account.account_key
      and user_id = auth.uid() and account_status = 'active'
      and member_role = 'owner' and member_status = 'active' and allow
  ) then
    raise exception 'D17A: conta ativa com vínculo autorizado indisponível';
  end if;

  if exists (select 1 from public.v_account_commercial_entitlement_effective
    where account_id in (first_account.account_id, 'd17a0000-0000-4000-8000-000000000011'))
  then
    raise exception 'D17A: cadastro concedeu direito comercial ou expôs outra conta';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', 'd17a0000-0000-4000-8000-000000000003', true);

do $$
declare
  existing_account_id uuid := 'd17a0000-0000-4000-8000-000000000011';
begin
  if (select account_id from public.ensure_first_account_for_current_user()) is distinct from existing_account_id
    or not exists (select 1 from public.accounts where id = existing_account_id and status = 'pending_setup')
    or not exists (select 1 from public.v_account_commercial_entitlement_effective
      where account_id = existing_account_id and plan_key = 'lite' and is_commercially_eligible)
  then
    raise exception 'D17A: a conta preexistente ou seu direito comercial foi alterado';
  end if;
end;
$$;

reset role;

do $$
begin
  if (select count(*) from public.accounts where owner_user_id = 'd17a0000-0000-4000-8000-000000000001') <> 1
    or exists (select 1 from public.accounts where owner_user_id = 'd17a0000-0000-4000-8000-000000000002')
  then
    raise exception 'D17A: provisionamento sem confirmação ou conta duplicada';
  end if;
end;
$$;

rollback;

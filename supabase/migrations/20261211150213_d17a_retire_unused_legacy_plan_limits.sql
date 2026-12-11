-- E22.8: retire the unused limits surface. E10.7 still reads the plans catalog.
begin;

lock table public.accounts in access exclusive mode;

do $$
begin
  if exists (select 1 from public.accounts where plan_id is not null) then
    raise exception 'e22_8_legacy_plan_assignment_present';
  end if;
end;
$$;

drop function public.get_account_effective_limits(uuid) restrict;
drop view public.v_account_effective_limits_secure restrict;
drop view public.v_account_effective_limits restrict;
drop function public.plan_limit_is_unlimited(integer) restrict;
drop function public.plan_limit_value(integer) restrict;
alter table public.accounts drop column plan_id restrict;

commit;

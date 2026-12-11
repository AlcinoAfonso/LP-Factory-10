-- E22.8: activate new accounts after email confirmation, independently of commerce.
create or replace function public.ensure_first_account_for_current_user()
returns table(account_id uuid, account_key text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_account_id uuid;
  v_account_key text;
  v_attempt integer;
begin
  if v_uid is null then
    raise exception using message = 'auth_required', errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('f2.ensure_first_account:' || v_uid::text, 0));

  select a.id, a.subdomain
    into v_account_id, v_account_key
  from public.account_users au
  join public.accounts a on a.id = au.account_id
  where au.user_id = v_uid
  order by au.created_at asc, a.created_at asc
  limit 1;

  if found then
    account_id := v_account_id;
    account_key := v_account_key;
    return next;
    return;
  end if;

  if not exists (
    select 1 from auth.users u where u.id = v_uid and u.email_confirmed_at is not null
  ) then
    raise exception using message = 'email_confirmation_required', errcode = '42501';
  end if;

  for v_attempt in 1..5 loop
    begin
      v_account_key := public._gen_provisional_slug();

      insert into public.accounts (name, subdomain, status, owner_user_id)
      values ('Conta ' || v_account_key, v_account_key, 'active', v_uid)
      returning id into v_account_id;

      insert into public.account_users (account_id, user_id, role, status)
      values (v_account_id, v_uid, 'owner', 'active');

      account_id := v_account_id;
      account_key := v_account_key;
      return next;
      return;
    exception
      when unique_violation then null;
    end;
  end loop;

  raise exception using message = 'ensure_first_account_failed', errcode = 'P0001';
end;
$$;

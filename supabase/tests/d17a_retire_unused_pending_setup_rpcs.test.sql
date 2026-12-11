begin;

do $$
begin
  if exists (
    select 1 from pg_catalog.pg_proc
    where pronamespace = 'public'::regnamespace and proname in (
      'append_account_pending_setup_turn_v1',
      'claim_account_pending_setup_openai_call_v1',
      'claim_account_pending_setup_turn_v1',
      'commit_account_pending_setup_turn_v2',
      'complete_account_pending_setup_attendance_v1',
      'discard_account_pending_setup_proposal_v2',
      'set_account_pending_setup_preferred_name_v1'
    )
  ) then
    raise exception 'D17A: RPC legada ainda existe';
  end if;

  if not has_function_privilege('service_role',
    'public.complete_account_pending_setup_attendance_v3(uuid,uuid,uuid,bigint,text,boolean,text)', 'execute')
    or has_function_privilege('authenticated',
    'public.complete_account_pending_setup_attendance_v3(uuid,uuid,uuid,bigint,text,boolean,text)', 'execute')
  then
    raise exception 'D17A: ACL da conclusão vigente foi alterada';
  end if;
end;
$$;

insert into auth.users (id, aud, role, email, email_confirmed_at)
values
  ('d17a0000-0000-4000-8000-000000000031', 'authenticated', 'authenticated', 'd17a-fallback@example.com', now()),
  ('d17a0000-0000-4000-8000-000000000032', 'authenticated', 'authenticated', 'd17a-attendance@example.com', now());

insert into public.accounts (id, name, subdomain, status, owner_user_id)
values
  ('d17a0000-0000-4000-8000-000000000041', 'D17A Fallback', 'd17a-fallback',
    'pending_setup', 'd17a0000-0000-4000-8000-000000000031'),
  ('d17a0000-0000-4000-8000-000000000042', 'D17A Atendimento', 'd17a-attendance',
    'pending_setup', 'd17a0000-0000-4000-8000-000000000032');

insert into public.account_users (account_id, user_id, role, status)
values
  ('d17a0000-0000-4000-8000-000000000041', 'd17a0000-0000-4000-8000-000000000031', 'owner', 'active'),
  ('d17a0000-0000-4000-8000-000000000042', 'd17a0000-0000-4000-8000-000000000032', 'owner', 'active'),
  ('d17a0000-0000-4000-8000-000000000042', 'd17a0000-0000-4000-8000-000000000031', 'viewer', 'active');

set local role service_role;

do $$
declare
  fallback_account constant uuid := 'd17a0000-0000-4000-8000-000000000041';
  fallback_user constant uuid := 'd17a0000-0000-4000-8000-000000000031';
  attendance_account constant uuid := 'd17a0000-0000-4000-8000-000000000042';
  attendance_user constant uuid := 'd17a0000-0000-4000-8000-000000000032';
  request_id constant uuid := 'd17a0000-0000-4000-8000-000000000051';
  turn_token constant uuid := 'd17a0000-0000-4000-8000-000000000052';
  fallback_conversation uuid;
  attendance_conversation uuid;
  claimed jsonb;
begin
  fallback_conversation := public.start_account_pending_setup_v1(fallback_account, fallback_user, null);
  if public.start_account_pending_setup_v1(fallback_account, fallback_user, null) is distinct from fallback_conversation then
    raise exception 'D17A: início do fallback deixou de ser idempotente';
  end if;

  begin
    perform public.start_account_pending_setup_v2(attendance_account, fallback_user, null);
    raise exception 'D17A: atendimento iniciado por viewer';
  exception when insufficient_privilege then null;
  end;

  attendance_conversation := public.start_account_pending_setup_v2(attendance_account, attendance_user, null);
  claimed := public.claim_account_pending_setup_turn_v3(
    attendance_conversation, attendance_account, attendance_user, 1, request_id, turn_token,
    'Atendo empresas da região.'
  );

  if (claimed ->> 'version')::bigint is distinct from 2 then
    raise exception 'D17A: a reserva de turno vigente falhou';
  end if;

  if public.release_account_pending_setup_turn_v2(
    attendance_conversation, attendance_account, attendance_user, 2, turn_token
  ) is distinct from 3 then
    raise exception 'D17A: a retomada de turno vigente falhou';
  end if;
end;
$$;

reset role;

do $$
begin
  if not exists (
    select 1 from public.account_pending_setup_messages m
    join public.account_dialogues d on d.id = m.conversation_id
    join public.account_context_summaries s on s.account_id = d.account_id
    where m.id = 'd17a0000-0000-4000-8000-000000000051'
      and m.role = 'user' and m.content = 'Atendo empresas da região.'
      and d.account_id = 'd17a0000-0000-4000-8000-000000000042'
  ) then
    raise exception 'D17A: mensagem, Diálogo ou Summary vigente ausente';
  end if;
end;
$$;

-- Start at the state written by the active confirmation path.
update public.account_pending_setup_conversations
set stage = 'ready_to_complete', business_display_name = 'D17A Atendimento',
    pending_turn_intent = null, pending_turn_ordinal = null
where account_id = 'd17a0000-0000-4000-8000-000000000042';

insert into public.account_official_niches (account_id, description, revision, confirmed_by, confirmed_at)
values ('d17a0000-0000-4000-8000-000000000042', 'Atendimento a empresas', 1,
  'd17a0000-0000-4000-8000-000000000032', clock_timestamp());

set local role service_role;

do $$
declare
  attendance_account constant uuid := 'd17a0000-0000-4000-8000-000000000042';
  attendance_user constant uuid := 'd17a0000-0000-4000-8000-000000000032';
  conversation uuid;
begin
  conversation := public.start_account_pending_setup_v2(attendance_account, attendance_user, null);
  if public.complete_account_pending_setup_attendance_v3(
    conversation, attendance_account, attendance_user, 3, 'official', true, null
  ) is distinct from true then
    raise exception 'D17A: a conclusão do atendimento vigente falhou';
  end if;
end;
$$;

reset role;

do $$
begin
  if not exists (
    select 1 from public.accounts a
    join public.account_pending_setup_conversations c on c.account_id = a.id
    join public.account_dialogues d on d.id = c.id
    where a.id = 'd17a0000-0000-4000-8000-000000000042'
      and a.status = 'active' and c.stage = 'completed' and d.ended_at is not null
  ) or exists (
    select 1 from public.account_commercial_entitlements
    where account_id = 'd17a0000-0000-4000-8000-000000000042'
  ) then
    raise exception 'D17A: conclusão alterou a separação entre ativação e direito comercial';
  end if;
end;
$$;


rollback;

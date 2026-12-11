-- E22.8: remove superseded Pending Setup entry points without touching stored context.
begin;

drop function public.append_account_pending_setup_turn_v1(uuid, uuid, uuid, bigint, uuid, text, text, text, text, text) restrict;
drop function public.claim_account_pending_setup_openai_call_v1(uuid, uuid, uuid, bigint, uuid) restrict;
drop function public.claim_account_pending_setup_turn_v1(uuid, uuid, uuid, bigint, uuid) restrict;
drop function public.commit_account_pending_setup_turn_v2(uuid, uuid, uuid, bigint, uuid, text, text, text, text, jsonb, boolean, boolean, uuid) restrict;
drop function public.complete_account_pending_setup_attendance_v1(uuid, uuid, uuid, bigint, text, boolean) restrict;
drop function public.discard_account_pending_setup_proposal_v2(uuid, uuid, uuid, bigint, uuid) restrict;
drop function public.set_account_pending_setup_preferred_name_v1(uuid, uuid, uuid, text, bigint) restrict;

commit;

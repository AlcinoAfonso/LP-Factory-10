BEGIN;
SET LOCAL lock_timeout = '3s';
LOCK TABLE public.accounts IN SHARE ROW EXCLUSIVE MODE;

DO $d17a$
BEGIN
  IF EXISTS (SELECT FROM public.accounts WHERE status = 'pending_setup') THEN
    RAISE EXCEPTION 'D17A: ainda existe conta elegível ao Pending Setup';
  END IF;
END;
$d17a$;

ALTER TABLE public.accounts
  ALTER COLUMN status DROP DEFAULT,
  DROP CONSTRAINT accounts_status_chk,
  ADD CONSTRAINT accounts_status_chk CHECK (status IN ('active', 'inactive', 'suspended'));

CREATE OR REPLACE VIEW public.v_access_context_v2 WITH (security_invoker = true) AS
SELECT a.id AS account_id,
       a.subdomain AS account_key,
       a.status AS account_status,
       au.user_id,
       au.role AS member_role,
       au.status AS member_status,
       COALESCE(a.status = 'active' AND au.status = 'active', false) AS allow,
       CASE
         WHEN a.status <> 'active' THEN 'account_blocked'::text
         WHEN au.user_id IS NULL THEN 'no_membership'::text
         WHEN au.status <> 'active' THEN 'member_inactive'::text
         ELSE NULL::text
       END AS reason,
       a.name AS account_name,
       a.setup_completed_at AS account_setup_completed_at
FROM public.accounts a
LEFT JOIN public.account_users au ON au.account_id = a.id AND au.user_id = auth.uid();

-- Remove os escritores e seus auxiliares exclusivos, da entrada para os helpers.
DROP FUNCTION public.complete_account_pending_setup_attendance_v3(uuid, uuid, uuid, bigint, text, boolean, text) RESTRICT;
DROP FUNCTION public.complete_account_pending_setup_attendance_v2(uuid, uuid, uuid, bigint, text, boolean) RESTRICT;
DROP FUNCTION public.commit_account_pending_setup_turn_v5(uuid, uuid, uuid, bigint, uuid, text, text, text, timestamptz, text, text, boolean, text, jsonb, boolean, uuid, bigint, text, text, boolean, boolean, jsonb) RESTRICT;
DROP FUNCTION public.commit_account_pending_setup_turn_v4(uuid, uuid, uuid, bigint, uuid, text, text, text, text, text, jsonb, boolean, boolean, uuid, bigint) RESTRICT;
DROP FUNCTION public.commit_account_pending_setup_turn_v3(uuid, uuid, uuid, bigint, uuid, text, text, text, text, text, jsonb, boolean, boolean, uuid) RESTRICT;
DROP FUNCTION public.claim_account_pending_setup_turn_v3(uuid, uuid, uuid, bigint, uuid, uuid, text) RESTRICT;
DROP FUNCTION public.claim_account_pending_setup_turn_v2(uuid, uuid, uuid, bigint, uuid, text, text) RESTRICT;
DROP FUNCTION public.release_account_pending_setup_turn_v2(uuid, uuid, uuid, bigint, uuid) RESTRICT;
DROP FUNCTION public.set_account_pending_setup_business_name_v1(uuid, uuid, uuid, text, bigint) RESTRICT;
DROP FUNCTION public.start_account_pending_setup_v2(uuid, uuid, text) RESTRICT;
DROP FUNCTION public.start_account_pending_setup_v1(uuid, uuid, text) RESTRICT;
DROP FUNCTION public.complete_account_pending_setup_v2(uuid, uuid, uuid, bigint, text) RESTRICT;
DROP FUNCTION public.complete_account_pending_setup_v1(uuid, uuid, uuid, bigint, text) RESTRICT;
DROP FUNCTION public.effect_pending_setup_taxonomy_v1(uuid, jsonb, boolean, text) RESTRICT;
DROP FUNCTION public.assert_pending_setup_actor_v2(uuid, uuid) RESTRICT;

REVOKE INSERT, UPDATE ON TABLE public.account_pending_setup_conversations FROM service_role;

COMMIT;

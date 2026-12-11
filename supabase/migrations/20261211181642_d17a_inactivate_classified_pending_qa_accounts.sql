-- Inativação única das onze contas QA cuja origem foi confirmada no D17A.
-- Preserva a identidade financeira, os dados históricos e os vínculos de acesso.
DO $d17a$
DECLARE
  fixture record;
  owner_id uuid;
  asset_table regclass;
  has_asset boolean;
  fixture_count integer := 0;
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout', '3s', true);

  FOR fixture IN
    SELECT a.id, a.subdomain, a.status, a.domain, a.trial_ends_at, a.owner_user_id,
           a.created_at, expected.created_at AS expected_created_at, expected.owner_sha256
    FROM (VALUES
      ('acc-03cc45f8', TIMESTAMPTZ '2026-11-23 13:23:43.804637+00', 'ed7f35aebd7c8ba10e20fe390b884fd1fc4a72a965ec9a4cbc581032165a5612'),
      ('acc-45fd7b39', TIMESTAMPTZ '2026-11-20 15:06:56.710516+00', '4a6ae974da1b769f0a92ba9ec5adf4f542c7fe3187af0e283e433a341f3bc8e5'),
      ('acc-80af4e8d', TIMESTAMPTZ '2026-11-18 13:00:42.767018+00', '101cca8ab4bd1eaf4461bdd530f3216c644a008bc2e7686db5273b0603abc60f'),
      ('acc-8e90b7bb', TIMESTAMPTZ '2026-10-11 20:54:50.527648+00', '1b190690dfa4a86b378fa2dc663b4fa37d64fcf2d1e64d45395f48724c8905f7'),
      ('acc-c4dda380', TIMESTAMPTZ '2026-10-23 18:14:08.158305+00', '7c93196571d17bcbbfba0cdc829e62fb732813c28cb4fc782d845bf5bec76e13'),
      ('qa-d15e-r1-20261111-base-clinica', TIMESTAMPTZ '2026-11-11 21:41:05.905763+00', '0327929170af590c1535b9fb12895c1d31c1e1204ab465e561f4ef7be01a285a'),
      ('qa-d15e-r1-20261111-base-escola', TIMESTAMPTZ '2026-11-11 21:41:05.905763+00', '0327929170af590c1535b9fb12895c1d31c1e1204ab465e561f4ef7be01a285a'),
      ('qa-d15e-r1-20261111-cand-clinica', TIMESTAMPTZ '2026-11-11 21:41:05.905763+00', '0327929170af590c1535b9fb12895c1d31c1e1204ab465e561f4ef7be01a285a'),
      ('qa-d15e-r1-20261111-cand-jardins', TIMESTAMPTZ '2026-11-11 21:41:05.905763+00', '0327929170af590c1535b9fb12895c1d31c1e1204ab465e561f4ef7be01a285a'),
      ('qa-e10-12-compact-20261010', TIMESTAMPTZ '2026-10-10 21:32:30.057184+00', '0327929170af590c1535b9fb12895c1d31c1e1204ab465e561f4ef7be01a285a'),
      ('qa-e10-9-pb1-counter-20260921', TIMESTAMPTZ '2026-09-21 17:58:44.483101+00', '0327929170af590c1535b9fb12895c1d31c1e1204ab465e561f4ef7be01a285a')
    ) AS expected(subdomain, created_at, owner_sha256)
    JOIN public.accounts a ON a.subdomain = expected.subdomain
    ORDER BY a.id
    FOR UPDATE OF a
  LOOP
    fixture_count := fixture_count + 1;

    SELECT m.user_id INTO STRICT owner_id
    FROM public.account_users m
    JOIN auth.users u ON u.id = m.user_id
    WHERE m.account_id = fixture.id
      AND m.role = 'owner' AND m.status = 'active'
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(lower(u.email), 'UTF8')), 'hex')
          = fixture.owner_sha256
    FOR SHARE OF m;

    IF fixture.created_at IS DISTINCT FROM fixture.expected_created_at
       OR (fixture.owner_user_id IS NOT NULL AND fixture.owner_user_id <> owner_id)
       OR (SELECT count(*) FROM public.account_users WHERE account_id = fixture.id) <> 1
       OR fixture.status NOT IN ('pending_setup', 'inactive')
       OR fixture.domain IS NOT NULL OR fixture.trial_ends_at IS NOT NULL THEN
      RAISE EXCEPTION 'D17A: estado ou vínculos da conta de QA divergentes';
    END IF;

    IF fixture.status = 'inactive' THEN
      CONTINUE;
    END IF;

    FOREACH asset_table IN ARRAY ARRAY[
      'public.account_commercial_entitlements'::regclass,
      'public.account_communication_bases'::regclass,
      'public.account_landing_page_configurations'::regclass,
      'public.account_landing_page_materializations'::regclass,
      'public.account_landing_page_onboarding_configurations'::regclass,
      'public.account_landing_page_records'::regclass,
      'public.account_landing_page_shared_configurations'::regclass,
      'public.account_landing_pages'::regclass,
      'public.partner_accounts'::regclass,
      'public.stripe_webhook_events'::regclass
    ] LOOP
      EXECUTE format('SELECT EXISTS (SELECT FROM %s WHERE account_id = $1)', asset_table)
        INTO has_asset USING fixture.id;
      IF has_asset THEN
        RAISE EXCEPTION 'D17A: conta de QA agora tem dependência em %', asset_table;
      END IF;
    END LOOP;

    IF EXISTS (
      SELECT FROM storage.objects
      WHERE fixture.id::text = ANY(string_to_array(name, '/'))
         OR fixture.subdomain = ANY(string_to_array(name, '/'))
    ) OR EXISTS (
      SELECT FROM public.account_pending_setup_conversations
      WHERE account_id = fixture.id AND pending_turn_token IS NOT NULL
    ) OR EXISTS (
      SELECT FROM public.account_dialogues
      WHERE account_id = fixture.id AND (origin <> 'pending_setup' OR pending_turn_token IS NOT NULL)
    ) OR EXISTS (
      SELECT FROM public.openai_cost_executions e
      WHERE e.account_id = fixture.id AND (
        e.finished_at IS NULL OR EXISTS (
          SELECT FROM public.openai_cost_operations o WHERE o.execution_id = e.id AND o.finished_at IS NULL
        )
      )
    ) THEN
      RAISE EXCEPTION 'D17A: atividade ou material de produto na conta de QA';
    END IF;

    UPDATE public.accounts SET status = 'inactive'
    WHERE id = fixture.id AND status = 'pending_setup';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'D17A: inativação não confirmada';
    END IF;
  END LOOP;

  -- Ambientes sem as fixtures reexecutam a migration sem efeitos.
  IF fixture_count NOT IN (0, 11) THEN
    RAISE EXCEPTION 'D17A: conjunto de contas de QA incompleto';
  END IF;
END;
$d17a$;

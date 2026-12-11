-- Retirada única da fixture de setembro já classificada como descartável no D17A.
-- Preserva auth.users como referência da auditoria e não deixa alterações de schema.
DO $d17a$
DECLARE
  account_to_remove public.accounts%ROWTYPE;
  membership_to_remove uuid;
  reference_table regclass;
  has_dependency boolean;
  guard record;
  original_fk text;
  guard_signatures oid[] := ARRAY[]::oid[];
  original_guards text[] := ARRAY[]::text[];
  original_definition text;
  scoped_definition text;
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout', '3s', true);

  SELECT a.* INTO account_to_remove
  FROM public.accounts a
  JOIN auth.users u ON u.id = a.owner_user_id
  WHERE pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(lower(u.email), 'UTF8')), 'hex') =
    'a22a6e6d8ccef1aaa2cb18fca85b95145fa020867c27c798a062222738997ca1'
  FOR UPDATE OF a, u;

  -- Replay em ambientes que nunca tiveram a fixture.
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF account_to_remove.status IS DISTINCT FROM 'pending_setup'
     OR account_to_remove.created_at IS DISTINCT FROM TIMESTAMPTZ '2026-09-04 15:21:02.284541+00'
     OR account_to_remove.updated_at IS DISTINCT FROM account_to_remove.created_at
     OR current_setting('session_replication_role') <> 'origin' THEN
    RAISE EXCEPTION 'D17A: estado da fixture de setembro divergente';
  END IF;

  IF NOT EXISTS (
    SELECT FROM auth.users
    WHERE id = account_to_remove.owner_user_id
      AND created_at = TIMESTAMPTZ '2026-09-04 15:20:36.776864+00'
      AND last_sign_in_at = TIMESTAMPTZ '2026-09-04 15:21:12.34595+00'
      AND raw_app_meta_data->>'platform_admin' IS DISTINCT FROM 'true'
  ) THEN
    RAISE EXCEPTION 'D17A: identidade da fixture mudou desde a classificação';
  END IF;

  LOCK TABLE public.account_users, public.audit_logs, public.openai_lp_cost_events, storage.objects
    IN SHARE ROW EXCLUSIVE MODE;

  SELECT id INTO STRICT membership_to_remove
  FROM public.account_users
  WHERE account_id = account_to_remove.id AND user_id = account_to_remove.owner_user_id
    AND role = 'owner' AND status = 'active';

  IF EXISTS (
    SELECT FROM public.account_users
    WHERE id <> membership_to_remove AND (
      account_id = account_to_remove.id
      OR user_id = account_to_remove.owner_user_id
      OR invited_by = account_to_remove.owner_user_id
    )
  ) OR EXISTS (
    SELECT FROM public.accounts WHERE id <> account_to_remove.id
      AND owner_user_id = account_to_remove.owner_user_id
  ) THEN
    RAISE EXCEPTION 'D17A: fixture com associação adicional';
  END IF;

  -- Verifica os consumidores atuais, inclusive a contabilidade sem FK direta.
  FOR reference_table IN
    SELECT c.oid::regclass
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
      AND a.attname = 'account_id' AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped
      AND c.oid NOT IN ('public.account_users'::regclass, 'public.audit_logs'::regclass)
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT FROM %s WHERE account_id = $1)', reference_table)
      INTO has_dependency USING account_to_remove.id;
    IF has_dependency THEN
      RAISE EXCEPTION 'D17A: fixture com dependência em %', reference_table;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT FROM storage.objects
    WHERE owner_id = account_to_remove.owner_user_id::text
      OR owner::text = account_to_remove.owner_user_id::text
      OR account_to_remove.id::text = ANY(string_to_array(name, '/'))
      OR account_to_remove.subdomain = ANY(string_to_array(name, '/'))
  ) OR (
    SELECT count(*) FROM public.audit_logs WHERE account_id = account_to_remove.id
  ) <> 4 OR EXISTS (
    SELECT FROM public.audit_logs
    WHERE account_id = account_to_remove.id
      AND (action IS DISTINCT FROM 'insert' OR table_name NOT IN ('accounts', 'account_users')
           OR (event IS NOT NULL AND event <> 'hub_dispatch'))
  ) THEN
    RAISE EXCEPTION 'D17A: a fixture mudou desde a classificação de descarte';
  END IF;

  SELECT pg_catalog.pg_get_constraintdef(oid) INTO STRICT original_fk
  FROM pg_catalog.pg_constraint
  WHERE conrelid = 'public.account_users'::regclass AND conname = 'account_users_account_id_fkey'
    AND contype = 'f' AND confrelid = 'public.accounts'::regclass
    AND conkey = ARRAY[(
      SELECT attnum FROM pg_catalog.pg_attribute
      WHERE attrelid = 'public.account_users'::regclass AND attname = 'account_id'
    )]
    AND confkey = ARRAY[(
      SELECT attnum FROM pg_catalog.pg_attribute
      WHERE attrelid = 'public.accounts'::regclass AND attname = 'id'
    )]
    AND confdeltype = 'a' AND NOT condeferrable AND convalidated;

  IF (
    SELECT count(*) FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'public.account_users'::regclass AND tgenabled = 'O'
      AND (tgname, tgfoid) IN (
        ('tg_account_users_hub', 'public.hub_router()'::regprocedure),
        ('trg_account_users_guard_last_owner', 'public.tg_guard_last_owner()'::regprocedure),
        ('trg_protect_last_owner', 'public.protect_last_owner()'::regprocedure),
        ('trg_audit_account_users', 'public.audit_account_users()'::regprocedure)
      )
  ) <> 4 THEN
    RAISE EXCEPTION 'D17A: controles de membership divergentes';
  END IF;

  -- Mantém os três triggers ativos. O vínculo exato só pode desaparecer depois
  -- da exclusão do próprio tenant, dentro desta transação ainda não publicada.
  FOR guard IN SELECT * FROM (VALUES
    ('public.fn_guard_last_owner(text,jsonb,jsonb)'::regprocedure,
       'a17601c7c27245ccd2129c1a67b0a84f', 'p_kind', '(p_old->>''id'')::uuid',
       '(p_old->>''account_id'')::uuid', 'RETURN;'),
    ('public.tg_guard_last_owner()'::regprocedure,
       'c7162c1ad79091471bc738e944ceffd9', 'TG_OP', 'OLD.id', 'OLD.account_id', 'RETURN OLD;'),
    ('public.protect_last_owner()'::regprocedure,
       'd27afe04b4f9e6b70f713b85129ff228', 'TG_OP', 'OLD.id', 'OLD.account_id', 'RETURN OLD;')
  ) AS expected(signature, body_hash, operation, membership, account, return_statement)
  LOOP
    SELECT pg_catalog.pg_get_functiondef(oid) INTO STRICT original_definition
    FROM pg_catalog.pg_proc
    WHERE oid = guard.signature AND NOT prosecdef
      AND md5(replace(prosrc, E'\r', '')) = guard.body_hash;

    scoped_definition := regexp_replace(original_definition, '(?in)^(begin[ \t]*)\r?$',
      format(E'\\1\n  IF %s = ''DELETE'' AND %s = %L::uuid AND %s = %L::uuid\n'
             '    AND NOT EXISTS (SELECT FROM public.accounts WHERE id = %L::uuid) THEN\n'
             '    %s\n  END IF;',
        guard.operation, guard.membership, membership_to_remove, guard.account,
        account_to_remove.id, account_to_remove.id, guard.return_statement));

    IF scoped_definition = original_definition THEN
      RAISE EXCEPTION 'D17A: posição do guard divergente';
    END IF;
    guard_signatures := array_append(guard_signatures, guard.signature::oid);
    original_guards := array_append(original_guards, original_definition);
    EXECUTE scoped_definition;
  END LOOP;

  ALTER TABLE public.account_users
    ALTER CONSTRAINT account_users_account_id_fkey DEFERRABLE INITIALLY IMMEDIATE;
  SET CONSTRAINTS public.account_users_account_id_fkey DEFERRED;

  DELETE FROM public.accounts WHERE id = account_to_remove.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'D17A: a conta descartável não foi removida';
  END IF;

  DELETE FROM public.account_users
    WHERE id = membership_to_remove AND account_id = account_to_remove.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'D17A: o vínculo da conta descartável não foi removido';
  END IF;

  SET CONSTRAINTS public.account_users_account_id_fkey IMMEDIATE;
  ALTER TABLE public.account_users ALTER CONSTRAINT account_users_account_id_fkey NOT DEFERRABLE;

  FOR guard IN SELECT * FROM unnest(guard_signatures, original_guards) AS g(signature, definition)
  LOOP
    EXECUTE guard.definition;
    IF pg_catalog.pg_get_functiondef(guard.signature) IS DISTINCT FROM guard.definition THEN
      RAISE EXCEPTION 'D17A: definição original do guard não restaurada';
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.account_users'::regclass AND conname = 'account_users_account_id_fkey'
      AND convalidated AND NOT condeferrable AND pg_catalog.pg_get_constraintdef(oid) = original_fk
  ) OR EXISTS (
    SELECT FROM public.account_users WHERE account_id = account_to_remove.id
  ) OR EXISTS (
    SELECT FROM public.accounts WHERE id = account_to_remove.id
  ) THEN
    RAISE EXCEPTION 'D17A: exclusão ou restauração da FK incompleta';
  END IF;

  IF (SELECT count(*) FROM public.audit_logs WHERE account_id = account_to_remove.id AND action = 'delete') <> 4 THEN
    RAISE EXCEPTION 'D17A: trilha de exclusão incompleta';
  END IF;
END;
$d17a$;

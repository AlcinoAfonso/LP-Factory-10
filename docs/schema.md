0. Introdução

0.1 Cabeçalho
- Data da última atualização: 17/10/2026
- Documento: LP Factory 10 — Schema (DB Contract) v1.0.79

0.2 Contrato do documento (consulta)
- Contrato vigente do banco; não é plano de implementação.

0.2.1 TIPO_DO_DOCUMENTO
- TIPO_DO_DOCUMENTO: prescritivo

0.2.2 GUIA_DE_CONSULTA
- Consultar antes de criar/alterar SQL, migrations, objetos, constraints, índices, views, RPCs, triggers, RLS, policies ou grants.
- Runtime: `docs/base-tecnica.md`; estado/escopo dos casos: `docs/roadmap.md`. Ausências de confirmação permanecem explicitamente TBD.

1. Tabelas

1.1 accounts
1.1.1 Chaves, constraints e relacionamentos
- PK: id uuid
- UNIQUE: subdomain, domain, slug
- Status: active | inactive | suspended | pending_setup
- Coluna status: text; CHECK accounts_status_chk; NOT NULL; DEFAULT 'pending_setup'::text
- Coluna setup_completed_at: timestamptz; NULL (marcador técnico de setup concluído; write-once no MVP: set NULL → timestamp; sem overwrite; deprecated sem uso no gating/fluxo)
- FK: plan_id → plans; owner_user_id → auth.users

1.1.2 Índices
- accounts_name_gin_idx (GIN to_tsvector portuguese, name)
1.1.3 Segurança
- Trigger Hub: sim (ver seção 4)
- RLS: obrigatório
1.1.4 Policies (TBD: preencher nomes reais no Supabase)
- Select: membro ativo ou platform_admin
- Update: owner/admin (restrito)
- Insert: somente via RPC (quando aplicável)

1.2 account_users
1.2.1 Chaves, constraints e relacionamentos
- PK: id uuid
- UNIQUE: (account_id, user_id)
- Role: owner | admin | editor | viewer
- Status: pending | active | inactive | revoked
- FK: account_id → accounts; user_id → auth.users; invited_by → auth.users
1.2.2 Segurança
- Trigger Hub: sim (protege último owner)
- RLS: habilitado
- Grants finais versionados: `authenticated` com SELECT; `service_role` com SELECT, INSERT e UPDATE, sem DELETE; `ai_readonly` permanece somente com SELECT.
- Mutações operacionais de membros ocorrem somente no boundary server-only autorizado; o Trigger Hub e a proteção do último owner permanecem ativos.
1.2.3 Policies
- account_users_select_self_or_admin (SELECT): vínculo próprio, owner/admin ativo da conta ou platform admin.
- account_users_insert_by_admins (INSERT): owner/admin ativo da conta ou platform admin.
- account_users_update_by_admins (UPDATE): owner/admin ativo da conta ou platform admin, em USING e WITH CHECK.
- account_users_delete_by_admins (DELETE): owner/admin ativo da conta ou platform admin; o runtime E11 não usa DELETE.
1.2.4 Migration relacionada
- `supabase/migrations/20260727155312_e11_account_members_security.sql`: grants/ACLs descritos em 1.2.2–1.2.3.

1.3 audit_logs
1.3.1 Chaves e campos-chave
- PK: id uuid
- Campos-chave: user_id, actor_user_id, table_name, record_id, action, event, changes_json, account_id, ip_address, created_at
- `action`: operação de auditoria; valores permitidos `insert`, `update` e `delete`
- `event`: nome normalizado do evento de contexto
- `changes_json`: propriedades adicionais do evento ou diff auditado
1.3.2 Segurança
- Trigger: sem trigger próprio (sink)
- RLS: recomendado/obrigatório conforme exposição
1.3.3 Policies (TBD: preencher nomes reais no Supabase)
- Select: admins/roles autorizados ou via view v_audit_logs_norm

1.4 plans
1.4.1 Chaves e campos críticos
- PK: id uuid
- UNIQUE: name
- Campos críticos: name, max_lps, max_conversions, price_monthly, features
- name text not null
- max_lps integer null default 0
- max_conversions integer null default 0
- price_monthly numeric null default 0.00
- features jsonb null default '{}'::jsonb
- Fonte canônica parcial para E10.7: name, price_monthly, max_lps, max_conversions e features. Não é fonte suficiente para garantias, condições comerciais, URLs oficiais de checkout, promessas, descontos ou regras promocionais.
1.4.2 Segurança
- Trigger Hub: não
- RLS: conforme uso (geralmente read-only)
- Grants: `authenticated` com SELECT; `service_role` com SELECT para leitura server-side administrativa da E10.7.
1.4.3 Policies (TBD: preencher nomes reais no Supabase)
- Select: público autenticado (se aplicável) ou somente admins

1.5 account_commercial_entitlements
1.5.1 Chaves, constraints e relacionamentos
- PK: id uuid
- FK: account_id → accounts(id) ON DELETE CASCADE (constraint account_commercial_entitlements_account_id_fkey)
- CHECK: account_commercial_entitlements_plan_key_chk (plan_key IN ('starter', 'lite', 'pro', 'ultra'))
- CHECK: account_commercial_entitlements_origin_chk (origin IN ('plano_pago_confirmado', 'trial', 'liberacao_manual'))
- CHECK: account_commercial_entitlements_status_chk (status IN ('pendente_confirmacao', 'ativo', 'expirado', 'cancelado'))
- CHECK: account_commercial_entitlements_metadata_json_object_chk (metadata_json deve ser objeto JSON)
- CHECK: account_commercial_entitlements_vigencia_chk (expires_at deve ser maior que starts_at quando ambos existirem)
- CHECK: canceled_at só é permitido quando status='cancelado'
1.5.2 Campos
- id uuid not null default gen_random_uuid()
- account_id uuid not null
- plan_key text not null
- plan_name_snapshot text not null
- origin text not null
- status text not null
- starts_at timestamptz null
- confirmed_at timestamptz null
- expires_at timestamptz null
- canceled_at timestamptz null
- external_provider text null
- external_reference text null
- idempotency_key text null
- metadata_json jsonb not null default '{}'::jsonb
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()
1.5.3 Índices
- account_commercial_entitlements_account_id_idx (account_id)
- account_commercial_entitlements_status_idx (status)
- account_commercial_entitlements_expires_at_idx (expires_at)
- account_commercial_entitlements_effective_lookup_idx (account_id, status, starts_at, expires_at) WHERE status='ativo'
- account_commercial_entitlements_idempotency_key_uidx UNIQUE parcial em idempotency_key WHERE idempotency_key IS NOT NULL
1.5.4 Segurança
- Trigger: account_commercial_entitlements_set_updated_at usa public.tg_set_updated_at()
- RLS: ativo (enable row level security)
- Grants: authenticated com SELECT; service_role com SELECT, INSERT, UPDATE e DELETE
- INSERT/UPDATE/DELETE sem acesso direto amplo para authenticated; mutação somente pelo fluxo server-side autorizado com service_role, RPC ou webhook.
1.5.5 Policies
- account_commercial_entitlements_select_member_or_platform (SELECT to authenticated): is_platform_admin() OU membro ativo da conta (account_users.account_id = account_commercial_entitlements.account_id; account_users.user_id = auth.uid(); account_users.status='active')
1.5.6 Observações
- sem_entitlement e bloqueado_operacionalmente são resultados derivados, não status persistidos. Provedor, checkout, webhook, assinatura, invoice e evento externo são referências/mecanismos, não origem comercial.
- Sem payload bruto, cartão, secret ou e-mail como chave de idempotência. public.plans é fonte parcial e não comprova entitlement; leitura efetiva em 2.5.

1.5.7 stripe_webhook_events
1.5.7.1 Função
- Idempotência e auditoria operacional mínima de eventos Stripe.
- Não armazena payload bruto, secrets, dados de cartão ou PII.

1.5.7.2 Colunas
- id uuid primary key default gen_random_uuid()
- event_id text not null
- event_type text not null
- provider text not null default 'stripe'
- processing_status text not null
- account_id uuid null
- entitlement_id uuid null
- external_reference text null
- error_code text null
- metadata_json jsonb not null default '{}'::jsonb
- received_at timestamptz not null default now()
- processed_at timestamptz null
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.5.7.3 Constraints e relacionamentos
- UNIQUE: event_id
- CHECK: provider = 'stripe'
- CHECK: processing_status IN ('processing', 'processed', 'ignored', 'failed')
- CHECK: event_id não vazio
- CHECK: event_type não vazio
- CHECK: external_reference não vazio quando existir
- CHECK: error_code não vazio quando existir
- CHECK: metadata_json deve ser objeto JSON
- FK: account_id → accounts(id) ON UPDATE CASCADE ON DELETE SET NULL
- FK: entitlement_id → account_commercial_entitlements(id) ON UPDATE CASCADE ON DELETE SET NULL

1.5.7.4 Índices
- stripe_webhook_events_event_type_idx
- stripe_webhook_events_processing_status_idx
- stripe_webhook_events_account_id_idx
- stripe_webhook_events_external_reference_idx parcial quando external_reference IS NOT NULL

1.5.7.5 Segurança
- Trigger: stripe_webhook_events_set_updated_at usa public.tg_set_updated_at()
- RLS: ativo
- Grants: service_role com SELECT, INSERT e UPDATE
- public, anon e authenticated sem grants

1.6 partners
- PK: id uuid
- Campos: name, type (agency | reseller | affiliate), status (active | inactive | suspended)
- Trigger Hub: não
- RLS: conforme uso
- Policies (TBD)

1.7 partner_accounts
1.7.1 Chaves e relacionamentos
- PK composto: (partner_id, account_id)
- FK: partner_id → partners; account_id → accounts
1.7.2 Segurança
- Trigger Hub: sim
- RLS: obrigatório
1.7.3 Policies (TBD: preencher nomes reais no Supabase)
- Select: platform_admin/partner autorizado
- Insert/Update/Delete: governado via hub/regras administrativas

1.8 account_profiles
1.8.1 Chaves, constraints e relacionamentos
- PK: account_id uuid (constraint account_profiles_pkey)
- FK: account_id → accounts(id) ON DELETE CASCADE (constraint account_profiles_account_id_fkey)
- CHECK: account_profiles_preferred_channel_chk (preferred_channel IN ('email', 'whatsapp'))
1.8.2 Campos
- niche text null
- preferred_channel text not null default 'email'
- whatsapp text null
- site_url text null
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()
1.8.3 Segurança
- Trigger Hub: não.
- RLS: ativo (enable row level security)
1.8.4 Policies
- account_profiles_select_member_or_platform (SELECT to public): is_platform_admin() OU membro ativo do tenant (account_users.account_id = account_profiles.account_id; account_users.user_id = auth.uid(); account_users.status='active')
- account_profiles_insert_owner_admin_or_platform (INSERT to public): is_platform_admin() OU owner/admin ativo do tenant (account_users.role IN ('owner','admin'); status='active')
- account_profiles_update_owner_admin_or_platform (UPDATE to public): is_platform_admin() OU owner/admin ativo do tenant (USING + WITH CHECK)

1.9 account_landing_pages
1.9.1 Função
- Agregado físico herdado do produto LP retirado, sem consumidor operacional vigente.
- Status draft | active | archived; default draft, sem backfill pela expansão.

1.9.2 Colunas
- id uuid primary key default gen_random_uuid()
- account_id uuid not null
- name text not null
- slug text not null
- status text not null default 'draft'
- approved_materialization_id uuid null
- created_by uuid not null
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.9.3 Relacionamentos
- account_id referencia public.accounts(id) com ON UPDATE CASCADE e ON DELETE CASCADE.
- `(approved_materialization_id, id, account_id)` referencia `(id, landing_page_id, account_id)` de public.account_landing_page_materializations com ON UPDATE RESTRICT, ON DELETE NO ACTION e validação DEFERRABLE INITIALLY DEFERRED.
- created_by referencia auth.users(id) com ON UPDATE CASCADE e ON DELETE RESTRICT.

1.9.4 Constraints
- account_landing_pages_status_chk: status in ('draft', 'active', 'archived').
- account_landing_pages_slug_chk: slug no padrão seguro `^[a-z0-9]+(-[a-z0-9]+)*$`.
- account_landing_pages_name_chk: nome não vazio após trim.
- account_landing_pages_account_slug_uidx: UNIQUE (account_id, slug).
- account_landing_pages_id_account_id_key: UNIQUE (id, account_id), usado pelo vínculo tenant-safe da configuração de onboarding.
- account_landing_pages_approved_materialization_fkey: a revisão aprovada deve pertencer à mesma LP e conta; o ponteiro nulo significa ausência de aprovação explícita.

1.9.5 Índices
- account_landing_pages_account_id_idx em account_id.
- account_landing_pages_created_by_idx em created_by.
- account_landing_pages_status_idx em status.
- account_landing_pages_account_status_updated_idx em account_id, status, updated_at desc e id para paginação determinística do workspace.

1.9.6 Trigger
- account_landing_pages_set_updated_at: executa public.tg_set_updated_at() antes de update.

1.9.7 RLS / policies / grants
- RLS habilitado.
- Policy account_landing_pages_select_member_or_platform: permite SELECT para platform admin ou membro ativo da conta.
- authenticated: SELECT.
- service_role: SELECT, INSERT, UPDATE, DELETE.
- public e anon: sem grants.

1.9.8 Observações de escopo
- Infraestrutura inerte do produto retirado; somente a consulta de existência por conta para impedir redefinição de nicho com produto é autorizada neste recorte. Não reativa leitura de conteúdo nem escrita do produto.
- Não materializa publicação pública, domínio customizado, analytics, A/B ou IA runtime.

1.10 ai_readonly (role)
1.10.1 Segurança (parâmetros)
- LOGIN: sim
- statement_timeout: 5s
1.10.2 Escopo e grants (schema public)
- Schema: public (USAGE)
- Tabelas existentes em public: GRANT SELECT
- Novas tabelas em public: default privileges com GRANT SELECT

1.11 business_taxons

1.11.1 Chaves, constraints e relacionamentos
- PK: id uuid
- UNIQUE: slug
- CHECK: business_taxons_level_chk (level IN ('segment', 'niche', 'ultra_niche'))
- CHECK: business_taxons_selected_end_customer_research_version_chk (selected_end_customer_research_version IS NULL OR selected_end_customer_research_version > 0)
- FK: parent_id → business_taxons(id) ON UPDATE CASCADE ON DELETE SET NULL

1.11.2 Campos
- parent_id uuid null
- level text not null
- name text not null
- slug text not null
- is_active boolean not null default false; a alteração do default é forward-only e não modifica valores de linhas existentes
- selected_end_customer_research_version integer null

1.11.3 Segurança
- Trigger Hub: não
- RLS: ativo (enable row level security)
- service_role: SELECT; sem UPDATE da tabela inteira; UPDATE somente em is_active, name e slug
- anon/authenticated: sem UPDATE em selected_end_customer_research_version

1.11.4 Policies
- business_taxons_select_admin_only (SELECT to public): is_super_admin() OU is_platform_admin()
- business_taxons_insert_admin_only (INSERT to public): is_super_admin() OU is_platform_admin()
- business_taxons_update_admin_only (UPDATE to public): is_super_admin() OU is_platform_admin() (USING + WITH CHECK)
- business_taxons_delete_admin_only (DELETE to public): is_super_admin() OU is_platform_admin()

1.11.5 Índices
- business_taxons_name_normalized_idx (btree em normalize_taxon_match_text(name))
- business_taxons_slug_normalized_idx (btree em normalize_taxon_match_text(replace(slug, '-', ' ')))
- business_taxons_name_slug_fts_gin_idx (GIN em to_tsvector('portuguese', normalize_taxon_match_text(name) + slug normalizado))
- business_taxons_name_normalized_trgm_gin_idx (GIN trigram em normalize_taxon_match_text(name))
- business_taxons_slug_normalized_trgm_gin_idx (GIN trigram em slug normalizado)
- business_taxons_level_parent_name_uidx: UNIQUE em (level, parent_id, normalize_taxon_match_text(name)), com NULLS NOT DISTINCT; impede duplicação de nome normalizado no mesmo nível e pai, inclusive na raiz. Criado pela migration aplicada 20261007153217_e10_12_account_context_attendance.sql.

1.12 business_taxon_aliases

1.12.1 Chaves, constraints e relacionamentos
- PK: id uuid
- UNIQUE: (taxon_id, alias_text_normalized)
- FK: taxon_id → business_taxons(id) ON UPDATE CASCADE ON DELETE RESTRICT
- Generated column: alias_text_normalized (normalização derivada de alias_text)

1.12.2 Campos
- taxon_id uuid not null
- alias_text text not null
- alias_text_normalized text generated always as stored
- is_active boolean not null default true

1.12.3 Segurança
- Trigger Hub: não
- RLS: ativo (enable row level security)
- service_role: SELECT

1.12.4 Policies
- business_taxon_aliases_select_admin_only (SELECT to public): is_super_admin() OU is_platform_admin()
- business_taxon_aliases_insert_admin_only (INSERT to public): is_super_admin() OU is_platform_admin()
- business_taxon_aliases_update_admin_only (UPDATE to public): is_super_admin() OU is_platform_admin() (USING + WITH CHECK)
- business_taxon_aliases_delete_admin_only (DELETE to public): is_super_admin() OU is_platform_admin()

1.12.5 Índices
- business_taxon_aliases_alias_text_normalized_idx (btree em alias_text_normalized)
- business_taxon_aliases_alias_text_normalized_fts_gin_idx (GIN em to_tsvector('portuguese', alias_text_normalized))
- business_taxon_aliases_alias_text_normalized_trgm_gin_idx (GIN trigram em alias_text_normalized)

1.13 account_taxonomy

1.13.1 Chaves, constraints e relacionamentos
- PK: id uuid
- UNIQUE: (account_id, taxon_id)
- CHECK: account_taxonomy_status_chk (status IN ('active', 'inactive'))
- CHECK: account_taxonomy_source_type_chk (source_type IN ('manual', 'taxonomy_match', 'user_confirmed_ai'))
- FK: account_id → accounts(id) ON UPDATE CASCADE ON DELETE CASCADE
- FK: taxon_id → business_taxons(id) ON UPDATE CASCADE ON DELETE RESTRICT
- UNIQUE parcial: account_taxonomy_one_active_primary_idx em (account_id) WHERE is_primary = true AND status = 'active'; garante no máximo um vínculo primário ativo por conta, permite zero e preserva múltiplos vínculos não primários ou inativos.

1.13.2 Campos
- account_id uuid not null
- taxon_id uuid not null
- is_primary boolean not null default false
- status text not null
- source_type text not null
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.13.3 Segurança
- Trigger Hub: não
- RLS: ativo (enable row level security)
- service_role: SELECT, INSERT, UPDATE
- anon/authenticated/public: sem acesso direto

1.13.4 Policies
- account_taxonomy_select_admin_only (SELECT to public): is_super_admin() OU is_platform_admin()
- account_taxonomy_insert_admin_only (INSERT to public): is_super_admin() OU is_platform_admin()
- account_taxonomy_update_admin_only (UPDATE to public): is_super_admin() OU is_platform_admin() (USING + WITH CHECK)
- account_taxonomy_delete_admin_only (DELETE to public): is_super_admin() OU is_platform_admin()

1.13.5 Confirmação e redefinição de nicho
- `20261106145723_d14d_account_niche_confirmation.sql` aplicada: acrescenta `user_confirmed_at timestamptz NULL`, sem backfill e sem reescrever `source_type` existente. Vínculos `manual` e `user_confirmed_ai` já comprovam confirmação; `taxonomy_match` exige aceite persistido.
- `confirm_account_niche_v1(uuid,uuid,uuid,uuid,boolean) → uuid`: SECURITY INVOKER, search_path vazio, EXECUTE somente `service_role`/`postgres`. Server Action deriva ator do Access Context; RPC revalida conta ativa e membership owner/admin/editor, confirmação, primário esperado e hierarquia ativa nos três níveis E10.5.
- Lock da conta serializa a troca com a FK de produtos; qualquer `account_landing_pages`, inclusive draft/archived, impede substituir primário existente. Definição inicial e confirmação do mesmo vínculo continuam possíveis. Despromove anterior/promove escolhido atomicamente, conserva vínculos e proveniência e não escreve na Base ou nas resoluções históricas.
- Leitura de `user_confirmed_at` independe do gate da home D14D. A confirmação no chat usa o fluxo textual de 1.13.6. RLS e grants das tabelas permanecem iguais.

1.13.6 Nicho textual oficial
- `supabase/migrations/20261112162500_d15e_official_text_niche.sql` aplicada pelo pipeline seletivo `d15e_niche_only` em 12/11/2026, run 43341337866, após merge #1132. Fluxo semântico único, sem feature flag de classificação; execução em Platform Config 2.3. Taxons, aliases, pesquisas e vínculos legados permanecem como compatibilidade de persistência e dos consumidores existentes; sem backfill.
- `public.account_official_niches`: PK/FK `account_id → accounts(id)`; `description text NOT NULL`, aparada, 1–120 caracteres, sem controles ou `< >`; `revision bigint NOT NULL` entre 1 e 9007199254740991; `confirmed_by uuid NOT NULL`; `confirmed_at timestamptz NOT NULL`; FK composta `(account_id,confirmed_by) → account_users(account_id,user_id)`. Uma linha vigente por conta.
- RLS habilitado, sem policies. Acesso revogado de public/anon/authenticated; service_role recebe SELECT, INSERT e UPDATE, sem DELETE. Sem trigger novo. A migration revoga também todos os privilégios diretos de ai_readonly e readonly, quando existirem, na tabela e nas três RPCs novas, neutralizando grants herdados por default privileges.
- `confirm_account_official_niche_v1(uuid,uuid,text,bigint,uuid,timestamptz,boolean) → bigint`: SECURITY INVOKER, search_path vazio e EXECUTE somente service_role/postgres. Exige confirmação explícita; revalida conta ativa e membership owner/admin/editor. CAS da revisão textual e, sem linha textual, do vínculo legado observado; lock da conta serializa a alteração com inserção de produto. Produto existente impede substituir descrição vigente; definição inicial e confirmação da mesma descrição continuam possíveis. Atualização grava autor/data e incrementa revisão; mesma descrição retorna a revisão existente. Não altera taxonomia, Base, Diálogo ou Resumo.
- `commit_account_pending_setup_turn_v4(uuid,uuid,uuid,bigint,uuid,text,text,text,text,text,jsonb,boolean,boolean,uuid,bigint) → bigint`: SECURITY DEFINER, search_path vazio e EXECUTE somente service_role/postgres. Preserva lease, versão/token, idempotência, owner e escrita atômica de mensagem/estado/Resumo. Proposta semântica contém `kind=semantic`, taxonId/taxonName nulos, `nicheDescription` e `expectedNicheRevision`; confirmação consome o texto persistido e revalida a revisão observada e a guarda de produto. Proposta obsoleta falha sem efeitos parciais. Propostas taxonômicas e fallback operacionais legados conservam seus efeitos.
- `complete_account_pending_setup_attendance_v2(uuid,uuid,uuid,bigint,text,boolean) → boolean`: SECURITY DEFINER, search_path vazio e EXECUTE somente service_role/postgres. Conserva autorização, CAS, nome público exigido pela passagem, ausência de turno pendente, encerramento do Diálogo e promoção transacional/idempotente para active. Resultado official admite nicho textual ou confirmação taxonômica comprovada; fallback exige entendimento operacional confirmado e ausência de nicho oficial. Não concede entitlement.
- `complete_account_pending_setup_attendance_v3(uuid,uuid,uuid,bigint,text,boolean,text) → boolean`: migration `20261123193555_d15e_whatsapp_after_confirmation.sql`, SECURITY DEFINER e EXECUTE somente service_role/postgres. Reutiliza integralmente o gate da v2; após sucesso grava WhatsApp opcional válido no Summary, na mesma transação da conclusão, sem IA e sem alterar nome ou nicho confirmados. Nulo ou vazio não modifica o Summary; número inválido falha fechado. V2 e correção legada permanecem disponíveis.
- Prova PostgreSQL isolada: `supabase/tests/d15e_official_niche.proof.mjs`. Apply remoto confirmado por ledger e inspeção de RLS/ACLs; recibos de validação nos PRs #1132–#1133.

1.13.7 Diálogo e memória do nicho na conta ativa
- Extensão versionada em `supabase/migrations/20261113111515_d15e_transversal_memory.sql`, validada em PostgreSQL isolado por `supabase/tests/d15e_transversal_memory.proof.mjs` e aplicada em 13/11/2026 pelo escopo `d15e_memory_only`, [run 43429444373](https://github.com/AlcinoAfonso/LP-Factory-10/actions/runs/43429444373), após merge do PR #1135 (`29b4916daa3774aa74116c82e62e0486ffb6133c`). Ledger e ACLs conferidos após apply.
- `assert_account_niche_actor_v1(uuid,uuid) → void`: exige conta active e membership ativa owner/admin/editor; bloqueia conta e vínculo antes da escrita.
- `account_niche_snapshot_v1(uuid) → jsonb`: projeta descrição/revisão textual ou vínculo legado observado e distingue classificação confirmada de ausência de confirmação.
- `claim_account_niche_turn_v1(uuid,uuid,uuid,bigint,uuid,uuid,text,text) → jsonb`: abre ou reserva Diálogo account_niche da mesma conta/participante; valida versão, revisão observada e reserva concorrente. Persiste somente a mensagem submetida antes da IA; requestId permite retry sem duplicação. Retorna estado persistido, projeção recente e Summary observado.
- `20261123124000_d15e_confirm_legacy_niche_in_dialogue.sql` ajusta os corpos de claim e commit para receber confirmação conversacional da descrição legada ainda não confirmada com produto. A guarda transacional rejeita descrição divergente. Assinaturas e grants existentes são preservados.
- `commit_account_niche_turn_v1(uuid,uuid,uuid,bigint,uuid,text,text,text,text,text,timestamptz) → bigint`: reautoriza e confere versão/token, lease de seis minutos, nicho observado e guarda de produto. Compara conteúdo e updated_at do Summary observado; conflito impede sobrescrita. Grava resposta, entendimento e proposta exibida, atualiza Summary somente quando diferente e libera a reserva na mesma transação. A classificação permanece a oficial observada; mensagem/entendimento até 4.000 caracteres, proposta até 120 e Summary até 6.000.
- `release_account_niche_turn_v1(uuid,uuid,uuid,bigint,uuid) → void`: reautoriza e libera somente a reserva exata; conserva mensagens e requestId para retomada.
- `confirm_account_niche_dialogue_v1(uuid,uuid,uuid,bigint,boolean) → bigint`: exige confirmação explícita, Diálogo/participante/versão válidos e proposta persistida sem turno pendente. Consome a descrição exibida, chama confirm_account_official_niche_v1 e atualiza a mesma descrição em classification, ou c no formato compacto, do Summary atual sob lock. Preserva seus demais campos; escrita material atualiza proveniência. Falha de capacidade, concorrência ou persistência reverte também o efeito oficial. Sucesso encerra o Diálogo; repetição reconhecida é idempotente. Não altera Base, taxonomia ou consumidores legados.
- As seis funções são SECURITY INVOKER com search_path vazio. A migration concede EXECUTE a service_role e revoga PUBLIC, anon, authenticated, ai_readonly e readonly quando existentes; não altera RLS/policies das tabelas privadas nem cria trigger ou backfill.
- A migration `20261119152000_d15e_conversational_turns.sql` da Etapa 4 aguarda apply. As versões de reserva e gravação do Pending Setup (v3/v5) e da Base (v2/v2) mantêm o vínculo da síntese com a mensagem exibida e os aceites em `niche_state`. A gravação revalida o aceite da síntese antes de atualizar o Summary e aplica eventual aceite específico de nicho na mesma transação. Contratos anteriores, tabelas e grants de tabela permanecem vigentes.

1.14 content_templates

1.14.1 Chaves, constraints e relacionamentos
- PK: id uuid
- UNIQUE: (template_key, version)
- UNIQUE: (slug, version)
- UNIQUE auxiliar: (id, version)
- UNIQUE parcial: no máximo um template `active` e `is_active = true` por família com escopo `page`
- CHECK: content_templates_template_family_chk (template_family IN ('commercial_activation', 'landing_page'))
- CHECK: content_templates_template_scope_chk (template_scope IN ('page', 'section'))
- CHECK: content_templates_status_chk (status IN ('draft', 'active', 'archived'))

1.14.2 Campos
- template_key text not null
- name text not null
- slug text not null
- template_family text not null
- template_scope text not null
- status text not null
- version integer not null default 1
- is_active boolean not null default true
- payload_json jsonb not null
- notes text null
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.14.3 Segurança
- Trigger Hub: não
- RLS: ativo (enable row level security)
- service_role: SELECT

1.14.4 Policies
- content_templates_select_admin_only (SELECT to public): is_super_admin() OU is_platform_admin()
- content_templates_insert_admin_only (INSERT to public): is_super_admin() OU is_platform_admin()
- content_templates_update_admin_only (UPDATE to public): is_super_admin() OU is_platform_admin() (USING + WITH CHECK)
- content_templates_delete_admin_only (DELETE to public): is_super_admin() OU is_platform_admin()

1.14.5 Registros-base de `commercial_activation`
- Template de página: `commercial_activation_page`, slug `commercial-activation-page`, escopo `page`.
- Módulos de seção: `hero`, `benefits`, `services`, `plans`, `differentials`, `how_it_works`, `faq` e `final_cta`.
- Slugs especiais: `how-it-works` e `final-cta`; os demais coincidem com `template_key`.
- Todos pertencem à família `commercial_activation`, versão 1, status `active`, `is_active = true` e `payload_json = {}`.
- IDs físicos são UUIDs gerados pelo banco; a identidade funcional é protegida por `template_key + version` e `slug + version`.
- O provisionamento inicial cria nove registros-base e não cria vínculos em `content_template_taxons`; esses vínculos pertencem aos consumidores por taxon.
- Migration: `supabase/migrations/20260616142000_e18_commercial_activation_base_records.sql`.
- Verificação: `supabase/snippets/e18_commercial_activation_base_records_verify.sql`.

1.15 content_template_taxons

1.15.1 Chaves, constraints e relacionamentos
- PK: id uuid
- CHECK: content_template_taxons_resolution_level_chk (resolution_level IN ('generic', 'segment', 'niche', 'ultra_niche'))
- FK: template_id → content_templates(id) ON UPDATE CASCADE ON DELETE CASCADE
- FK: taxon_id → business_taxons(id) ON UPDATE CASCADE ON DELETE RESTRICT

1.15.2 Campos
- template_id uuid not null
- taxon_id uuid not null
- resolution_level text not null
- priority integer not null default 0
- is_primary boolean not null default false
- is_active boolean not null default true
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.15.3 Segurança
- Trigger Hub: não
- RLS: ativo (enable row level security)
- service_role: SELECT

1.15.4 Policies
- content_template_taxons_select_admin_only (SELECT to public): is_super_admin() OU is_platform_admin()
- content_template_taxons_insert_admin_only (INSERT to public): is_super_admin() OU is_platform_admin()
- content_template_taxons_update_admin_only (UPDATE to public): is_super_admin() OU is_platform_admin() (USING + WITH CHECK)
- content_template_taxons_delete_admin_only (DELETE to public): is_super_admin() OU is_platform_admin()

1.16 taxon_market_research

1.16.1 Chaves, constraints e relacionamentos
- PK: id uuid
- UNIQUE: (taxon_id, research_block, audience_scope, version)
- UNIQUE auxiliar: (id, taxon_id, audience_scope, version)
- CHECK: taxon_market_research_status_chk (status IN ('draft', 'active', 'archived'))
- CHECK: taxon_market_research_audience_scope_chk (audience_scope IN ('end_customer', 'business_buyer'))
- FK: taxon_id → business_taxons(id) ON UPDATE CASCADE ON DELETE RESTRICT

1.16.2 Campos
- taxon_id uuid not null
- research_block text not null
- Regra: texto governado por processo operacional, sem CHECK fechado.
- audience_scope text not null
- Regra: audience_scope define o público homogêneo da pesquisa-pai; valores permitidos: end_customer | business_buyer
- version integer not null default 1
- status text not null
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.16.3 Índices
- taxon_market_research_taxon_block_audience_version_uidx (UNIQUE em taxon_id, research_block, audience_scope, version)
- taxon_market_research_one_active_per_block_audience_uidx (UNIQUE parcial em taxon_id, research_block, audience_scope WHERE status = 'active')

1.16.4 Segurança
- Trigger Hub: não
- RLS: ativo (enable row level security)
- service_role: SELECT

1.16.5 Policies
- taxon_market_research_select_admin_only (SELECT to public): is_super_admin() OU is_platform_admin()
- taxon_market_research_insert_admin_only (INSERT to public): is_super_admin() OU is_platform_admin()
- taxon_market_research_update_admin_only (UPDATE to public): is_super_admin() OU is_platform_admin() (USING + WITH CHECK)
- taxon_market_research_delete_admin_only (DELETE to public): is_super_admin() OU is_platform_admin()

1.17 taxon_market_research_items

1.17.1 Chaves, constraints e relacionamentos
- PK: id uuid
- FK: research_id → taxon_market_research(id) ON UPDATE CASCADE ON DELETE CASCADE
- UNIQUE adicional: nenhuma.

1.17.2 Campos
- research_id uuid not null
- item_key text not null
- item_text text not null
- priority integer not null default 0
- sort_order integer not null default 999
- is_active boolean not null default true
- notes text null
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.17.3 Segurança
- Trigger Hub: não
- RLS: ativo (enable row level security)
- service_role: SELECT

1.17.4 Policies
- taxon_market_research_items_select_admin_only (SELECT to public): is_super_admin() OU is_platform_admin()
- taxon_market_research_items_insert_admin_only (INSERT to public): is_super_admin() OU is_platform_admin()
- taxon_market_research_items_update_admin_only (UPDATE to public): is_super_admin() OU is_platform_admin() (USING + WITH CHECK)
- taxon_market_research_items_delete_admin_only (DELETE to public): is_super_admin() OU is_platform_admin()

1.18 taxon_message_guides

1.18.1 Chaves, constraints e relacionamentos
- PK: id uuid
- CHECK: taxon_message_guides_context_type_chk (context_type IN ('e10_5', 'landing_page', 'email', 'whatsapp'))
- FK: research_id → taxon_market_research(id) ON UPDATE CASCADE ON DELETE CASCADE

1.18.2 Campos
- research_id uuid not null
- context_type text not null
- guide_payload_json jsonb not null
- version integer not null default 1
- is_active boolean not null default true
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.18.3 Segurança
- Trigger Hub: não
- RLS: ativo (enable row level security)

1.18.4 Policies
- taxon_message_guides_select_admin_only (SELECT to public): is_super_admin() OU is_platform_admin()
- taxon_message_guides_insert_admin_only (INSERT to public): is_super_admin() OU is_platform_admin()
- taxon_message_guides_update_admin_only (UPDATE to public): is_super_admin() OU is_platform_admin() (USING + WITH CHECK)
- taxon_message_guides_delete_admin_only (DELETE to public): is_super_admin() OU is_platform_admin()

1.19 account_niche_resolutions

1.19.1 Chaves, constraints e relacionamentos
- CHECK: account_niche_resolutions_ai_status_chk
- CHECK: account_niche_resolutions_ai_result_json_chk
- CHECK: account_niche_resolutions_ai_ux_mode_chk
- CHECK: account_niche_resolutions_user_resolution_status_chk
- CHECK: account_niche_resolutions_user_rewrite_input_chk
- FK: ai_suggested_taxon_id → business_taxons(id)
- FK: user_selected_taxon_id → business_taxons(id) ON UPDATE CASCADE ON DELETE SET NULL
- PK: account_id uuid
- FK: account_id → accounts(id)
- FK: selected_taxon_id → business_taxons(id)
- CHECK: raw_input não vazio
- CHECK: confidence
- CHECK: ai_escalation_mode
- CHECK: reason
- CHECK: resolution_status
- CHECK: score entre 0 e 1 ou NULL

1.19.2 Campos
- ai_status text null
- ai_error_code text null
- ai_model text null
- ai_schema_version text null
- ai_result_json jsonb null
- ai_ux_mode text null
- ai_suggested_taxon_id uuid null
- ai_suggested_new_taxon_label text null
- ai_needs_user_confirmation boolean null
- ai_needs_admin_review boolean null
- ai_reason text null
- ai_processed_at timestamptz null
- user_resolution_status text null
- user_selected_taxon_id uuid null
- user_confirmed_at timestamptz null
- user_rejected_at timestamptz null
- user_rewrite_input text null
- user_dismissed_at timestamptz null
- account_id uuid not null
- raw_input text not null
- selected_taxon_id uuid null
- confidence text not null
- should_use_deterministic_match boolean not null
- should_escalate_to_ai boolean not null
- ai_escalation_mode text not null
- needs_admin_review boolean not null
- reason text not null
- resolution_status text not null
- match_source text null
- score numeric null
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.19.3 Segurança
- Trigger Hub: não
- RLS: ativo
- Policies: admin-only
- Acesso direto removido de public, anon e authenticated
- service_role: SELECT, INSERT e UPDATE

1.19.4 Índices
- account_niche_resolutions_ai_suggested_taxon_id_idx

1.19A account_pending_setup_conversations

1.19A.1 Chaves, constraints e relacionamentos
- PK: id uuid; UNIQUE: (account_id, user_id).
- FK composta: (account_id, user_id) → account_users(account_id, user_id) ON UPDATE CASCADE ON DELETE RESTRICT.
- stage: identity | business_understanding | niche_confirmation | ready_to_complete | completed.
- confirmation_kind: official | operational_fallback somente em niche_confirmation; NULL nos demais stages.
- resolution_outcome: NULL antes de completed; official | operational_fallback na conclusão.
- openai_call_count: smallint obrigatório, default 0 e domínio 0–3; contador autoritativo da conversa, reservado transacionalmente antes de cada chamada OpenAI e independente do ledger financeiro.
- pending_turn_token e pending_turn_started_at são ambos NULL ou ambos preenchidos apenas durante reserva de turno em identity/business_understanding/niche_confirmation. A reserva legada usa lease de 2 minutos; as RPCs do atendimento conversacional usam 6 minutos.
- preferred_name: NULL ou 1–80 caracteres sem controle ou `@`; business_display_name: NULL ou nome público explícito de 1–120 caracteres sem controle; business_context_text: NULL ou 1–4.000 caracteres; version >= 1.
- attendance_proposal: jsonb nullable; CHECK account_pending_setup_attendance_proposal_chk permite NULL ou objeto JSON com até 16.000 bytes na representação textual.
- preferred_name_declined: boolean NOT NULL DEFAULT false.
- pending_turn_ordinal: integer nullable; FK account_pending_setup_attendance_ordinal_fk em (id, pending_turn_ordinal) → account_pending_setup_messages(conversation_id, ordinal), com ON UPDATE NO ACTION e ON DELETE NO ACTION.
- pending_turn_intent: text nullable; CHECK account_pending_setup_attendance_intent_chk admite initialize | message | confirm | clarify quando não nulo.
- last_attendance_turn_token: uuid nullable, usado pela idempotência dos efeitos concluídos.
- created_at <= updated_at; completed_at é NULL antes de completed e obrigatório/coerente na conclusão.

1.19A.2 Segurança
- Trigger Hub: não; somente evento app-level sanitizado de conclusão.
- RLS ativo, sem policies; acesso direto revogado de public, anon, authenticated e ai_readonly.
- service_role: SELECT, INSERT e UPDATE.
- Migrations aplicadas: `20260920223653_e10_9_pending_setup_conversation.sql`, `20260921170115_e10_9_pending_setup_openai_call_counter.sql`, `20260928161504_e10_11_pending_setup_business_name.sql` e `20261007153217_e10_12_account_context_attendance.sql`; esta última acrescenta os campos e constraints do atendimento conversacional.

1.19B account_pending_setup_messages

1.19B.1 Chaves, constraints e relacionamentos
- PK: id uuid; ordinal >= 1. Preserva UNIQUE (conversation_id, ordinal) e acrescenta UNIQUE (dialogue_id, ordinal).
- conversation_id nullable preserva a FK do Pending Setup. dialogue_id nullable preserva a FK de Nicho. `creative_dialogue_id` referencia a identidade de LP em `account_dialogues.landing_page_identity_id`, com ordinal único por diálogo. O CHECK exige exatamente um dos três vínculos.
- role: user | assistant; content não vazio após trim, com o teto de 4.000 caracteres preservado para Pending Setup e Nicho. `creative_synthesis` identifica somente respostas do Especialista Criativo. created_at: timestamptz NOT NULL DEFAULT now().

1.19B.2 Segurança
- Append-only operacional; Trigger Hub: não; sem update/delete de conteúdo ou auditoria row-level.
- RLS ativo, sem policies; acesso direto revogado de public, anon, authenticated e ai_readonly.
- service_role: SELECT e INSERT.

1.19C account_dialogues

1.19C.1 Chaves, campos e relacionamentos
- PK: id uuid, sem default; UNIQUE auxiliar: (id, account_id, user_id).
- account_id e user_id: uuid NOT NULL; FK composta → account_users(account_id, user_id) ON UPDATE CASCADE ON DELETE RESTRICT.
- origin: text NOT NULL, CHECK admite pending_setup, account_niche ou landing_page_creative. A origem criativa usa a identidade da LP como id do diálogo e a FK composta `(account_id, landing_page_identity_id)` para a identidade da mesma conta. Mantém um registro de criação por LP, com o nicho textual lido na abertura; conversas anteriores são preservadas.
- started_at: timestamptz NOT NULL DEFAULT now(); ended_at: timestamptz nullable, com CHECK ended_at IS NULL OR ended_at >= started_at.
- version: bigint NOT NULL DEFAULT 0, entre 0 e 9007199254740991. niche_state: jsonb NOT NULL DEFAULT {}, restrito a objeto; conserva contexto, revisão observada, requestId, resposta e proposta persistidas do nicho.
- pending_turn_token: uuid nullable; pending_turn_started_at: timestamptz nullable; CHECK exige ambos nulos ou ambos preenchidos.
- Pending Setup mantém o mesmo id da conversa e suas mensagens por conversation_id. A conta ativa usa Diálogo próprio account_niche e o vínculo alternativo dialogue_id em account_pending_setup_messages, sem nova tabela de mensagens.
- A autorização direta registra o ator e a data do clique em Criar Landing Page, sem mensagem de aprovação. Aprovações históricas mantêm mensagem, ator, data e a FK que vincula a mensagem à LP. A reserva usa o mesmo lock do diálogo; uma autorização direta impede novos turnos e não admite aprovação de síntese posterior.
- A origem criativa fixa o ambiente no primeiro turno histórico ou na reserva da criação direta. A resolução de falha exige o token vigente, libera a reserva e preserva o ID da mensagem não respondida. Uma geração reserva UUID próprio, estado e instante de início. O manifesto temporário conserva metadados e digests da entrega até a versão ser confirmada. As transições comparam UUID, estado e reserva, e a confirmação de encerramento financeiro é restrita a desfecho definitivo.
- Índice account_dialogues_account_user_started_idx em (account_id, user_id, started_at).

1.19C.2 Segurança
- RLS ativo, sem policies; PUBLIC, anon, authenticated e ai_readonly sem grants.
- service_role: SELECT, INSERT e UPDATE; sem DELETE.
- Sem participação no Trigger Hub ou trigger próprio.
- Migration aplicada: 20261007153217_e10_12_account_context_attendance.sql.
- A extensão criativa está em `20261129210000_d23_creative_dialogue.sql`; a criação direta acrescenta `claim_landing_page_creative_generation_v1` e ajusta a guarda de autorização em `20261130132644_d23_creative_direct_generation.sql`, sem criar tabelas nem reescrever registros anteriores. As novas RPCs usam SECURITY INVOKER e EXECUTE restrito a service_role. A abertura reaproveita a RPC de identidade e sua auditoria na mesma transação.
- A migration `20261130144500_d23_creative_background.sql` acrescenta snapshot E21, ID da resposta e terminal financeiro sanitizado aos diálogos criativos. A RPC `claim_landing_page_creative_background_v1`, exclusiva de `service_role`, registra o snapshot na mesma transação da reserva existente. Índices únicos impedem reutilizar UUID de geração assíncrona ou ID de resposta. O UUID da geração identifica a versão, a operação e a execução em suas respectivas tabelas. Os campos novos ficam nulos nos registros anteriores, inclusive nas tentativas indeterminadas.
- A migration `20261201194147_d23_creative_input_snapshot.sql` acrescenta `creative_input_snapshot` à reserva da Alternativa C. A RPC `claim_landing_page_creative_brief_v1`, exclusiva de `service_role`, valida conta, autor e briefing e grava a projeção da Base e os paths/digests dos originais privados no mesmo lock da reserva. As reservas anteriores conservam o campo nulo. A migration `20261202141112_d23_decouple_creative_prompt_version.sql` mantém `promptVersion` como texto não vazio na configuração da geração, com o identificador fornecido pelo runtime. A constraint e a RPC preservam as validações do contexto.

1.19D account_context_summaries

1.19D.1 Chaves, campos e relacionamentos
- account_id: uuid PK e FK → accounts(id), ON UPDATE NO ACTION e ON DELETE RESTRICT; resumo único por conta.
- summary: text nullable; CHECK permite NULL ou 1–6.000 caracteres após trim, conforme a migration aplicada `20261011121811_e10_12_summary_capacity.sql`.
- source_dialogue_id e source_user_id: uuid nullable; CHECK exige ambos nulos ou ambos preenchidos.
- FK composta (source_dialogue_id, account_id, source_user_id) → account_dialogues(id, account_id, user_id) ON UPDATE CASCADE ON DELETE RESTRICT.
- updated_at: timestamptz NOT NULL DEFAULT now(), atualizado pelas RPCs, sem trigger. No fluxo D15E, o WhatsApp opcional é incorporado ao Summary pela `complete_account_pending_setup_attendance_v3` após confirmação empresarial, atomicamente com a passagem. A `claim_account_pending_setup_turn_v3` preserva o tratamento de contato já enviado durante conversas legadas.
- Para escritas autorizadas em `account_niche`, ver §1.13.7.

1.19D.2 Segurança
- RLS ativo, sem policies; PUBLIC, anon, authenticated e ai_readonly sem grants.
- service_role: SELECT, INSERT e UPDATE; sem DELETE.
- Sem participação no Trigger Hub.
- Migration aplicada: 20261007153217_e10_12_account_context_attendance.sql.

1.20 content_template_compositions

1.20.1 Chaves, constraints e relacionamentos
- PK: id uuid
- UNIQUE: (template_id, taxon_id, version)
- UNIQUE auxiliar: (id, template_id, taxon_id, version)
- UNIQUE parcial: no máximo uma composição `active` por (template_id, taxon_id)
- CHECK: version > 0
- CHECK: status IN ('draft', 'active', 'archived')
- FK: template_id → content_templates(id) ON UPDATE CASCADE ON DELETE RESTRICT
- FK: taxon_id → business_taxons(id) ON UPDATE CASCADE ON DELETE RESTRICT

1.20.2 Campos
- template_id uuid not null
- taxon_id uuid not null
- version integer not null default 1
- status text not null default 'draft'
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.20.3 Segurança
- Trigger Hub: não
- RLS: ativo
- anon/authenticated/public: sem acesso
- service_role: SELECT

1.20.4 Índices
- `content_template_compositions_one_active_uidx`: UNIQUE parcial em (`template_id`, `taxon_id`) para `status = 'active'`.
- `content_template_compositions_taxon_id_idx`: btree em `taxon_id`.

1.20.5 Triggers
- `content_template_compositions_set_updated_at`: executa `public.tg_set_updated_at()` antes de UPDATE.

1.21 content_template_composition_items

1.21.1 Chaves, constraints e relacionamentos
- PK: id uuid
- UNIQUE: (composition_id, sort_order)
- CHECK: variant_key descritivo no formato `modulo.variante`
- CHECK: sort_order >= 0
- CHECK: config_json é objeto JSON
- FK: composition_id → content_template_compositions(id) ON UPDATE CASCADE ON DELETE CASCADE
- FK: module_template_id → content_templates(id) ON UPDATE CASCADE ON DELETE RESTRICT

1.21.2 Campos
- composition_id uuid not null
- module_template_id uuid not null
- variant_key text not null
- sort_order integer not null
- is_required boolean not null default true
- config_json jsonb not null default '{}'
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.21.3 Segurança
- Trigger Hub: não
- RLS: ativo
- anon/authenticated/public: sem acesso
- service_role: SELECT

1.21.4 Índices
- `content_template_composition_items_module_template_id_idx`: btree em `module_template_id`.

1.21.5 Triggers
- `content_template_composition_items_set_updated_at`: executa `public.tg_set_updated_at()` antes de UPDATE.

1.22 content_artifacts

1.22.1 Chaves, constraints e relacionamentos
- PK: id uuid
- UNIQUE: (template_id, composition_id, taxon_id, audience_scope, research_version, artifact_version)
- UNIQUE parcial: no máximo um artefato `published` por (template_id, taxon_id, audience_scope)
- CHECK: audience_scope IN ('end_customer', 'business_buyer')
- CHECK: versões de template, composição, pesquisa e artefato > 0
- CHECK: status IN ('draft', 'published', 'archived')
- CHECK: ciclo de vida coerente com published_at e archived_at
- CHECK: content_json e provenance_json são objetos JSON
- FK composta: (template_id, template_version) → content_templates(id, version)
- FK composta: (composition_id, template_id, taxon_id, composition_version) → content_template_compositions(id, template_id, taxon_id, version)
- FK: taxon_id → business_taxons(id) ON UPDATE CASCADE ON DELETE RESTRICT

1.22.2 Campos
- template_id uuid not null
- composition_id uuid not null
- taxon_id uuid not null
- audience_scope text not null
- template_version integer not null
- composition_version integer not null
- research_version integer not null
- artifact_version integer not null default 1
- status text not null default 'draft'
- content_json jsonb not null
- provenance_json jsonb not null
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()
- published_at timestamptz null
- archived_at timestamptz null

1.22.3 Segurança
- Trigger Hub: não
- RLS: ativo
- public/anon: sem acesso
- authenticated: SELECT, INSERT e UPDATE restrito às colunas `content_json` e `provenance_json` somente em artefatos `draft`
- service_role: SELECT, INSERT, UPDATE
- Policies:
  - content_artifacts_select_admin_only (SELECT to authenticated): is_super_admin() OU is_platform_admin()
  - content_artifacts_insert_admin_draft_only (INSERT to authenticated): is_super_admin() OU is_platform_admin(); somente `status = 'draft'`, `published_at IS NULL` e `archived_at IS NULL`
  - content_artifacts_update_admin_draft_content_only (UPDATE to authenticated): is_super_admin() OU is_platform_admin(); somente `status = 'draft'`, `published_at IS NULL` e `archived_at IS NULL` (USING + WITH CHECK)

1.22.4 Índices
- `content_artifacts_one_published_uidx`: UNIQUE parcial em (`template_id`, `taxon_id`, `audience_scope`) para `status = 'published'`.
- `content_artifacts_composition_id_idx`: btree em `composition_id`.
- `content_artifacts_taxon_id_idx`: btree em `taxon_id`.

1.22.5 Triggers
- `content_artifacts_set_updated_at`: executa `public.tg_set_updated_at()` antes de UPDATE.

1.23 content_artifact_research_sources

1.23.1 Chaves, constraints e relacionamentos
- PK: (artifact_id, research_id)
- FK composta: (artifact_id, taxon_id, audience_scope, research_version) → content_artifacts(id, taxon_id, audience_scope, research_version)
- FK composta: (research_id, taxon_id, audience_scope, research_version) → taxon_market_research(id, taxon_id, audience_scope, version)

1.23.2 Campos
- artifact_id uuid not null
- research_id uuid not null
- taxon_id uuid not null
- audience_scope text not null
- research_version integer not null
- created_at timestamptz not null default now()

1.23.3 Segurança
- Trigger Hub: não
- RLS: ativo
- public/anon: sem acesso
- authenticated: SELECT, INSERT
- service_role: SELECT, INSERT
- Policies:
  - content_artifact_research_sources_select_admin_only (SELECT to authenticated): is_super_admin() OU is_platform_admin()
  - cars_insert_admin_business_buyer_only (INSERT to authenticated): is_super_admin() OU is_platform_admin(); somente `audience_scope = 'business_buyer'`

1.23.4 Índices
- `content_artifact_research_sources_research_id_idx`: btree em `research_id`.

1.26 account_landing_page_onboarding_configurations
1.26.1 Função
- Agregado físico versionado da configuração legada da primeira LP Starter, sem consumidor vigente; não há onboarding_status persistido.

1.26.2 Colunas
- account_id uuid primary key
- landing_page_id uuid null
- catalog_version integer not null
- `values` jsonb not null default '{}'::jsonb
- revision bigint not null default 1
- created_by uuid not null
- updated_by uuid not null
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.26.3 Relacionamentos e constraints
- account_id referencia public.accounts(id) com ON UPDATE CASCADE e ON DELETE CASCADE.
- `(landing_page_id, account_id)` referencia `(id, account_id)` de public.account_landing_pages com ON UPDATE CASCADE e ON DELETE RESTRICT.
- created_by e updated_by referenciam auth.users(id) com ON UPDATE CASCADE e ON DELETE RESTRICT.
- `catalog_version > 0`, `revision > 0` e `jsonb_typeof(values) = 'object'`.
- A PK em account_id mantém exatamente uma configuração por conta.

1.26.4 Índice
- `account_landing_page_onboarding_configurations_landing_page_id_idx`: btree parcial em landing_page_id quando não nulo.

1.26.5 Segurança e triggers
- RLS habilitado e nenhuma policy.
- public, anon, authenticated e ai_readonly: sem grants.
- service_role: SELECT, INSERT e UPDATE; sem DELETE.
- `account_landing_page_onboarding_configurations_set_updated_at`: executa `public.tg_set_updated_at()` antes de UPDATE.
- `account_landing_page_onboarding_configurations_prevent_rebind`: trigger BEFORE UPDATE de landing_page_id; permite somente NULL → draft válido da mesma conta e rejeita rebind ou desvinculação.
- `public.prevent_account_landing_page_onboarding_rebind()`: SECURITY INVOKER, search_path fixado e sem EXECUTE para roles externas.

1.26.6 Observações de escopo
- A configuração parcial permanece neste agregado e não é copiada para `account_landing_pages`.
- Logo permanece opcional; não há bucket, Storage, Blob, URL ou infraestrutura de assets neste contrato.
- O agregado não participa do Trigger Hub.

1.27 account_landing_page_materializations
1.27.1 Estado hospedado atual — revisões append-only 1:N
- Agregado físico herdado, append-only 1:N por LP, sem entidade concorrente ou consumidor runtime vigente.
- Migration aplicada: `supabase/migrations/20260817180000_e19_4_4_landing_page_revisions.sql`. Linha anterior preservada como revisão 1, sem overwrite; revisão corrente física é a válida de maior revision_number, sem flag mutável.

1.27.2 Colunas
- id uuid primary key default gen_random_uuid()
- landing_page_id uuid not null
- account_id uuid not null
- revision_number bigint not null, positivo
- attempt_id uuid nullable somente para materializações históricas anteriores à evolução 1:N
- content_json jsonb not null
- generation_context_snapshot_json jsonb not null
- created_by uuid not null
- created_at timestamptz not null default now()

1.27.3 Relacionamentos e constraints
- `(landing_page_id, account_id)` referencia `(id, account_id)` de public.account_landing_pages com ON UPDATE RESTRICT e ON DELETE CASCADE.
- account_id referencia public.accounts(id) com ON UPDATE RESTRICT e ON DELETE CASCADE.
- created_by referencia auth.users(id) com ON UPDATE RESTRICT e ON DELETE RESTRICT.
- `(landing_page_id, revision_number)` é único; `attempt_id` é único quando não nulo.
- `(id, landing_page_id, account_id)` é único e sustenta o ponteiro tenant-safe de aprovação explícita em `account_landing_pages`.
- Linhas históricas recebem novo `id` e `revision_number = 1`, preservando conteúdo, snapshot, autoria e timestamp.
- `content_json` e `generation_context_snapshot_json` devem ser objetos JSON.

1.27.4 Índices
- `account_landing_page_materializations_account_id_idx`: btree em account_id.
- `account_landing_page_materializations_created_by_idx`: btree em created_by.
- `account_landing_page_materializations_attempt_id_uidx`: unicidade parcial de attempt_id não nulo.
- `account_landing_page_materializations_current_idx`: btree em account_id, landing_page_id e revision_number desc.
- Contrato versionado: `account_lp_materializations_identity_funnel_idx`, `account_lp_materializations_identity_transaction_idx` e `account_lp_materializations_identity_offer_idx`, btree parciais em `(account_id, landing_page_id, revision_number asc)`, sem INCLUDE. Os predicados literais correspondem, respectivamente, à presença elegível de funnel, transaction e oferta current/legacy da RPC em 3.8.5; acrescentam custo de armazenamento e de avaliação/indexação no append.

1.27.5 Segurança e acesso
- RLS habilitado e nenhuma policy.
- public, anon, authenticated e ai_readonly: sem grants.
- service_role: SELECT direto; sem INSERT, UPDATE, DELETE ou TRUNCATE direto.
- `public.append_account_landing_page_materialization_v1(...)`: SECURITY DEFINER, owner postgres, search_path fixado, EXECUTE exclusivo de service_role e append tenant-safe sob lock da LP pai.
- `public.e19_4_landing_page_revision_readiness()`: probe read-only com EXECUTE exclusivo de service_role.
- Não há trigger nem participação no Trigger Hub.

1.27.6 Contrato operacional
- O append valida conta, LP operacional em `draft | active`, attempt, conteúdo e snapshot; `archived` rejeita attempts inéditos, enquanto retry tenant-safe do mesmo `attempt_id` já materializado retorna a revisão existente mesmo após arquivamento, sem overwrite.
- O conteúdo final combina apresentação validada, bindings determinísticos e referência canônica da mídia. O snapshot preserva contexto autorizado, configurações, usage, latência, validações e custo indisponível, sem secret, resposta bruta, raciocínio privado ou URL assinada.
- Migration histórica preservada: `supabase/migrations/20260811133500_e19_4_4_landing_page_materializations.sql`.
- Evolução 1:N aplicada: `supabase/migrations/20260817180000_e19_4_4_landing_page_revisions.sql`.
- Verificação read-only: `supabase/snippets/e19_4_4_landing_page_materializations_verify.sql`; casos SQL: `supabase/tests/e19_4_4_landing_page_materializations.test.sql`.
- Expand backward-compatible repo-only: `supabase/migrations/20260820214422_e19_5_expand_landing_page_status.sql`; verificação `supabase/snippets/e19_5_expand_landing_page_status_verify.sql`; casos SQL `supabase/tests/e19_5_expand_landing_page_status.test.sql`.

1.27.7 Storage privado
- O bucket privado `landing-page-revision-assets` está ativo no ambiente hospedado com limite de 5 MB e MIME permitido somente `image/webp`.
- Nenhuma policy de storage.objects concede leitura ou escrita direta do bucket a anon ou authenticated.
- A identidade persistida da mídia usa bucket e path estáveis com metadata; URL assinada é temporária, server-side e nunca integra a identidade do asset.

1.28 openai_workload_operational_configurations
1.28.1 Função e unidade
- Agregado aplicado por `supabase/migrations/20260820190422_e21_2_3_openai_workload_operational_configurations.sql`; uma linha por environment + workload, com PK composta que governa o lock das RPCs.
- environment somente production | preview; Development fora desta residência.
- CHECKs openai_workload_operational_configurations_workload_chk e openai_workload_operational_configurations_modality_chk admitem niche_resolution, commercial_activation_draft_generation, landing_page_draft_generation, landing_page_draft_image_generation, communication_base_stage1_assistance, communication_base_stage2_intelligence e pending_setup_conversation. Somente landing_page_draft_image_generation usa image_generation; demais responses_text.
- Unidades mutáveis de taxon_input_catalog_sufficiency_evaluation e landing_page_dynamic_market_research removidas; revisões/ativações históricas preservadas inertes. Quatro unidades antigas de drafts também permanecem inertes, fora da allowlist corrente do runtime.

1.28.2 Colunas
- `candidate_image_model text null`: somente para `landing_page_creative`, vinculado à candidata textual; qualidade/size seguem seleção automática da ferramenta.
- environment text not null
- workload text not null
- modality text not null (`responses_text | image_generation`, derivada pelo workload)
- active_revision_id uuid not null
- pending_revision_id uuid null
- candidate_model text null
- candidate_reasoning_effort text null
- candidate_quality text null
- candidate_saved_by uuid null
- candidate_saved_at timestamptz null
- configuration_version bigint not null default 1
- created_at timestamptz not null default now()
- updated_at timestamptz not null default now()

1.28.3 Relacionamentos e invariantes
- `(active_revision_id, environment, workload)` e `(pending_revision_id, environment, workload)` referenciam a chave candidata `(id, environment, workload)` de `openai_workload_configuration_revisions`, sempre com ON UPDATE RESTRICT e ON DELETE RESTRICT.
- candidate_saved_by referencia auth.users(id) com ON UPDATE RESTRICT e ON DELETE RESTRICT.
- Exatamente um entre candidata mutável e revisão validada pendente pode existir; candidata ausente exige que todos os seus campos sejam nulos.
- pending_revision_id deve ser nulo ou diferente de active_revision_id; uma revisão já ativa não constitui substituição pendente.
- Candidata textual exige identificador técnico de modelo e `reasoning_effort` em `none | low | medium | high | xhigh | max`, sempre sem quality; sua elegibilidade corrente é revalidada nas tabelas do catálogo E21.2.5.
- Candidata de imagem exige identificador técnico de modelo e `quality` em `low | medium | high`, sem reasoning_effort; disponibilidade corrente não integra o snapshot da unidade.
- configuration_version é positivo e funciona como token otimista obrigatório de toda transição.

1.28.4 Índices, bootstrap e segurança
- `openai_workload_operational_configurations_active_revision_idx`: btree em active_revision_id + unidade.
- `openai_workload_operational_configurations_pending_revision_idx`: btree parcial em pending_revision_id + unidade quando não nulo.
- Migrations aplicadas: `supabase/migrations/20260927163500_e21_2_communication_base_workloads.sql` inclui as duas etapas da Base e suas quatro cadeias bootstrap Preview/Production; `20261007153217_e10_12_account_context_attendance.sql` inclui pending_setup_conversation/responses_text e duas cadeias bootstrap. Bootstrap não substitui prova operacional do lifecycle; configuração efetiva em `docs/platform-config.md` — 3.5.
- RLS habilitado e nenhuma policy.
- public, anon, authenticated e ai_readonly: sem grants.
- service_role: SELECT e UPDATE nas colunas necessárias às transições do lifecycle; sem INSERT, DELETE ou TRUNCATE.

1.29 openai_workload_configuration_revisions
1.29.1 Função e colunas
- Snapshots validados e append-only da configuração operacional por unidade.
- `image_model text null`: obrigatório no snapshot `landing_page_creative`, nulo nas demais unidades. Revisions anteriores permanecem inalteradas.
- id uuid primary key default gen_random_uuid()
- environment text not null
- workload text not null
- modality text not null
- revision_number bigint not null e positivo
- model text not null
- reasoning_effort text null
- quality text null
- validated_by uuid null somente no bootstrap
- validated_at timestamptz not null default now()
- proof_metadata jsonb not null

1.29.2 Relacionamentos, constraints e índices
- `(environment, workload, revision_number)` é único e `(id, environment, workload)` é chave candidata unit-safe para os ponteiros e eventos.
- validated_by referencia auth.users(id) com ON UPDATE RESTRICT e ON DELETE RESTRICT.
- Ambiente e workload permanecem fechados; modalidade, identificador técnico do modelo e parâmetro tipado preservam o shape da revisão sem exigir disponibilidade corrente no catálogo.
- As chaves comuns de `proof_metadata` são `schema_version`, `proof_kind`, `proof_result`, `request_id`, `provider_request_id`, `latency_ms`, `contract_version` e `source`. As extensões de prova dependem da configuração da revisão.
- Após a migration `20261203223916_e21_niche_audio_transcription.sql`, a candidata e a revisão de `pending_setup_conversation` admitem `candidate_transcription_model` e `transcription_model` opcionais. Para essas revisões, a prova operacional também exige `transcription_model` correspondente e `transcription_provider_request_id` técnico. A leitura do modelo ativo é exclusiva de `service_role` pela RPC `read_openai_active_niche_transcription_v1`.
- `schema_version` é obrigatório, número inteiro JSON e exatamente 1; `proof_kind` é string obrigatória `bootstrap | operational`; `proof_result` é string obrigatória e exatamente `approved`.
- `request_id` e `provider_request_id` podem estar ausentes ou ser JSON null; quando presentes como valor, são strings de 1 a 128 caracteres no formato técnico `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`.
- `latency_ms` pode estar ausente ou ser JSON null; quando presente como valor, é número inteiro JSON entre 0 e 900000 inclusive.
- `contract_version` pode estar ausente ou ser JSON null; quando presente como valor, é número inteiro JSON entre 1 e 1000 inclusive.
- `source` é string obrigatória e vinculada ao kind: `repo_catalog` para `bootstrap` e `openai_api` para `operational`.
- Revisão bootstrap preserva source `repo_catalog`, resultado aprovado e validated_by nulo; revisão operacional exige source `openai_api`, prova aprovada e validated_by não nulo. Prompt, resposta, secret, PII, payload de negócio e raciocínio privado não têm chave aceita.
- `openai_workload_configuration_revisions_validated_by_idx`: btree parcial em validated_by quando não nulo.

1.29.3 Segurança e imutabilidade
- RLS habilitado e nenhuma policy.
- public, anon, authenticated e ai_readonly: sem grants.
- service_role: SELECT e INSERT; sem UPDATE, DELETE ou TRUNCATE.
- O trigger `openai_workload_configuration_revisions_append_only` rejeita UPDATE e DELETE inclusive quando houver privilégio superior ao grant operacional.

- D23A/E21 (migration `20261129181000_e21_lp_creative_image_model.sql`, a aplicar antes do runtime): adiciona o workload `landing_page_creative` a sete allowlists sem alterar as outras unidades; bootstrap GPT-6.2-Sol/high/Standard com `gpt-image-2.6-sunburst` em Preview/Production. Candidate v3, promoção v2 e descarte v2 preservam as RPCs anteriores, revalidam o modelo de imagem contra o catálogo e usam as ativações e rollback existentes. Proof metadata do bootstrap não substitui QA real da ferramenta.
- E21 Astra (migration `20261207154110_e21_astra_service_tiers.sql`, apply pendente): amplia as constraints de candidata/revisão e a gravação v2 delegada pelas v3/v4 para Standard, Fast e Ultrafast em `gpt-6-astra` e `gpt-6.2-astra`. Completa os esforços ausentes somente para identidades Astra já disponíveis no catálogo global. Identidade ausente requer cadastro e liberação no Admin. Candidatas, provas e ativações seguem por ambiente.

1.30 openai_workload_configuration_activations
1.30.1 Função e colunas
- Histórico append-only de `bootstrap | activate | rollback`, ordenado por activation_number dentro da unidade.
- id uuid primary key default gen_random_uuid()
- environment text not null
- workload text not null
- modality text not null
- activation_number bigint not null e positivo
- event_type text not null
- previous_revision_id uuid null somente no bootstrap
- target_revision_id uuid not null
- actor_user_id uuid null somente no bootstrap
- created_at timestamptz not null default now()

1.30.2 Relacionamentos, lifecycle e índices
- `(environment, workload, activation_number)` é único.
- previous_revision_id e target_revision_id usam FKs compostas unit-safe para `(id, environment, workload)` de revisões, com ON UPDATE RESTRICT e ON DELETE RESTRICT.
- actor_user_id referencia auth.users(id) com ON UPDATE RESTRICT e ON DELETE RESTRICT.
- O evento bootstrap é sempre activation_number 1, sem anterior e sem ator; activate/rollback exigem sequência posterior, anterior diferente do alvo e ator humano não nulo.
- Índices compostos sustentam as FKs de target_revision_id e previous_revision_id; índice parcial cobre actor_user_id não nulo.

1.30.3 Segurança e imutabilidade
- RLS habilitado e nenhuma policy.
- public, anon, authenticated e ai_readonly: sem grants.
- service_role: SELECT e INSERT; sem UPDATE, DELETE ou TRUNCATE.
- O trigger `openai_workload_configuration_activations_append_only` rejeita UPDATE e DELETE.
- Verificador read-only: `supabase/snippets/e21_2_3_openai_workload_operational_configurations_verify.sql`; teste transacional com rollback: `supabase/tests/e21_2_3_openai_workload_operational_configurations.test.sql`.

1.31 account_landing_page_shared_configurations
1.31.1 Função e residência
- Residência física herdada de configurações compartilhadas do produto E19 retirado; não é autoridade factual e não possui consumidor E20 vigente.
- O shape legado de `values` permanece declarativo por `scope`; a tabela não replica `taxon_factual_fields` nem participa da cobertura corrente.

1.31.2 Colunas e constraints
- account_id uuid primary key
- catalog_version integer not null e positivo
- values jsonb not null default '{}'::jsonb
- revision bigint not null default 1 e positiva
- created_by uuid not null; updated_by uuid not null
- created_at timestamptz not null default now(); updated_at timestamptz not null default now()
- account_id referencia public.accounts(id) com ON UPDATE CASCADE e ON DELETE CASCADE.
- created_by e updated_by referenciam auth.users(id) com ON UPDATE CASCADE e ON DELETE RESTRICT.
- O check de shape aceita somente objetos `{ scope, value }` com scope `account | business`; sem colunas de initialized, complete ou status.

1.31.3 Segurança e ciclo de vida
- RLS habilitado e nenhuma policy.
- public, anon, authenticated e ai_readonly: sem grants.
- service_role: SELECT, INSERT e UPDATE; sem DELETE ou TRUNCATE.
- O trigger `account_landing_page_shared_configurations_set_updated_at` atualiza updated_at antes de update.
- Não há backfill, placeholder ou criação corrente; eventual limpeza destrutiva exige recorte próprio.

1.32 account_landing_page_configurations
1.32.1 Função e residência
- Residência física herdada de configurações por LP do produto E19 retirado; não é autoridade factual e não possui consumidor E20 vigente.
- O shape legado de `values` permanece declarativo por `scope`; a tabela não replica `taxon_factual_fields` e nenhuma completude corrente é derivada de `catalog_version`.

1.32.2 Colunas, constraints e índice
- landing_page_id uuid primary key; account_id uuid not null
- catalog_version integer not null e positivo
- values jsonb not null default '{}'::jsonb
- revision bigint not null default 1 e positiva
- created_by uuid not null; updated_by uuid not null
- created_at timestamptz not null default now(); updated_at timestamptz not null default now()
- `(landing_page_id, account_id)` referencia `(id, account_id)` de public.account_landing_pages com ON UPDATE CASCADE e ON DELETE CASCADE.
- account_id referencia public.accounts(id) com ON UPDATE CASCADE e ON DELETE CASCADE; created_by e updated_by referenciam auth.users(id) com ON UPDATE CASCADE e ON DELETE RESTRICT.
- O check de shape aceita somente objetos `{ scope, value }` com scope `offer | campaign | landing_page`; sem colunas de initialized, complete ou status.
- `account_landing_page_configurations_account_idx`: btree em account_id e landing_page_id.

1.32.3 Segurança e ciclo de vida
- RLS habilitado e nenhuma policy.
- public, anon, authenticated e ai_readonly: sem grants.
- service_role: SELECT, INSERT e UPDATE; sem DELETE ou TRUNCATE.
- O trigger `account_landing_page_configurations_set_updated_at` atualiza updated_at antes de update.
- Não há backfill, placeholder, inicialização ou escrita corrente; eventual limpeza destrutiva exige recorte próprio.
- Migration aplicada: `supabase/migrations/20260822170000_e19_5_3_landing_page_workspace.sql`.

1.33 openai_model_catalog_models
1.33.1 Função e colunas
- Catálogo global server-side das identidades de modelo elegíveis para novas candidatas, separado da revisão ativa por ambiente/workload.
- PK composta: `(modality, model)`; modality aceita `responses_text | image_generation` e model usa o formato técnico `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`.
- `available_for_selection boolean not null default false`; `catalog_version bigint not null default 1` e positivo.
- `updated_by uuid null` referencia `auth.users(id)` com ON UPDATE/DELETE RESTRICT; `created_at` e `updated_at` são timestamptz não nulos e monotônicos.
- Modelo novo nasce indisponível e deve possuir ao menos um parâmetro associado na mesma transação; o bootstrap idempotente cria Mini, Luna, Terra, Sol e GPT Image 2 disponíveis sem alterar lifecycle existente.
- O RPC de criação rejeita outra identidade na mesma modalidade que difira apenas por caixa, sob advisory lock transacional na identidade comparada. A PK e a grafia original permanecem exatas; identidades históricas não são renomeadas nem fundidas.

1.33.2 Segurança e imutabilidade de identidade
- RLS habilitado e nenhuma policy.
- public, anon, authenticated e ai_readonly: sem grants.
- service_role: SELECT, INSERT e UPDATE; sem DELETE ou TRUNCATE.
- O trigger `openai_model_catalog_models_prevent_delete` rejeita DELETE; o constraint trigger diferido `openai_model_catalog_model_has_parameter` impede modelo sem parâmetro.
- A extensão `openai_model_catalog_transcription_models` mantém o catálogo de áudio E21 sem parâmetros textuais e preserva a projeção legada. Identidade técnica, disponibilidade, versão otimista e auditoria do ator seguem o catálogo. RLS sem policies e grants de leitura, inserção e atualização de disponibilidade e auditoria apenas a `service_role`.
- A migration E21.2.6 retira `GPT-6-Sol` das novas seleções e o RPC de disponibilidade impede redisponibilizar `GPT-6-Sol` ou `GPT-6-luna`. `gpt-6-luna` só é criada pela reconciliação focal após validação externa server-side e nasce indisponível com `xhigh` indisponível; a variante histórica é indisponibilizada na mesma transação.

1.34 openai_model_catalog_parameters
1.34.1 Função, chave e shape
- PK composta: `(modality, model, parameter_kind, parameter_value)`; FK `(modality, model)` referencia `openai_model_catalog_models` com ON UPDATE/DELETE RESTRICT.
- Texto aceita somente `parameter_kind = reasoning_effort` com valor `none | low | medium | high | xhigh | max`; imagem aceita somente `parameter_kind = quality` com valor `low | medium | high`.
- `available_for_selection boolean not null default false`; `catalog_version bigint not null default 1` e positivo; `updated_by`, `created_at` e `updated_at` seguem o contrato de auditoria do modelo.
- Uma combinação é elegível somente quando modelo e parâmetro exatos estão disponíveis; nenhuma combinação é inferida por produto cartesiano.

1.34.2 Segurança, artefatos e estado de apply
- RLS habilitado, zero policies e ACLs iguais a 1.33.2; trigger openai_model_catalog_parameters_prevent_delete rejeita DELETE. INFO de RLS sem policy compatível com acesso exclusivo service_role.
- Migrations aplicadas: `supabase/migrations/20260823144334_e21_2_5_openai_model_catalog.sql` e `supabase/migrations/20260926111926_e21_2_6_openai_model_catalog_identity.sql`.
- Testes transacionais: `supabase/tests/e21_2_5_openai_model_catalog.test.sql` e `supabase/tests/e21_2_6_openai_model_catalog_identity.test.sql`; verificador read-only: `supabase/snippets/e21_2_5_openai_model_catalog_verify.sql`.

1.35 taxon_factual_fields
1.35.1 Função e autoridade
- Tabela física histórica do catálogo factual E20.8, sem autoridade ou consumidor factual corrente; o apply E22.7 preservou a tabela e suas linhas históricas.
- `id uuid primary key default gen_random_uuid()`; `field_key text not null unique`; `taxon_id uuid null`; `definition jsonb not null`; `is_active boolean not null default true`; `created_by` e `updated_by` uuid null; timestamps não nulos com `now()`.
- `taxon_id` nulo representa Universal; valores não nulos permanecem como dados históricos sem FK para `business_taxons`, removida pela migration E22.7. `created_by` e `updated_by` continuam referenciando `auth.users(id)` com ON UPDATE CASCADE e ON DELETE SET NULL.

1.35.2 Contrato e carga inicial
- `field_key` usa snake_case fechado. `definition` aceita somente finalidade, tipo, escopo, origem esperada, obrigação, condições opcionais e validação coerente; objetos, enums, listas, ranges e operadores são validados pelo predicado SQL abaixo, sem domínio factual de runtime vigente.
- `public.e20_8_factual_field_definition_is_valid(jsonb)` permanece IMMUTABLE e com search_path vazio; a migration E22.7 revogou EXECUTE para `public`, `anon`, `authenticated`, `service_role` e `ai_readonly`. A constraint estrita ainda a usa e cinco constraints auxiliares mantêm o fingerprint canônico do predicado.
- created_by/updated_by nulos permitidos em bootstrap ou migration controlada, sem autoria humana fictícia. A carga inicial é histórica, sem operação de catálogo vigente.
- Índices: `(taxon_id, field_key)`, `created_by` parcial não nulo e `updated_by` parcial não nulo. O trigger `taxon_factual_fields_set_updated_at` executa `public.tg_set_updated_at()` antes de UPDATE.

1.35.3 Segurança, retirada e artefatos
- RLS habilitado e nenhuma policy. `public`, `anon`, `authenticated`, `service_role` e `ai_readonly` não possuem grants de SELECT, INSERT ou UPDATE na tabela ou em suas colunas.
- A tabela não participa do Trigger Hub nem possui trilha de auditoria própria. A retirada E22.7 preserva suas linhas físicas, sem consumidor runtime no REF.
- A mesma migration remove `landing_page_input_catalog_drafts`, `business_taxons.reviewed_input_catalog_version` e as unidades mutáveis de `landing_page_dynamic_market_research`, preservando revisões, ativações e custos históricos.
- Migration forward-only: `supabase/migrations/20260914132000_e20_8_factual_fields_greenfield.sql`; teste transacional: `supabase/tests/e20_8_factual_fields_greenfield.test.sql`; verificador read-only: `supabase/snippets/e20_8_factual_fields_verify.sql`.
- Retirada aplicada: `supabase/migrations/20261001030000_e22_7_retire_factual_authority.sql`; dados factuais, revisões e ativações históricos preservados.

1.36 openai_lp_cost_events
1.36.1 Função e identidade
- Residência financeira histórica append-only, limitada aos registros preservados de `landing_page_draft_generation` e `landing_page_draft_image_generation` em Production; o write-side prospectivo foi encerrado.
- Cada tentativa usa `attempt_id`, `account_id`, `landing_page_id`, workload e `event_kind = started | terminal`; `(attempt_id, workload, event_kind)` é único e torna retries idempotentes.
- A FK composta `(landing_page_id, account_id)` referencia `account_landing_pages(id, account_id)` com ON UPDATE/DELETE RESTRICT e impede atribuição cruzada entre tenants.
- Eventos started preservam configuração e versão de preço sem result, usage, custo ou diagnóstico do provider; eventos terminal preservam `success | failure` e podem ter custo nulo quando as unidades do provider não forem suficientes ou o preço não for suportado.

1.36.2 Configuração, usage e custo
- Texto exige reasoning_effort tipado e não aceita quality/size; imagem exige quality e size `1536x1024` e não aceita reasoning_effort.
- `usage_json` e `pricing_json` aceitam somente objetos quando presentes; `cost_usd numeric(30,12)` é USD não negativo e só pode existir junto dos dois objetos.
- Terminais podem preservar `http_status integer` entre 100 e 599, `provider_error_code text` e `provider_error_type text` sanitizados com até 128 caracteres; esses metadados só podem existir em resultado `failure`.
- Prompt, resposta integral, payload de negócio, PII e secrets não integram a tabela.
- O índice parcial `openai_lp_cost_events_period_idx` cobre created_at, conta, LP e workload somente nos terminais.

1.36.3 Segurança, imutabilidade e estado de apply
- RLS habilitado e zero policies; public, anon, authenticated e ai_readonly sem grants.
- service_role possui somente SELECT, sem INSERT, UPDATE, DELETE ou TRUNCATE.
- O trigger `openai_lp_cost_events_prevent_mutation` rejeita UPDATE e DELETE mesmo sob privilégio superior.
- Migrations aplicadas: `supabase/migrations/20260828131456_e21_4_4_openai_lp_cost_tracking.sql` e `supabase/migrations/20260912143448_e21_4_6_freeze_openai_lp_cost_history.sql`.
- Teste transacional vigente: `supabase/tests/e21_4_6_openai_lp_cost_history.test.sql`; verificador read-only vigente: `supabase/snippets/e21_4_6_openai_lp_cost_history_verify.sql`.

1.37 openai_lp_cost_coverage
1.37.1 Função e invariantes
- Singleton imutável da data de corte em Production; a PK booleana aceita somente true e permite no máximo uma linha.
- `activated_at` não pode estar no futuro nem depois de created_at. A ausência da linha significa que a cobertura prospectiva ainda não foi ativada.
- Estado operacional atual: existe exatamente uma linha singleton em Production, com `environment = 'production'` e `activated_at = '2026-08-29 21:55:36.827207+00'`; o corte é imutável.

1.37.2 Segurança e imutabilidade
- RLS habilitado e zero policies; ACLs idênticas às de `openai_lp_cost_events`.
- O trigger `openai_lp_cost_coverage_prevent_mutation` rejeita UPDATE e DELETE.
- A única linha registrada em Production permanece congelada; `register_openai_lp_cost_coverage_v1` foi preservada historicamente sem EXECUTE para papéis externos.

1.38 account_communication_bases
1.38.1 Função e colunas
- Migration E25.1 aplicada: `supabase/migrations/20260927145500_e25_1_account_communication_bases.sql`.
- Uma Base atual por conta, independente de taxon, LP, conversa, pesquisa, produto, campanha ou canal.
- account_id uuid primary key, FK para accounts(id) ON DELETE CASCADE; sections_json jsonb not null default objeto vazio; version integer positivo default 1; created_at e updated_at timestamptz not null default now().
- sections_json exige objeto JSON. Chaves, formatos, proveniência e limites de cada seção são validados no boundary `lib/communication-base/`; nova chave em formato já suportado não reescreve as existentes.
- Categoria 3 (inteligência): teto de 30.000 caracteres de conteúdo visível por seção. Em texto, mede o texto normalizado; em listas, a soma dos itens; em FAQ, a soma de perguntas e respostas. Não inclui caracteres da serialização JSON. Mantêm-se os formatos, até 20 itens por lista e até 15 pares no FAQ, sem truncamento automático. Categoria 1 e suas regras próprias permanecem inalteradas.

1.38.2 Acesso e concorrência
- RLS habilitado; authenticated possui apenas SELECT sob policy de membership ativo, conta ativa e entitlement comercial elegível; anon, public e ai_readonly sem grants.
- service_role possui SELECT, INSERT e UPDATE, sem DELETE. A Server Action verifica Access Context, papel de edição e entitlement antes de escrever.
- A escrita por versão esperada incrementa version e preserva chaves desconhecidas; divergência de versão falha sem sobrescrever a Base.

1.38.3 Gravação integral do Agente Base
- `commit_generated_communication_intelligence_v1(uuid,integer,jsonb,jsonb,jsonb)` → conjunto de linhas de `account_communication_bases`. Migration `20261119111600_d14f_agent_base_atomic_save.sql`; SECURITY INVOKER, EXECUTE apenas service_role.
- A transação reutiliza o advisory lock do catálogo, bloqueia alterações concorrentes do nicho e da Base, valida catálogo/nicho/versão e substitui exclusivamente as chaves vigentes de intelligence. Conflito cancela a operação; demais categorias permanecem.
- P03: a RPC `commit_generated_communication_intelligence_v2` usa a v1 para a primeira gravação e registra o comprovante na mesma transação. `communication_intelligence_commit_receipts` identifica a geração por `generation_id` e vincula conta, ambiente, versão esperada e hash ordenado das provas verificadas pelo servidor. Reenvio reconhecido devolve `replayed` sem alterar a Base. A tabela usa RLS com SELECT/INSERT exclusivos de service_role, e a v2 conserva SECURITY INVOKER e EXECUTE exclusivo de service_role. Migration `20261203124951_d14f_p03_category_three_commit_receipt.sql`.

1.39 communication_base_sections
1.39.1 Função, colunas e constraints
- Catálogo global de seções da Base de Comunicação, aplicado por `supabase/migrations/20261010202505_e25_3_communication_resources.sql`, sem reescrever conteúdo de account_communication_bases.
- id uuid primary key default gen_random_uuid(); section_key text not null unique; category, format e label text not null; sort_order integer positivo; created_at e updated_at timestamptz not null default now().
- category aceita business | materials | intelligence. Materials exige material_items; business e intelligence admitem text | items | faq. Label exige 1–120 caracteres após trim.
- A carga inicial contém 17 identidades: sete business, sete intelligence e três materials. Identidade, categoria e formato não são alteráveis pelos grants operacionais.

1.39.2 Segurança e atualização
- RLS habilitado, sem policies; public, anon, authenticated e ai_readonly sem grants.
- service_role possui SELECT e INSERT; UPDATE somente em label e sort_order, sem DELETE ou TRUNCATE.
- O trigger communication_base_section_updated executa touch_communication_base_section() antes de UPDATE e atualiza updated_at com clock_timestamp(); helper SECURITY INVOKER, search_path vazio e sem EXECUTE para public, anon, authenticated e ai_readonly.

1.39.3 Escrita administrativa serializada
- save_communication_base_section(uuid, text, text, integer, timestamptz) → uuid: SECURITY INVOKER, search_path vazio, EXECUTE somente para postgres e service_role; a autorização administrativa pertence ao boundary server-side.
- Advisory lock transacional serializa inclusão, renomeação e reordenação. Inclusão respeita o limite global de 150 seções, cria section_key derivada de UUID e formato text ou material_items conforme a categoria.
- Edição exige identidade, categoria e updated_at esperado; divergência usa raise_postgrest_safe_conflict_v1. Mudança de posição ajusta as demais posições da categoria na mesma transação; não há exclusão de seção.

1.39.4 Storage dos materiais
- Bucket communication-base-assets privado, aplicado pela mesma migration, com file_size_limit de 4194304 bytes e MIME permitido image/png, image/jpeg e image/webp.
- Nenhuma policy de cliente foi criada para o bucket. Upload e acesso aos objetos passam pelo boundary server-side autorizado por conta e material; a identidade persistida usa bucket/path, sem URL assinada persistente.

1.40 account_landing_page_records — D23, Etapa 1
1.40.1 Identidade e versões
- Uma linha de identidade usa `id = landing_page_id`, `version_number` nulo e estado inicial `draft`. A primeira entrega preenche o nome gerencial se ainda estiver vazio. Versões têm UUID próprio, número positivo e conteúdo imutável. Autor e data da última edição de conteúdo vêm da versão de maior número.
- A chave gerada `identity_id` existe somente nas linhas de identidade. A FK para `(account_id, identity_id)` na mesma tabela restringe cada versão à identidade da mesma conta. A unicidade cobre `(account_id, landing_page_id, version_number)`.
- Cada versão preserva nome sugerido, nicho textual histórico, tarefas e contexto como objetos JSON, origem, entrada HTML, caminhos relativos dos arquivos, autor e data. A guarda vigente de redefinição de nicho continua consultando `account_landing_pages` (1.13.5–1.13.6).

1.40.2 Acesso, salvamento e auditoria
- RLS habilitado e sem policies de cliente. `service_role` tem SELECT e execução exclusiva das RPCs `create_account_landing_page_identity_v1` e `append_account_landing_page_version_v1`. As RPCs usam SECURITY DEFINER, search_path vazio e revalidam conta ativa e vínculo ativo com papel de edição. O adapter server-only deriva o ator do Auth e verifica Access Context e elegibilidade comercial.
- O append bloqueia a identidade, confere a presença do conjunto de arquivos no Storage e atribui o próximo número em transação. Reenvio da mesma entrega com o mesmo UUID e autor retorna a versão já gravada; divergência falha. As gravações registram `landing_page_created` e `landing_page_version_saved` em `audit_logs`, com o ator explícito e, para versão, a origem e o indicador de execução por IA.

1.40.3 Storage
- O bucket privado `landing-page-version-files` usa `<conta>/<lp>/<versão>/<caminho relativo>`. O RLS de Storage bloqueia o acesso direto de anon e authenticated na ausência de policy que conceda acesso ao bucket. O adapter grava com upsert desabilitado e só reutiliza um objeto existente com conteúdo e tipo iguais. Leituras conferem a versão da conta e seu manifesto. Arquivos de um salvamento interrompido podem ficar no prefixo privado e são reutilizáveis em retry idêntico.
- Migration `supabase/migrations/20261129130700_d23_landing_page_persistence.sql`. Aplicação hospedada segue o fluxo pós-merge de Platform Config 2.3.

1.40.4 Alternativa C — definição das tarefas e nome gerencial
- A coluna `creation_brief` fica na identidade e contém `tasks` e `officialNiche` com descrição e revisão registradas na confirmação. As tarefas guardam as escolhas, complementos aplicáveis e orientações adicionais. A identidade da jornada anterior conserva a coluna nula.
- `create_account_landing_page_brief_v1` grava nome, briefing e autoria em conjunto, com reenvio idêntico pelo mesmo UUID. `rename_account_landing_page_v1` altera o nome na identidade e registra autoria e data em `audit_logs` no evento `landing_page_renamed`. As duas RPCs seguem os controles de 1.40.2. A renomeação preserva o briefing, as versões e os arquivos.
- Migration `supabase/migrations/20261201184647_d23_landing_page_task_definition.sql`. As mutações de criação e renomeação dependem da aplicação oficial. A gestão preserva a leitura das LPs anteriores enquanto a migration está pendente.

2. Views

2.1 v_access_context_v2
2.1.1 Objetivo
- Fonte única de decisão user ↔ conta
2.1.2 Colunas garantidas
- account_id, account_key, account_name, account_status
- user_id, member_role, member_status
- allow, reason
- account_setup_completed_at (alias de accounts.setup_completed_at; deprecated sem uso no gating/fluxo)

2.1.3 Assunções e filtros
- allow=true só para conta active/pending_setup + membro ativo
- allow é boolean estrito (COALESCE(..., false)) — nunca NULL
2.1.4 Segurança
- security_invoker = true
2.1.5 Consumidores
- SSR + adapter

2.2 v_user_accounts_list
2.2.1 Objetivo
- AccountSwitcher e /api/user/accounts
2.2.2 Colunas garantidas
- account_id, account_name, account_subdomain, account_status, member_status, member_role, created_at
2.2.3 Assunções e filtros
- user_id = auth.uid()
- allow=true (via v_access_context_v2)
2.2.4 Segurança
- security_invoker = true
2.2.5 Consumidores
- API + UI

2.3 v_account_effective_limits
2.3.1 Objetivo
- Limites efetivos por conta
2.3.2 Colunas garantidas (principais)
- account_id, account_name, account_status, subdomain, domain
- plan_id, plan_name, price_monthly, plan_features
- max_lps, max_conversions, flags _unlimited e _effective
2.3.3 Segurança
- security_invoker = true
2.3.4 Consumidores
- Dashboards/APIs de plano e limites

2.4 v_account_effective_limits_secure
2.4.1 Objetivo
- Expor limites apenas para quem pode ver
2.4.2 Assunções e filtros
- is_platform_admin() OU is_member_active(account_id, auth.uid())
2.4.3 Segurança
- security_invoker = true
2.4.4 Consumidores
- APIs e dashboards com detalhes de plano

2.5 v_account_commercial_entitlement_effective
2.5.1 Objetivo
- Leitura efetiva read-only do entitlement comercial por conta.
2.5.2 Colunas garantidas
- id, account_id, plan_key, plan_name_snapshot, origin
- persisted_status, effective_status
- starts_at, confirmed_at, expires_at, canceled_at
- is_commercially_eligible
- created_at, updated_at
2.5.3 Regras efetivas
- Retorna no máximo um entitlement por account_id.
- Prioriza entitlement comercial elegível; em seguida usa confirmed_at, created_at e id para desempate.
- is_commercially_eligible=true somente quando status persistido é `ativo`, canceled_at é NULL, starts_at é NULL ou passado, e expires_at é NULL ou futuro.
- effective_status deriva `cancelado`, `expirado` e `pendente_confirmacao` quando a vigência contradiz o status persistido `ativo`.
- Ausência de linha para uma conta corresponde a `sem_entitlement`.
2.5.4 Segurança
- security_invoker = true
- RLS da tabela account_commercial_entitlements governa a leitura.
- Grants: authenticated e service_role com SELECT.
2.5.5 Consumidores
- API pública server-side de `lib/commercial-entitlements/`; consumidores funcionais no roadmap E9.1 e E10.11.

2.6 v_audit_logs_norm
- Objetivo: leitura simplificada de audit_logs
- Colunas garantidas: id, entity, entity_id, action, diff, account_id, actor_user_id, ip_address, created_at
- Segurança: security_invoker = true
- Consumidores: Admin/Auditoria

3. Functions / RPC

3.1 Onboarding
3.1.1 _gen_provisional_slug() → text
- Segurança: invoker (TBD confirmar)
- search_path: public (obrigatório)
- Efeito: slug temporário acc-{uuid8}

3.1.2 Pending Setup E10.9
- `start_account_pending_setup_v1(uuid, uuid, text) → uuid`: início idempotente por relação conta/usuário e primeira pergunta code-owned.
- `set_account_pending_setup_preferred_name_v1(uuid, uuid, uuid, text, bigint) → bigint`: persiste nome opcional e avança para entendimento do negócio com versão otimista.
- `claim_account_pending_setup_turn_v1(uuid, uuid, uuid, bigint, uuid) → bigint`: reserva a versão antes de matching, IA ou mutação de nicho; tentativa concorrente falha antes dos efeitos externos e lease expirado pode ser retomado.
- `claim_account_pending_setup_openai_call_v1(uuid, uuid, uuid, bigint, uuid) → smallint`: sob lock da conversa e reserva exata do turno, incrementa o contador 0–3 imediatamente antes da chamada ao provedor sem alterar a versão; falha fechada quando o limite foi atingido.
- `append_account_pending_setup_turn_v1(uuid, uuid, uuid, bigint, uuid, text, text, text, text, text) → bigint`: exige a reserva exata, faz append atômico do par usuário/assistente, fecha a transição origem/destino e limpa a reserva.
- `complete_account_pending_setup_v1(uuid, uuid, uuid, bigint, text) → boolean`: exige conta ainda pending_setup, estado terminal válido e sem reserva; official requer taxon primário ativo, enquanto operational_fallback exige confirmação, ausência de seleção/vínculo oficial e descrição operacional; conclui a conversa e promove `accounts.status` para active na mesma transação, sem tocar entitlement. Idempotência em conta active vale somente para conversa já completed.
- `set_account_pending_setup_business_name_v1(uuid, uuid, uuid, text, bigint) → bigint`: persiste nome público explícito na conversa pronta para conclusão, com owner ativo, conta pending_setup e controle otimista de versão.
- `complete_account_pending_setup_v2(uuid, uuid, uuid, bigint, text) → boolean`: preserva o contrato de conclusão v1 e exige nome público persistido na transição ainda pending_setup; conversa histórica completed mantém idempotência sem backfill.
- As oito RPCs são SECURITY DEFINER, usam search_path vazio, validam owner/membership/conta, têm EXECUTE exclusivo de service_role e revogam public, anon, authenticated e ai_readonly.
- A migration aplicada 20261007153217_e10_12_account_context_attendance.sql preserva assinaturas e ACLs legadas e acrescenta guard a start_account_pending_setup_v1, set_account_pending_setup_preferred_name_v1, claim_account_pending_setup_turn_v1 e append_account_pending_setup_turn_v1: presença de pending_turn_intent ou last_attendance_turn_token rejeita execução pelo motor legado. Conversas legadas comuns permanecem utilizáveis; set_account_pending_setup_preferred_name_v1 também persiste preferred_name_declined conforme ausência do nome.

3.1.3 Atendimento conversacional e confirmação pelo catálogo
- `commit_account_pending_setup_turn_v3(uuid, uuid, uuid, bigint, uuid, text, text, text, text, text, jsonb, boolean, boolean, uuid) → bigint`: recebe conversa, conta, usuário, versão esperada, token, mensagem do assistente, resumo, entendimento do negócio, nome preferido, próximo estágio, proposta, confirmação, recusa do nome e primário observado, nessa ordem.
- SECURITY DEFINER, proprietário `postgres`, search_path vazio. Revalida owner/membership/conta, bloqueia a conversa e exige versão, token e reserva válida de até seis minutos. Token já concluído permite retorno idempotente. Divergência do primário observado, inclusive mudança de ausência para presença, impede a gravação.
- Grava atomicamente mensagem, resumo contextual com proveniência, entendimento e estado da conversa, efeito oficial quando confirmado, liberação da reserva e incremento de versão. Resumo e entendimento são argumentos distintos: resumo limitado a 6.000 caracteres; entendimento e mensagem do assistente permanecem limitados a 4.000. A migration aplicada `20261011121811_e10_12_summary_capacity.sql` altera somente o teto do resumo, preservando assinatura, autorização, atomicidade e ACLs. A confirmação utiliza a proposta e o entendimento já persistidos, preservando o texto exibido. Proposta não confirmada permanece em `niche_confirmation`, sem alterar o vínculo oficial; confirmação pode retornar a `business_understanding` ou avançar a `ready_to_complete`.
- `effect_pending_setup_taxonomy_v1(uuid, jsonb, boolean, text) → uuid`: helper privado SECURITY DEFINER, com search_path vazio, restrito a proposta confirmada `existing` ou `operational_fallback`. Rejeita propriedades fora de `kind`, `taxonId` e `taxonName`; não cria, ativa, reativa ou mantém taxons ou aliases. Categoria existente exige hierarquia ativa e não substitui primário diferente; vínculo idêntico conserva sua proveniência. Fallback exige entendimento não vazio e ausência de primário ativo, registrando confirmação operacional em `account_niche_resolutions`, sem inventar classificação.
- EXECUTE da v3 é exclusivo de `service_role`, além do proprietário `postgres`; PUBLIC, anon, authenticated, ai_readonly e readonly, quando existentes, não executam. `commit_account_pending_setup_turn_v2(uuid, uuid, uuid, bigint, uuid, text, text, text, text, jsonb, boolean, boolean, uuid)` permanece no banco com execução revogada dos consumidores, inclusive service_role. O helper de efeito também não possui EXECUTE para service_role ou papéis externos.
- Definições aplicadas pelas migrations `20261007153217_e10_12_account_context_attendance.sql` e `20261009171607_e10_12_sales_attendance.sql`; a migration corretiva `20261009204000_e10_12_restrict_attendance_commit_acl.sql` revoga da v3 o EXECUTE herdado por ai_readonly, sem alterar default privileges globais. Não há backfill, conversão ou atualização de conversas históricas.
- A reversão do aumento de capacidade restaura conjuntamente CHECK e limite do argumento resumo da v3, preservando os demais contratos. O roteiro versionado `supabase/rollbacks/20261011121811_e10_12_summary_capacity.rollback.sql` bloqueia a redução enquanto existir Resumo acima de 4.000 caracteres; não trunca nem exclui dados para viabilizá-la. Execução e compatibilidade do runtime seguem `docs/platform-config.md` — seção 2.3.

3.1.4 Início, reserva, retomada e conclusão do atendimento
- `assert_pending_setup_actor_v2(uuid, uuid) → void`: helper privado que exige conta pending_setup e membership owner ativa, com locks compartilhados na conta e no vínculo.
- `start_account_pending_setup_v2(uuid, uuid, text) → uuid`: cria atomicamente conversa, Diálogo correspondente e Resumo inicialmente vazio quando ausente. Reentrada é idempotente somente quando já existe Diálogo da mesma conta/usuário; conversa legada sem Diálogo é rejeitada, sem conversão ou cópia histórica.
- `claim_account_pending_setup_turn_v2(uuid, uuid, uuid, bigint, uuid, text, text) → bigint`: reserva o turno sob lock, versão e token; aceita initialize | message | confirm | clarify. Persiste a entrada do usuário e sua ordinal antes da chamada externa; retomada preserva a intenção e reutiliza a entrada persistida. Reserva válida do mesmo token retorna a versão corrente; reserva concorrente válida ou versão divergente impede efeitos.
- `release_account_pending_setup_turn_v2(uuid, uuid, uuid, bigint, uuid) → bigint`: exige reserva exata, limpa token e instante, incrementa a versão e preserva ordinal e intenção para retry sem duplicar mensagem.
- `discard_account_pending_setup_proposal_v2(uuid, uuid, uuid, bigint, uuid) → bigint`: exige reserva vigente ou reconhece token já concluído; registra mensagem de conflito, descarta proposta, retorna a business_understanding e limpa reserva e intenção, preservando entendimento e histórico.
- `complete_account_pending_setup_attendance_v1(uuid, uuid, uuid, bigint, text, boolean) → boolean`: delega à conclusão v2 quando o último argumento habilita a passagem, ou à v1 caso contrário; no mesmo sucesso transacional preenche ended_at do Diálogo, sem alterar valor já existente. Ausência do Diálogo provoca rollback.
- Todas são SECURITY DEFINER com search_path vazio. start, claim, release, discard e complete possuem EXECUTE somente para service_role, além do proprietário; PUBLIC, anon, authenticated e ai_readonly não executam. assert_pending_setup_actor_v2 não possui EXECUTE para service_role ou papéis externos.
- Origem: migration aplicada 20261007153217_e10_12_account_context_attendance.sql. A versão v2 desses nomes não corresponde ao commit v2 revogado; o commit vigente é o v3 descrito em 3.1.3.

3.2 Limites de Plano
3.2.1 get_account_effective_limits(account_id uuid) → SETOF record
- Segurança: invoker (TBD confirmar)
- search_path: public (obrigatório)
- Efeito/shape: TBD (shape)
- Consumidores: dashboards/APIs de limites
3.2.2 plan_limit_is_unlimited(value int) → boolean
- TBD
3.2.3 plan_limit_value(value int) → bigint
- TBD

3.3 Auth / RLS Helpers
3.3.1 Funções
- is_super_admin() → boolean
- is_service_role() → boolean
- is_platform_admin() → boolean (TBD confirmar claim/origem)
- is_admin_active() → boolean
- is_member_active(p_account_id uuid, p_user_id uuid) → boolean
- has_account_min_role(account_id uuid, min_role text) → boolean
- role_rank(role text) → int (owner=4, admin=3, editor=2, viewer=1)
- ensure_first_account_for_current_user() → table(account_id uuid, account_key text)
3.3.2 has_account_min_role(account_id uuid, min_role text) — segurança
- Segurança: SECURITY DEFINER (aprovado; usado em RLS)
- search_path: public (obrigatório)
3.3.3 SECURITY DEFINER allowlist
- has_account_min_role: helper RLS somente leitura, sem writes.
- ensure_first_account_for_current_user: cria primeira conta + owner/active idempotentemente.
- publish_content_artifact_draft: exige is_super_admin() OU is_platform_admin(); publicação transacional com limites em 3.3.4.
- ensure_commercial_activation_composition: composição técnica commercial_activation de taxon ativo/elegível, limites em 3.3.5.
- Demais RPCs SECURITY DEFINER e ACLs próprias estão nos contratos 3.1 e 1.27.5.

3.3.4 publish_content_artifact_draft(p_artifact_id uuid) → content_artifacts
- Segurança: SECURITY DEFINER (aprovado; escrita transacional controlada)
- search_path: public, pg_temp
- Grants de EXECUTE: authenticated
- Sem EXECUTE para public/anon
- Efeito: bloqueia o draft alvo, valida `status = 'draft'`, bloqueia o `published` anterior do mesmo template/taxon/audience_scope, arquiva o anterior e publica o draft na mesma transação.
- Garantia complementar: `content_artifacts_one_published_uidx` mantém no máximo um `published` por (`template_id`, `taxon_id`, `audience_scope`).
- Risco residual aceito para Fase 2: geração segura da próxima `artifact_version`; a UNIQUE `(template_id, composition_id, taxon_id, audience_scope, research_version, artifact_version)` protege colisão, mas o fluxo de geração ainda deve calcular ou tentar inserir a próxima versão de forma segura.

3.3.5 public.ensure_commercial_activation_composition(p_taxon_id uuid) → content_template_compositions
- Retorna composição ativa existente ou materializa vínculo, composição e itens técnicos mínimos para taxon ativo com pesquisa estruturada completa v1, usando commercial_activation_page existente.
- Não cria template por taxon nem depende de slug, nome ou taxon piloto.
- SECURITY DEFINER; search_path public, pg_temp; EXECUTE somente service_role, revogado de public, anon e authenticated.
- Migration: `supabase/migrations/20260624203000_e10_7_phase_5_ensure_commercial_activation_composition.sql`.

3.4 Convites de Conta
- As funções legadas permanecem como objetos de banco, mas ficam retiradas do caminho operacional da E11.
- `accept_account_invite(uuid, integer)`, `revoke_account_invite(uuid, uuid)`, `invitation_expires_at(uuid, integer)` e `invitation_is_expired(uuid, integer)`: sem EXECUTE para PUBLIC, anon, authenticated e ai_readonly.
- `activate_user_from_auth_hook(jsonb)`: sem EXECUTE para PUBLIC, anon, authenticated, ai_readonly e supabase_auth_admin; o Auth Hook amplo não está configurado no projeto.

3.5 Trigger Hub & Auditoria
- hub_router()
- fn_audit_dispatch(table text, kind text, payload jsonb)
- fn_guard_last_owner(kind text, new account_users, old account_users)
- fn_owner_transfer_rules(kind text, new accounts, old accounts)
- fn_event_bus_publish(table text, kind text, payload jsonb)
- jsonb_diff_val(old jsonb, new jsonb) → jsonb

3.5.1 audit_context_event
- Assinatura: audit_context_event(p_event text, p_entity text, p_entity_id uuid, p_diff jsonb, p_account_id uuid) → void
- Segurança: invoker; SECURITY DEFINER = false
- search_path: public, extensions
- Grants de EXECUTE: authenticated e service_role.
- Efeito: insere evento em `public.audit_logs`
- `table_name = p_entity`
- `record_id = coalesce(p_entity_id, gen_random_uuid())`
- `action = 'insert'`
- `event = lower(p_event)`
- `changes_json = coalesce(p_diff, '{}'::jsonb)`
- `account_id = p_account_id`
- `user_id` e `actor_user_id`: `auth.uid()` quando disponível
- Migration corretiva: `supabase/migrations/20260614124000_fix_audit_context_event_event_column.sql`


3.6 Matching determinístico de taxonomia
3.6.1 normalize_taxon_match_text(input text) → text
- Segurança: invoker; SECURITY DEFINER = false
- search_path: public, extensions
- Volatilidade: immutable
- Grants: EXECUTE somente para service_role
- Efeito: normaliza texto para matching determinístico com lower, remoção de acentos, compactação de espaços e trim

3.6.2 match_business_taxons_deterministic(p_query text, p_limit integer default 10) → table
- Segurança: invoker; SECURITY DEFINER = false
- search_path: public, extensions
- Volatilidade: stable
- Grants: EXECUTE somente para service_role
- Retorno: taxon_id, name, slug, level, parent_id, parent_name, matched_aliases, match_source, score
- Estratégias cobertas: alias_exact, alias_normalized, taxon_name_exact, taxon_name_normalized, taxon_slug_normalized, fts, trgm
- Consumidor: server/adapter do app, sem acesso direto do client.
- Fora do escopo: writes, IA, fallback final, account_taxonomy, account_niche_resolutions e escolha de template

3.7 Configuração operacional dos workloads OpenAI
- D14F §3.5. A migration `20261123150000_d14f_agent_base_workload.sql` cadastra o workload E21 `communication_base_agent` e sua revisão inicial em Preview e Production. Standard explícito na revisão 1 vem da configuração inicial aprovada. Revisões posteriores seguem a prova operacional de serviço. As identidades históricas permanecem em suas linhas originais.

3.7.1 RPCs versionadas
- `add_openai_model_catalog_model_v1(text, text, text, text[], uuid) → table`: adiciona modelo indisponível e conjunto inicial não vazio de parâmetros conhecidos; rejeita variantes de caixa sob lock transacional.
- `add_openai_model_catalog_reasoning_effort_v1(text, text, bigint, uuid) → bigint`: anexa effort tipado indisponível a modelo textual existente, com lock da linha e versão otimista.
- `reconcile_openai_model_catalog_luna_v1(bigint, uuid) → bigint`: cria somente `gpt-6-luna` com `xhigh` indisponível e indisponibiliza `GPT-6-luna` no mesmo commit, exigindo versão histórica esperada; a confirmação OpenAI ocorre antes, na Server Action.
- `set_openai_model_catalog_model_availability_v1(text, text, boolean, uuid, bigint) → bigint`: altera disponibilidade do modelo com versão otimista; recusa redisponibilizar as duas variantes históricas protegidas.
- `set_openai_model_catalog_parameter_availability_v1(text, text, text, text, boolean, uuid, bigint) → bigint`: altera disponibilidade do parâmetro sob locks modelo → parâmetro.
- `check_openai_model_catalog_configuration_available_v1(text, text, bigint) → table`: revalida em snapshot read-only a candidata vigente imediatamente antes da prova, sem manter lock durante o transporte.
- `save_openai_workload_configuration_candidate_v1(text, text, text, text, text, uuid, bigint) → bigint`: salva ou edita candidata elegível no catálogo e retorna o novo configuration_version.
- `discard_openai_workload_configuration_candidate_v1(text, text, uuid, bigint) → bigint`: descarta integralmente a candidata e retorna o novo token.
- `promote_openai_workload_configuration_candidate_v1(text, text, jsonb, uuid, bigint) → table`: revalida candidata e metadados da prova, anexa revisão imutável e instala seu ponteiro pendente na mesma transação.
- `activate_openai_workload_configuration_revision_v1(text, text, uuid, uuid, bigint) → bigint`: exige que o alvo seja a revisão pendente, troca a ativa, limpa a pendência e anexa evento activate atomicamente.
- `rollback_openai_workload_configuration_revision_v1(text, text, uuid, uuid, bigint) → bigint`: exige alvo anteriormente ativo, troca a ativa, limpa a pendência aplicável e anexa evento rollback sem duplicar revisão.

3.7.2 Concorrência e segurança
- Save e promoção bloqueiam primeiro a unidade `(environment, workload)` e depois modelo e parâmetro exatos; mutações do catálogo serializam sobre as mesmas linhas em ordem determinística. Ativação e rollback não consultam disponibilidade corrente.
- Cadastro comum e reconciliação Luna serializam pelo mesmo advisory lock transacional de modalidade e identidade comparada. Acréscimo posterior de effort bloqueia o modelo exato; ambos preservam revisões e ativações existentes.
- RPCs com token otimista comparam a versão esperada e falham integralmente para token stale ou transição incompatível.
- Todas usam SECURITY INVOKER e search_path fixado em pg_catalog; cada referência de tabela é schema-qualified.
- EXECUTE é exclusivo de service_role; PUBLIC, anon, authenticated e ai_readonly não executam as RPCs.
- O ator é obrigatório nas mutações e deve ser derivado pelo boundary server-side autorizado; as RPCs não concedem autoridade de platform_admin por si mesmas.

3.7.3 Helper de imutabilidade
- `prevent_openai_workload_append_only_mutation_v1() → trigger`: SECURITY INVOKER, search_path fixado, sem EXECUTE externo; rejeita UPDATE/DELETE nas revisões e ativações.

3.8 Infraestrutura física herdada do workspace de landing pages
- Objetos físicos herdados e inertes, sem consumidor de produto ou lifecycle administrativo vigente. Esta seção mantém contratos de banco, sem autorizar retomada operacional ou limpeza destrutiva.

3.8.1 Helpers internos
- `e19_5_actor_can_manage(uuid, uuid) → boolean`: SECURITY DEFINER, stable e read-only; confirma conta ativa e membership owner/admin ativa.
- `e19_5_configuration_values_have_scopes(jsonb, text[]) → boolean`: SECURITY INVOKER, immutable e valida somente o shape genérico `{ scope, value }` contra os scopes permitidos.
- EXECUTE dos helpers é exclusivo de service_role; public, anon, authenticated e ai_readonly não executam.

3.8.2 Save atômico versionado
- `save_account_landing_page_configuration_v1(uuid, uuid, jsonb, jsonb, bigint, bigint, integer, uuid, uuid) → table(shared_revision bigint, landing_page_revision bigint)` grava as duas residências em uma transação; o último argumento é a materialização mais recente observada durante a validação dos baselines de identidade.
- O RPC usa SECURITY INVOKER, search_path fixado, lock tenant-safe da LP, tokens otimistas independentes e comparação da última materialização; ausência esperada exige inexistência da linha, concorrência com append falha fechado e save sem mudança não incrementa revisão.
- `catalog_version` deve ser inteiro positivo e corresponde à versão efetiva corrente validada pelo boundary repo-only antes da chamada; o banco não deriva current ou latest. Scope drift, versão inválida, LP não operacional, ator sem autoridade ou revisão stale falham fechados.
- A residência compartilhada só é criada quando contém valor; a residência da LP nasce no primeiro save.
- EXECUTE exclusivo de service_role; public, anon, authenticated e ai_readonly não executam.

3.8.3 Aprovação explícita de revisão
- `approve_account_landing_page_materialization_v1(uuid, uuid, uuid, uuid) → uuid`: SECURITY INVOKER, search_path fixado e idempotente para o mesmo alvo.
- O RPC exige owner/admin ativo, LP e materialização da mesma conta, e atualiza apenas o ponteiro aprovado; revisão mais recente e revisão aprovada permanecem conceitos independentes.
- EXECUTE exclusivo de service_role; public, anon, authenticated e ai_readonly não executam.

3.8.4 Append com proveniência operacional
- `append_account_landing_page_materialization_v2(uuid, uuid, uuid, jsonb, jsonb, uuid, bigint, bigint) → table(materialization_id uuid, revision_number bigint)`: SECURITY INVOKER e search_path fixado; recebe as revisões compartilhada e específica usadas pelo contexto v4.
- O RPC preserva retry idempotente do mesmo attempt, bloqueia a LP, compara as duas revisões operacionais e só então delega ao append canônico v1 na mesma transação; save concorrente ou proveniência stale falham fechados sem revisão parcial.
- EXECUTE exclusivo de service_role; public, anon, authenticated e ai_readonly não executam.

3.8.5 Leitura limitada dos baselines de identidade
- Contrato versionado em `supabase/migrations/20260830201842_e19_identity_baselines.sql`. O consumo requer a aplicação pelo workflow canônico.
- `read_account_landing_page_identity_baselines_v1(p_account_id uuid, p_landing_page_id uuid) → table(id uuid, account_id uuid, landing_page_id uuid, revision_number bigint, generation_context_snapshot_json jsonb, latest_materialization_id uuid)` retorna até quatro snapshots originais, deduplicados e ordenados por revisão ascendente: primeira presença elegível de `funnel_stage`, de `transaction_intent`, de qualquer oferta `landing_page_offering_scope | primary_service_or_offer`, mais latest. Ausência total de histórico retorna zero linhas.
- Uma única instrução SQL STABLE lê baselines e latest no mesmo snapshot MVCC, selecionando IDs antes dos snapshots; não grava, bloqueia, agrega o histórico inteiro ou cria estado auxiliar. SECURITY INVOKER, `search_path=pg_catalog` e EXECUTE somente para service_role, com revogações explícitas de PUBLIC, anon, authenticated e ai_readonly quando existente; sem nova permissão de tabela ou alteração de RLS.
- A seleção exige `generationContext.modelContext.facts` array, inclusive para considerar `bindingFacts`; JSONPath strict/silent aceita apenas fact objeto com fieldKey string e propriedade value presente, inclusive null. Oferta malformada permanece elegível: parser, precedência, igualdade e decisão continuam no evaluator E19 sem reinterpretar snapshots.
- Latest acompanha cada linha e é a última revisão selecionada; o adapter valida limite, identidades, ordem, unicidade, snapshot objeto e coerência do token antes de avaliar. Save/append/approval e tokens operacionais existentes permanecem inalterados; append posterior invalida o token observado no save sob o lock já existente.
- Teste diferencial read-only: `supabase/tests/e19_identity_baselines.test.sql`. Verificação da RPC instalada, índices, predicados, ACL, tenant e latest: `supabase/snippets/e19_identity_baselines_verify.sql`.

3.9 Conflitos de domínio seguros na Data API
3.9.1 Helper transversal
- `raise_postgrest_safe_conflict_v1(text) → void`: SECURITY INVOKER, stable, owner postgres e search_path fixado em pg_catalog.
- EXECUTE direto exclusivo de service_role; public, anon, authenticated e ai_readonly sem EXECUTE.
- Em requisição PostgREST identificada por `request.method`, levanta SQLSTATE real `PGRST`, HTTP 409 e corpo JSON com `code = 40001`, mensagem preservada e details/hint nulos.
- Em chamada SQL direta, preserva SQLSTATE 40001 para manter testes transacionais e a semântica de rollback.

3.9.2 Regra e cobertura
- Conflito conhecido de versão/revisão encerra a tentativa e exige releitura; não repetir entrada stale. Domínio exposto à Data API usa o helper de 3.9.1, sem levantar SQLSTATE 40001 diretamente.
- Migration aplicada: `supabase/migrations/20260827203000_postgrest_safe_application_conflicts.sql`.
- Teste transacional: `supabase/tests/postgrest_safe_application_conflicts.test.sql`; verificador read-only: `supabase/snippets/postgrest_safe_application_conflicts_verify.sql`.

3.10 Histórico de custos OpenAI das Landing Pages
3.10.1 RPCs versionadas preservadas
- `append_openai_lp_cost_start_v1(uuid, uuid, uuid, text, text, text, text, text, text, text, text) → uuid`: anexa ou retorna idempotentemente o início tenant-safe da tentativa; conflito de identidade na mesma chave falha fechado.
- `append_openai_lp_cost_terminal_v1(uuid, text, text, jsonb, jsonb, numeric, integer, text, text) → uuid`: exige início prévio, herda identidade/configuração e anexa ou retorna idempotentemente o terminal; os três últimos argumentos são status HTTP, código e tipo sanitizados do erro real do provider; retry divergente falha fechado.
- `register_openai_lp_cost_coverage_v1(timestamptz) → timestamptz`: cria uma única data de corte Production; retry idêntico é idempotente e qualquer tentativa de alteração falha fechado.
- `read_openai_lp_cost_events_v1(timestamptz, timestamptz) → setof record`: lê de forma ordenada os inícios do período, correlaciona no máximo um terminal e projeta somente identidade de conta/LP, workload, instantes, resultado, custo textual exato e status/código/tipo sanitizados do provider para paginação server-side.

3.10.2 Segurança e execução
- As quatro RPCs usam SECURITY INVOKER e search_path fixado em pg_catalog, com referências schema-qualified.
- Somente `read_openai_lp_cost_events_v1` mantém EXECUTE para service_role; as três RPCs de escrita/corte não possuem EXECUTE para papéis externos. public, anon, authenticated e ai_readonly não executam nenhuma das quatro RPCs.
- `prevent_openai_lp_cost_mutation_v1() → trigger` não possui EXECUTE externo e rejeita UPDATE/DELETE nas duas residências.

3.11 Ledger ativo transversal de custos OpenAI
3.11.1 Estrutura vigente e extensão econômica aplicada
- `openai_cost_executions`: execução funcional por workload, ambiente, origem, universo e atribuição econômica explícita; conta é obrigatória somente para Cliente atribuído e nunca é inferida. A extensão aplicada E21.5.6 acrescenta `economic_event_kind`, `economic_event_id`, `landing_page_id` e `taxon_id`, todos nulos para linhas anteriores e sempre preenchidos como conjunto coerente quando houver correlação econômica comprovada na origem.
- `openai_cost_operations`: uma linha por chamada cobrável, com sequência e retry anterior na mesma execução, configuração efetiva, IDs técnicos sanitizados, usage normalizado, Web Search, estado de custo e terminal imutável.
- D10 §3.11 reutiliza `pricing_snapshot` para evidência sanitizada de modelo/modalidade, serviços solicitado/aplicado, cache por retenção e tarifas/fontes versionadas; evidência disponível também é preservada no custo indisponível. Sem nova coluna/RPC/migration; registros encerrados mantêm valores e ausências originais.
- `openai_cost_coverage`: corte imutável por ambiente e workload, com versão do contrato financeiro.
- A migration aplicada 20261007153217_e10_12_account_context_attendance.sql acrescenta pending_setup_conversation às allowlists de openai_cost_executions e openai_cost_coverage e registra cortes prospectivos nos ambientes preview, production e development com contract_version e21.5.6-v2, sem backfill financeiro.
- A migration E25.1 acrescentou os dois workloads da Base às allowlists de `openai_cost_executions` e `openai_cost_coverage`, sem criar cortes de cobertura. Os quatro pares Production/Preview × Etapa 1/Etapa 2 foram registrados prospectivamente por `register_openai_cost_coverage_v1` antes do primeiro uso; as execuções provider-backed das duas etapas registram usage e custo no ledger E21.
- A série `openai_lp_*` permanece independente, congelada e sem alteração pela migration E25.1.
- A correlação `landing_page` exige universo Cliente atribuído, conta presente, `economic_event_id = landing_page_id` e FK composta para `account_landing_pages(id, account_id)`; `niche_resolution` exige UUID econômico próprio sem LP ou taxon; `lp_factory_internal` exige universo LP Factory, conta nula e admite `taxon_id` comprovado por FK para `business_taxons(id)`.
- O índice parcial `openai_cost_executions_economic_event_idx` cobre evento, início e execução somente nas linhas correlacionadas. Não há backfill, reclassificação retroativa, identidade inferida nem nova residência analítica.

3.11.2 RPCs, segurança e rollout
- D10D Etapa 2: a migration `20261121162900_d10d_occurrence_admission.sql` acrescenta `occurrence_id` a `openai_cost_executions` para novos envios. É imutável, compartilhável entre workloads no mesmo escopo de universo, conta, ambiente e origem. Eventos anteriores permanecem independentes. Linhas anteriores preservam seus dados e ficam sem esse vínculo.
- `start_openai_cost_execution_v3` registra a identidade prospectiva e `admit_openai_cost_operation_v2` confirma somente a criação da operação, com escopo explícito. Replay da operação mantém a idempotência e não libera outro envio. As duas RPCs usam `SECURITY INVOKER` e são restritas a `service_role`. Os novos produtores bloqueiam envio se alguma confirmação faltar, inclusive durante o intervalo antes do apply. A finalização mantém o tratamento tolerante a falha financeira após consumo.
- D10D Etapa 3: `20261121185700_d10d_occurrence_lifecycle.sql` acrescenta ao ledger `openai_cost_occurrence_lifecycle`, com uma chave por `occurrence_id` e `closed_at` imutável após o fechamento. A linha é criada sob demanda na admissão ou no encerramento, sem backfill. Ocorrência registrada sem `closed_at` permanece aberta.
- `close_openai_cost_occurrence_v1(uuid, text, text, text, uuid) → timestamptz` exige ocorrência registrada no escopo exato de ambiente, origem, universo e conta. Usa o horário do banco e devolve o mesmo instante em replay. A RPC usa `SECURITY INVOKER`, com execução restrita a `service_role`.
- A admissão e o encerramento usam o mesmo lock transacional por ocorrência. O trigger de inserção bloqueia novas operações após o fechamento e preserva o contrato de replay da admissão v2. Operações já admitidas ainda podem receber o terminal financeiro. Fechamento da ocorrência, resultado funcional e completude financeira são independentes.
- O ingresso assinado existente do Supabase Inspect aceita `closeOccurrence` com `executionId` e `occurrenceId`. O servidor confere o vínculo financeiro, ambiente, origem e workload do Inspect antes da RPC e devolve o recibo da ocorrência. O terminal da execução permanece independente do recibo de fechamento.
- `start_openai_cost_execution_v1`, `finish_openai_cost_execution_v1`, `start_openai_cost_operation_v1`, `finish_openai_cost_operation_v1` e `register_openai_cost_coverage_v1` usam `SECURITY INVOKER`, `search_path` fixado e replay idempotente com conflito divergente fechado.
- `finish_openai_cost_operation_v2` acrescenta a finalização financeira atômica com pricing temporal, snapshot, Web Search e custo calculado ou indisponível; replay idêntico é aceito e divergência falha fechada.
- `read_openai_active_cost_rows_v1` expõe somente o DTO financeiro sanitizado ao `service_role`, ordenado e paginado por keyset `(started_at, execution_id, operation_sequence)`; não concede leitura a `public`, `anon`, `authenticated` ou `ai_readonly`.
- A extensão aplicada E21.5.6 cria `start_openai_cost_execution_v2` com identidade econômica imutável e `read_openai_active_cost_rows_v2` com os quatro campos de correlação e nomes autorizados de conta, Landing Page e taxon; ambas preservam paginação keyset, execução sem operação e decimais como texto.
- No contrato anterior ao D10D, o runtime tenta v2 e usa v1 somente quando PostgREST retorna `PGRST202` identificando exatamente a RPC v2 esperada no schema `public`; qualquer outra falha mantém o tratamento financeiro vigente sem fallback. As RPCs v1 não são removidas neste recorte.
- O consumidor administrativo `/admin/custos-openai` acessa esse DTO somente após `platform_admin`, agrega em código por universo, conta, workload, execução e operação e aplica filtros na projeção ativa sem alterar o total oficial ou a reconciliação global.
- A consulta D10D usa `occurrence_id` exato, informado diretamente ou obtido pelo vínculo de uma execução. Após autorizar `platform_admin`, lê `closed_at` antes de paginar as execuções e operações de toda a ocorrência com `service_role`. O total de uma ocorrência encerrada inclui somente snapshots de todas as admissões comprovadas e calculáveis. Pendências, custos indisponíveis e ausência de valor comprovado ficam explícitos. Esse detalhe não participa dos agregados do período nem da reconciliação.
- A migration proposta `20261122124310_d10d_occurrence_cost_dimensions.sql` acrescenta `product_type`, `product_instance_id` e `action_kind` ao lifecycle, com inserção por `start_openai_cost_execution_v4` e atualização restrita a `closed_at`. V4 serializa a abertura pelo mesmo lock de v3 e confirma apenas dimensões persistidas e coincidentes antes de delegar o escopo e o replay a v3. Ocorrências anteriores sem dimensões mantêm essa condição e são rejeitadas por v4.
- `read_openai_active_cost_rows_v3` usa intervalo UTC semiaberto e keyset `(operation.started_at, execution_id, sequence)` com precisão de microssegundos. Execuções sem operação permanecem consultáveis pela data da execução. `read_openai_product_cost_v1` soma o custo histórico da Base por UUID da conta, com contagens de pendências e indisponibilidade e estado de abertura.
- D23/D10D: a migration `20261129181100_d10d_landing_page_occurrence.sql` estende o CHECK do lifecycle para `landing_page` + `landing_page_create`, conservando `communication_base` e as ações sem produto. A RPC `start_openai_cost_execution_v5` (`SECURITY INVOKER`, `service_role`) valida a identidade permanente na tabela `account_landing_page_records`, seu vínculo à conta e a ausência dos quatro campos econômicos da LP legada, antes de abrir a mesma ocorrência sob o lock transacional vigente e delegar a v3. A v4 da Base permanece disponível; as consultas v3 recebem as dimensões pelo lifecycle. O custeio de `tool_usage.image_gen` permanece dentro do snapshot financeiro do terminal v2, sem nova tabela nem duplicação da operação; estados incompletos não viram zero.
- Os três novos contratos da Etapa 5 usam `SECURITY INVOKER` e são restritos a `service_role`. A ausência de v4 bloqueia novos envios com dimensões declaradas. A ausência exata do leitor v3 mantém a leitura anterior e a consulta por produto fica indisponível. No rollout canônico, validar a migration e as permissões no ambiente alvo antes de promover o runtime. A cobertura de produto começa prospectivamente.
- As tabelas do ledger ativo usam RLS sem policies diretas. `anon`, `authenticated` e `ai_readonly` não possuem acesso; `service_role` recebe somente leitura, inserção e atualização terminal necessárias, sem DELETE ou TRUNCATE.
- Triggers preservam identidade e impedem DELETE, segunda finalização e mutação posterior dos cortes de cobertura.
- Migrations aplicadas no ambiente hospedado: `supabase/migrations/20260911150000_e21_5_3_openai_active_cost_tracking.sql`, `supabase/migrations/20260911190000_e21_5_4_openai_cost_calculation_read_model.sql`, `supabase/migrations/20260912190000_e21_5_lossless_active_cost_read_model.sql` e `supabase/migrations/20260912215000_e21_5_6_openai_cost_event_correlation.sql`.
- Teste transacional: `supabase/tests/e21_5_3_openai_active_cost_tracking.test.sql`.
- Verificador read-only: `supabase/snippets/e21_5_3_openai_active_cost_tracking_verify.sql`.
- Teste transacional do delta: `supabase/tests/e21_5_4_openai_cost_calculation_read_model.test.sql`.
- Verificador read-only do delta: `supabase/snippets/e21_5_4_openai_cost_calculation_read_model_verify.sql`.
- Teste transacional E21.5.6: `supabase/tests/e21_5_6_openai_cost_event_hierarchy.test.sql`; verificador read-only: `supabase/snippets/e21_5_6_openai_economic_events_verify.sql`.

4. Triggers

4.1 Trigger Hub (governança)
4.1.1 tg_accounts_hub
- Tabela: accounts
- Evento: TBD (confirmar no Supabase)
- Função: hub_router()
4.1.2 tg_account_users_hub
- Tabela: account_users
- Evento: TBD (confirmar no Supabase)
- Função: hub_router()
4.1.3 tg_partner_accounts_hub
- Tabela: partner_accounts
- Evento: TBD (confirmar no Supabase)
- Função: hub_router()

4.2 Fora do Hub
- plans: sem trigger
- partners: sem trigger hub
- account_commercial_entitlements_set_updated_at: trigger de atualização de updated_at em account_commercial_entitlements
- account_niche_resolutions_set_updated_at: trigger de atualização de updated_at em account_niche_resolutions
- account_pending_setup_conversations_set_updated_at: trigger de atualização de updated_at em account_pending_setup_conversations
- openai_workload_configuration_revisions_append_only: rejeita UPDATE e DELETE de revisões validadas.
- openai_workload_configuration_activations_append_only: rejeita UPDATE e DELETE de eventos de ativação/rollback.
- openai_lp_cost_events_prevent_mutation: rejeita UPDATE e DELETE dos eventos financeiros históricos congelados.
- openai_lp_cost_coverage_prevent_mutation: rejeita UPDATE e DELETE da data de corte histórica.
- openai_cost_executions_guard: preserva a identidade técnica, econômica e de baseline da execução, rejeita DELETE, segunda finalização e mutação após o terminal.

5. Tipos canônicos
- Tipos runtime: `lib/types/status.ts`; domínios de banco em accounts (1.1) e account_users (1.2). accounts_status_chk não admite trial; views/runtime não o incluem.

6. Extensões
6.1 pg_trgm
- Schema: extensions
- Uso atual: suporte a índices e scoring trigram no matching determinístico de taxonomia
- Migration de origem: supabase/migrations/0009__e10_5_6_deterministic_taxon_matching.sql
- Rollback: não remove automaticamente a extensão, pois pode ser reutilizada por outros recursos

6.2 GraphQL desabilitado
- `pg_graphql` e `graphql.resolve` ausentes após aplicação de `supabase/migrations/20261005170954_e23_5_retire_unused_graphql.sql`.
- Schemas `graphql` e `graphql_public`, seus owners/grants e os helpers gerenciados `extensions.grant_pg_graphql_access` e `extensions.set_graphql_placeholder` preservados.
- `graphql_public.graphql` permanece como stub gerenciado: `anon`, `authenticated` e `service_role` recebem somente `pg_graphql extension is not enabled.`, sem dados GraphQL.
- Metadados, funções, policies e ACLs de `public`, `auth`, `storage` e `extensions` preservados; REST/Data API e Auth permanecem funcionais.

99. Histórico
- Git e PRs do repositório.

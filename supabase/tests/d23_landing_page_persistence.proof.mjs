// Pass the absolute directory of an externally installed @electric-sql/pglite 0.3.x.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

assert.ok(process.argv[2], "Pass the PGlite package directory");
const { PGlite } = await import(pathToFileURL(resolve(process.argv[2], "dist/index.js")).href);
const db = new PGlite();
const readMigration = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [account, otherAccount, owner, editor, viewer, outsider, identity, v1, v2, missing, otherIdentity] =
  Array.from({ length: 11 }, (_, index) => id(index + 1));

const rows = async (sql, params) => (await db.query(sql, params)).rows;
const scalar = async (sql, params) => Object.values((await rows(sql, params))[0])[0];
const create = (tenant, lp, actor) => scalar("select public.create_account_landing_page_identity_v1($1,$2,$3)", [tenant, lp, actor]);
const save = (version, options = {}) => scalar(
  "select public.append_account_landing_page_version_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
  [options.account ?? account, options.identity ?? identity, version, options.actor ?? owner,
    options.name ?? "LP documentada", "Paisagismo", { objective: "Gerar contatos" },
    { note: "Fonte preservada" }, options.origin ?? "ai_generation", "index.html",
    options.files ?? ["assets/hero.webp", "index.html"]],
);
const confirmNiche = (description, revision) => scalar(
  "select public.confirm_account_official_niche_v1($1,$2,$3,$4,null,null,true)",
  [account, owner, description, revision],
);
const stage = async (tenant, lp, version, file) => {
  await db.query("insert into storage.objects (bucket_id,name) values ('landing-page-version-files',$1)",
    [`${tenant}/${lp}/${version}/${file}`]);
};

try {
  assert.match(await scalar("show server_version"), /^17\./);
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create role readonly;
    create role ai_readonly;
    create role proof_migration bypassrls;
    create role proof_storage_owner;
    alter default privileges for role proof_migration in schema public grant select on tables to readonly, ai_readonly;
    alter default privileges for role proof_migration in schema public grant execute on functions to anon, authenticated, readonly, ai_readonly;
    create schema auth;
    create table auth.users (id uuid primary key);
    create table public.accounts (id uuid primary key, status text not null);
    create table public.account_users (
      account_id uuid references public.accounts, user_id uuid references auth.users,
      status text not null, role text not null, primary key (account_id, user_id)
    );
    create table public.account_landing_pages (account_id uuid references public.accounts);
    create table public.business_taxons (id uuid primary key, name text, is_active boolean);
    create table public.account_taxonomy (
      account_id uuid, taxon_id uuid, is_primary boolean, status text, updated_at timestamptz
    );
    create table public.audit_logs (
      table_name varchar not null, record_id uuid not null, action varchar not null,
      event text, user_id uuid references auth.users, actor_user_id uuid,
      account_id uuid, changes_json jsonb, created_at timestamptz not null default now()
    );
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean not null);
    create table storage.objects (
      bucket_id text references storage.buckets, name text, primary key (bucket_id,name)
    );
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated, anon;
    grant all on storage.objects to authenticated, anon;
    create policy proof_other_bucket on storage.objects for all to authenticated, anon
      using (bucket_id = 'legacy-proof') with check (bucket_id = 'legacy-proof');
    insert into storage.buckets values ('legacy-proof','legacy-proof',false);
    insert into storage.objects values ('legacy-proof','legacy-file');
    grant all on public.accounts, public.account_users, public.account_taxonomy,
      public.account_landing_pages, public.business_taxons to service_role;
    alter table storage.objects owner to proof_storage_owner;
    alter table storage.buckets owner to proof_storage_owner;
    grant usage on schema storage to proof_storage_owner;
    grant usage, create on schema public to proof_migration;
    grant usage on schema auth, storage to proof_migration;
    grant references on auth.users, public.accounts to proof_migration;
    grant select, update on public.accounts, public.account_users to proof_migration;
    grant select on storage.objects to proof_migration;
    grant insert on storage.buckets, public.audit_logs to proof_migration;
  `);
  const officialNiche = readMigration("20261112162500_d15e_official_text_niche.sql");
  const nicheFunctionEnd = officialNiche.indexOf("create function public.commit_account_pending_setup_turn_v4");
  assert.ok(nicheFunctionEnd > 0);
  await db.exec(officialNiche.slice(0, nicheFunctionEnd) + "\ncommit;");
  await db.exec("set role proof_migration");
  await db.exec(readMigration("20261129130700_d23_landing_page_persistence.sql"));
  await db.exec("reset role");

  await db.query("insert into auth.users values ($1),($2),($3),($4)", [owner, editor, viewer, outsider]);
  await db.query("insert into public.accounts values ($1,'active'),($2,'active')", [account, otherAccount]);
  await db.query(`insert into public.account_users values
    ($1,$2,'active','owner'),($1,$3,'active','editor'),($1,$4,'active','viewer'),($5,$6,'active','owner')`,
  [account, owner, editor, viewer, otherAccount, outsider]);

  assert.equal(await scalar("select public from storage.buckets where id = 'landing-page-version-files'"), false);
  assert.equal(await scalar("select relrowsecurity from pg_class where oid = 'public.account_landing_page_records'::regclass"), true);
  for (const role of ["anon", "authenticated", "readonly", "ai_readonly"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(create(account, identity, owner), /permission denied/);
    await assert.rejects(save(v1), /permission denied/);
    await assert.rejects(rows("select * from public.account_landing_page_records"), /permission denied/);
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  assert.equal(await confirmNiche("Paisagismo", 0), 1);
  await assert.rejects(create(account, identity, outsider), /landing_page_access_denied/);
  await assert.rejects(create(account, identity, viewer), /landing_page_access_denied/);
  assert.equal(await create(account, identity, owner), identity);
  assert.equal(await create(account, identity, owner), identity);
  assert.equal(await create(otherAccount, otherIdentity, outsider), otherIdentity);
  assert.deepEqual(await rows(`select id, version_number, name, status, created_by
    from public.account_landing_page_records where account_id=$1`, [account]),
  [{ id: identity, version_number: null, name: null, status: "draft", created_by: owner }]);
  await assert.rejects(save(v1, { account: otherAccount, actor: outsider }), /landing_page_not_found/);
  await assert.rejects(save(v1, { actor: outsider }), /landing_page_access_denied/);
  await assert.rejects(save(v1, { actor: viewer }), /landing_page_access_denied/);
  await assert.rejects(save(v1, { files: ["../secret", "index.html"] }), /landing_page_invalid_manifest/);
  await assert.rejects(save(v1, { files: ["index.html", "index.html"] }), /landing_page_invalid_manifest/);
  await assert.rejects(save(missing), /landing_page_files_missing/);
  await assert.rejects(db.query("update public.account_landing_page_records set name = 'mutated'"), /permission denied/);
  await assert.rejects(db.query("delete from public.account_landing_page_records"), /permission denied/);
  await db.exec("reset role");

  await stage(otherAccount, otherIdentity, v1, "index.html");
  await stage(account, identity, v1, "index.html");
  await assert.rejects(save(v1), /landing_page_files_missing/);
  await stage(account, identity, v1, "assets/hero.webp");
  await assert.rejects(stage(account, identity, v1, "index.html"), /duplicate key/);
  await stage(account, identity, v2, "index.html");
  await stage(account, identity, v2, "assets/hero.webp");

  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    assert.deepEqual(await rows("select name from storage.objects"), [{ name: "legacy-file" }]);
    await assert.rejects(db.query("insert into storage.objects values ('landing-page-version-files','direct')"), /row-level security/);
    assert.equal((await db.query("delete from storage.objects where bucket_id = 'landing-page-version-files'")).affectedRows, 0);
    await db.exec("reset role");
  }

  await db.exec("set role service_role");
  assert.equal(await save(v1), 1);
  assert.equal(await save(v1), 1);
  await assert.rejects(save(v1, { name: "Outro nome" }), /landing_page_version_conflict/);
  await assert.rejects(save(v1, { actor: editor }), /landing_page_version_conflict/);
  assert.equal(await save(v2, { actor: editor, name: "Segundo nome", origin: "manual_edit" }), 2);
  assert.equal(await confirmNiche("Arquitetura de jardins", 1), 2);
  await db.exec("reset role");

  const versions = await rows(`select id, version_number, niche_description, created_by, created_at, files,
      tasks, context_snapshot, suggested_name
    from public.account_landing_page_records where account_id=$1 and version_number is not null
    order by version_number`, [account]);
  assert.deepEqual(versions.map((version) => [version.id, version.version_number, version.created_by,
    version.suggested_name, version.niche_description]), [
    [v1, 1, owner, "LP documentada", "Paisagismo"], [v2, 2, editor, "Segundo nome", "Paisagismo"],
  ]);
  assert.ok(versions[0].created_at <= versions[1].created_at);
  assert.equal(versions[0].tasks.objective, "Gerar contatos");
  assert.equal(versions[0].context_snapshot.note, "Fonte preservada");
  assert.deepEqual(versions[0].files, ["assets/hero.webp", "index.html"]);
  assert.equal(await scalar("select name from public.account_landing_page_records where id = $1", [identity]), "LP documentada");
  assert.equal(await scalar("select count(*) from storage.objects where name like $1", [`${account}/${identity}/%`]), 4);
  assert.deepEqual(await rows(`select record_id, actor_user_id, user_id, event, changes_json->>'executed_by_ai' as ai
    from public.audit_logs where account_id = $1 order by record_id`, [account]), [
    { record_id: identity, actor_user_id: owner, user_id: owner, event: "landing_page_created", ai: null },
    { record_id: v1, actor_user_id: owner, user_id: owner, event: "landing_page_version_saved", ai: "true" },
    { record_id: v2, actor_user_id: editor, user_id: editor, event: "landing_page_version_saved", ai: "false" },
  ]);
  await db.query("insert into public.account_landing_pages values ($1)", [account]);
  await db.exec("set role service_role");
  await assert.rejects(confirmNiche("Manutenção de jardins", 2), /niche_product_exists/);
  console.log("D23: PostgreSQL 17 verified identity, versions, ACL/RLS, private manifest, audit and niche guard.");

  await db.exec("reset role");
  const attendance = readMigration("20261007153217_e10_12_account_context_attendance.sql");
  const pending = readMigration("20260920223653_e10_9_pending_setup_conversation.sql");
  const sharedMemory = readMigration("20261113111515_d15e_transversal_memory.sql");
  const ddlBetween = (source, first, next) => {
    const start = source.indexOf(first);
    const end = source.indexOf(next, start);
    assert.ok(start >= 0 && end > start);
    return source.slice(start, end);
  };
  await db.exec("create table public.account_pending_setup_conversations(id uuid primary key);");
  await db.exec(ddlBetween(attendance, "create table public.account_dialogues", "create table public.account_context_summaries"));
  await db.exec(ddlBetween(pending, "create table public.account_pending_setup_messages", "create index account_pending_setup_messages_conversation_created_idx"));
  await db.exec(ddlBetween(sharedMemory, "alter table public.account_dialogues", "-- All new operations"));
  await db.exec(`
    alter table public.account_dialogues enable row level security;
    alter table public.account_pending_setup_messages enable row level security;
    grant select, insert, update on public.account_dialogues to service_role;
    grant select, insert on public.account_pending_setup_messages to service_role;
  `);
  const [pendingId, nicheId, creativeId, rejectedId, user1, reply1, user2, reply2, later, abandoned, generation, duplicate] =
    Array.from({ length: 12 }, (_, index) => id(index + 40));
  await db.query("insert into public.account_pending_setup_conversations values ($1)", [pendingId]);
  await db.query("insert into public.account_dialogues(id,account_id,user_id,origin) values ($1,$3,$4,'pending_setup'),($2,$3,$4,'account_niche')",
    [pendingId,nicheId,account,owner]);
  await db.query(`insert into public.account_pending_setup_messages(conversation_id,dialogue_id,ordinal,role,content)
    values ($1,null,1,'user','Mensagem Pending Setup'),(null,$2,1,'assistant','Mensagem Nicho')`, [pendingId,nicheId]);
  const legacyMessages = () => rows(`select conversation_id,dialogue_id,ordinal,role,content
    from public.account_pending_setup_messages where conversation_id is not null or dialogue_id is not null order by role`);
  const before = await legacyMessages();
  await db.exec(readMigration("20261129210000_d23_creative_dialogue.sql"));
  assert.deepEqual(await legacyMessages(), before);
  const openCreative = (tenant, lp, actor, niche = "Paisagismo") => scalar(
    "select public.open_landing_page_creative_dialogue_v1($1,$2,$3,$4)", [tenant, lp, actor, niche]);
  const claim = (tenant, lp, actor, message, environment = "preview") => scalar(
    "select public.claim_landing_page_creative_turn_v1($1,$2,$3,$4,'Semana de lançamento',$5)",
    [tenant, lp, actor, message, environment]);
  const complete = (message, reply, text) => scalar(
    "select public.complete_landing_page_creative_turn_v1($1,$2,$3,$4,$5,$6,true)",
    [account, creativeId, editor, message, reply, text]);
  const approve = (message, actor = editor, tenant = account, attempt = generation, environment = "preview") => scalar(
    "select public.approve_landing_page_creative_tasks_v1($1,$2,$3,$4,$5,$6)",
    [tenant, creativeId, actor, message, attempt, environment]);
  const failTurn = (message, onlyExpired, actor = editor) => scalar(
    "select public.fail_landing_page_creative_turn_v1($1,$2,$3,$4,$5)", [account, creativeId, actor, message, onlyExpired]);

  for (const role of ["anon", "authenticated", "ai_readonly", "readonly"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(openCreative(account, rejectedId, owner), /permission denied/);
    await assert.rejects(claim(account, creativeId, editor, user1), /permission denied/);
    await assert.rejects(approve(reply1), /permission denied/);
    await assert.rejects(failTurn(user1, true), /permission denied/);
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  await assert.rejects(openCreative(account, rejectedId, viewer), /landing_page_access_denied/);
  await assert.rejects(openCreative(otherAccount, rejectedId, editor), /landing_page_access_denied/);
  await assert.rejects(openCreative(account, nicheId, owner), /duplicate key/);
  assert.equal(await scalar("select count(*) from public.account_landing_page_records where id=$1", [nicheId]), 0);
  assert.equal(await openCreative(account, creativeId, editor), creativeId);
  assert.equal(await openCreative(account, creativeId, editor, "Mudança concorrente"), creativeId);
  assert.equal(await scalar("select creative_niche_description from public.account_dialogues where id=$1", [creativeId]), "Paisagismo");
  assert.equal(await scalar("select count(*) from public.account_landing_page_records where landing_page_id=$1", [creativeId]), 1);
  assert.equal(await scalar("select version_number from public.account_landing_page_records where id=$1", [creativeId]), null);

  await assert.rejects(db.query(`insert into public.account_dialogues(id,account_id,user_id,origin,landing_page_identity_id,creative_niche_description)
    values ($1,$2,$3,'landing_page_creative',$1,'Outra conta')`, [otherIdentity,account,editor]), /account_dialogues_landing_page_identity_fk/);
  await assert.rejects(db.query(`insert into public.account_pending_setup_messages(conversation_id,ordinal,role,content)
    values ($1,2,'assistant',$2)`, [pendingId,"x".repeat(4001)]), /account_pending_setup_messages_content_chk/);
  await assert.rejects(db.query(`insert into public.account_pending_setup_messages(creative_dialogue_id,ordinal,role,content)
    values ($1,2,'assistant','incompatível')`, [nicheId]), /foreign key/);
  assert.equal(await claim(account, creativeId, viewer, user1), false);
  assert.equal(await claim(otherAccount, creativeId, outsider, user1), false);
  assert.equal(await claim(account, creativeId, editor, user1), true);
  assert.equal(await claim(account, creativeId, editor, user1), false);
  assert.equal(await failTurn(user1, true), false);
  assert.equal(await failTurn(user1, false, viewer), false);
  assert.equal(await approve(user1), false);
  assert.equal(await complete(user2, reply2, "Resposta sem turno"), false);
  assert.equal(await complete(user1, reply1, "Primeira síntese"), true);
  assert.equal(await claim(account, creativeId, editor, user1), false);
  assert.equal(await claim(account, creativeId, editor, abandoned, "production"), false);
  assert.equal(await claim(account, creativeId, editor, abandoned), true);
  await db.query("update public.account_dialogues set pending_turn_started_at=now()-interval '5 minutes 1 second' where id=$1", [creativeId]);
  assert.equal(await failTurn(abandoned, true), true);
  assert.equal(await failTurn(abandoned, true), false);
  assert.equal(await claim(account, creativeId, editor, abandoned), false);
  assert.equal(await complete(abandoned, reply2, "Resposta tardia"), false);
  assert.equal(await scalar("select creative_failed_turn_ids from public.account_dialogues where id=$1",[creativeId]).then(String), abandoned);
  assert.equal(await claim(account, creativeId, editor, user2), true);
  assert.equal(await approve(reply1), false);
  const longSynthesis = "Síntese integral. ".repeat(300);
  assert.equal(await complete(user2, reply2, longSynthesis), true);
  assert.equal(await approve(reply1), false);
  await assert.rejects(approve(reply2, viewer), /landing_page_access_denied/);
  assert.equal(await approve(reply2, outsider, otherAccount), false);
  assert.equal(await approve(reply2, editor, account, generation, "production"), false);
  assert.deepEqual(await Promise.all([approve(reply2), approve(reply2, editor, account, duplicate)]), [true, false]);
  assert.equal(await claim(account, creativeId, editor, later), false);
  assert.equal(await scalar("select count(*) from public.account_landing_page_records where landing_page_id=$1", [creativeId]), 1);
  assert.deepEqual(await rows(`select creative_approved_message_id,creative_approved_by,creative_generation_id,creative_generation_state
    from public.account_dialogues where landing_page_identity_id=$1`, [creativeId]), [{
    creative_approved_message_id: reply2, creative_approved_by: editor, creative_generation_id: generation, creative_generation_state: "generating",
  }]);
  await assert.rejects(db.query("update public.account_dialogues set creative_generation_state='saving' where id=$1", [creativeId]),
    /account_dialogues_creative_shape/);
  await db.query("update public.account_dialogues set creative_generation_state='uncertain',creative_generation_started_at=null where id=$1", [creativeId]);
  assert.equal(await approve(reply2, editor, account, duplicate), false);
  await assert.rejects(db.query("update public.account_dialogues set creative_occurrence_closed=true where id=$1", [creativeId]),
    /account_dialogues_creative_shape/);
  assert.equal(await scalar("select content from public.account_pending_setup_messages where id=$1", [reply2]), longSynthesis);
  assert.deepEqual(await legacyMessages(), before);
  // Direct authorization preserves the old rows and rejects duplicate/cross-environment dispatch.
  await db.exec("reset role");
  const historyBeforeDirect = await rows("select * from public.account_pending_setup_messages order by id");
  const oldDialogueBeforeDirect = await rows("select * from public.account_dialogues order by id");
  await db.exec(readMigration("20261130132644_d23_creative_direct_generation.sql"));
  assert.deepEqual(await rows("select * from public.account_dialogues order by id"), oldDialogueBeforeDirect);
  assert.deepEqual(await rows("select * from public.account_pending_setup_messages order by id"), historyBeforeDirect);
  const [directId, directAttempt, secondAttempt, directMessage, directReply] = Array.from({ length: 5 }, (_, index) => id(index + 52));
  const claimDirect = (tenant, lp, actor, attempt = directAttempt, environment = "preview") => scalar(
    "select public.claim_landing_page_creative_generation_v1($1,$2,$3,$4,$5)", [tenant, lp, actor, attempt, environment]);
  for (const role of ["anon", "authenticated", "ai_readonly", "readonly"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(claimDirect(account, directId, editor), /permission denied/);
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  assert.equal(await openCreative(account, directId, editor), directId);
  await assert.rejects(claimDirect(account, directId, viewer), /landing_page_access_denied/);
  assert.equal(await claimDirect(otherAccount, directId, outsider), false);
  assert.equal(await claimDirect(account, directId, editor, directId), false);
  assert.equal(await claimDirect(account, directId, editor, directAttempt, "unknown"), false);
  assert.deepEqual(await Promise.all([claimDirect(account, directId, editor), claimDirect(account, directId, editor, secondAttempt)]), [true, false]);
  assert.deepEqual(await rows(`select creative_approved_message_id,creative_approved_by,creative_generation_id,creative_generation_state,creative_environment
    from public.account_dialogues where landing_page_identity_id=$1`, [directId]), [{
    creative_approved_message_id: null, creative_approved_by: editor, creative_generation_id: directAttempt,
    creative_generation_state: "generating", creative_environment: "preview",
  }]);
  assert.equal(await scalar("select count(*) from public.account_pending_setup_messages where creative_dialogue_id=$1", [directId]), 0);
  assert.equal(await claim(account, directId, editor, directMessage), false);
  assert.equal(await scalar("select public.complete_landing_page_creative_turn_v1($1,$2,$3,$4,$5,$6,true)", [account,directId,editor,directMessage,directReply,"Resposta tardia"]), false);
  assert.equal(await claimDirect(account, directId, editor, secondAttempt, "production"), false);
  await db.query("update public.account_dialogues set creative_generation_state=\x27uncertain\x27,creative_generation_started_at=null where id=$1", [directId]);
  assert.equal(await claimDirect(account, directId, editor, secondAttempt), false);
  assert.deepEqual(await legacyMessages(), before);
  console.log("D23 Etapa 4: PostgreSQL 17 verified scoped dispatch, expiry, historical approvals and direct niche-only generation without dialogue or duplicate dispatch.");

  await db.exec("reset role");
  await db.exec(readMigration("20261130144500_d23_creative_background.sql"));
  const [backgroundId, backgroundAttempt, backgroundOtherId, backgroundOtherAttempt] =
    Array.from({ length: 4 }, (_, index) => id(index + 60));
  const config = { model: "gpt-6.2-sol", serviceTier: "default", promptVersion: "d23a-creation-v2" };
  const claimBackground = (tenant, lp, actor, attempt, configuration = config) => scalar(
    "select public.claim_landing_page_creative_background_v1($1,$2,$3,null,$4,'preview',$5)",
    [tenant, lp, actor, attempt, configuration],
  );
  assert.equal(await scalar("select creative_generation_state from public.account_dialogues where id=$1", [directId]), "uncertain");
  assert.equal(await scalar("select count(*) from public.account_dialogues where creative_background_configuration is not null"), 0);
  for (const role of ["anon", "authenticated", "ai_readonly", "readonly"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(claimBackground(account, backgroundId, editor, backgroundAttempt), /permission denied/);
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  await openCreative(account, backgroundId, editor);
  await openCreative(otherAccount, backgroundOtherId, outsider);
  await assert.rejects(claimBackground(account, backgroundId, editor, backgroundAttempt, null), /background_configuration_invalid/);
  await assert.rejects(claimBackground(account, backgroundId, viewer, backgroundAttempt), /landing_page_access_denied/);
  assert.equal(await claimBackground(otherAccount, backgroundId, outsider, backgroundAttempt), false);
  assert.equal(await claimBackground(account, backgroundId, editor, backgroundAttempt), true);
  assert.equal(await claimBackground(account, backgroundId, editor, backgroundOtherAttempt), false);
  await assert.rejects(claimBackground(otherAccount, backgroundOtherId, outsider, backgroundAttempt), /duplicate key/);
  assert.equal(await claimBackground(otherAccount, backgroundOtherId, outsider, backgroundOtherAttempt), true);
  await assert.rejects(db.query("update public.account_dialogues set creative_response_id='resp_invalid_scope' where id=$1", [nicheId]),
    /account_dialogues_creative_background_check/);
  await db.query("update public.account_dialogues set creative_response_id='resp_once' where id=$1", [backgroundId]);
  await assert.rejects(db.query("update public.account_dialogues set creative_response_id='resp_once' where id=$1", [backgroundOtherId]),
    /duplicate key/);
  assert.deepEqual(await legacyMessages(), before);
  console.log("D23 background: PostgreSQL 17 verified atomic claim, tenant and role isolation, legacy history, and unique response binding.");

  await db.exec("reset role");
  await db.exec("set role proof_migration");
  await db.exec(readMigration("20261201184647_d23_landing_page_task_definition.sql"));
  await db.exec("reset role");

  const [briefId, briefVersion, legacyAfterMigration, legacyVersion] = [100, 101, 102, 103].map(id);
  const brief = {
    tasks: {
      funnelStage: "top",
      promotion: { choice: "existing_offers", detail: "Manutenção e irrigação" },
      audience: { choice: "segment", detail: "Síndicos" },
      visitorAction: { choice: "other", detail: "Pedir catálogo" },
      additionalInstructions: "Evitar preços.",
    },
    officialNiche: { description: "Arquitetura de jardins", revision: "text:2" },
  };
  const createBrief = (actor = editor, payload = brief) => scalar(
    "select public.create_account_landing_page_brief_v1($1,$2,$3,$4,$5)", [account, briefId, actor, "  Catálogo  ", payload],
  );
  const rename = (tenant, lp, actor, name) => scalar(
    "select public.rename_account_landing_page_v1($1,$2,$3,$4)", [tenant, lp, actor, name],
  );
  const inspectVersions = () => rows(`select * from public.account_landing_page_records
    where account_id = $1 and version_number is not null order by id`, [account]);
  const savedVersions = await inspectVersions();
  for (const role of ["anon", "authenticated", "readonly", "ai_readonly"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(createBrief(), /permission denied/);
    await assert.rejects(rename(account, identity, editor, "Outro nome"), /permission denied/);
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  await assert.rejects(createBrief(viewer), /landing_page_access_denied/);
  await assert.rejects(createBrief(outsider), /landing_page_access_denied/);
  await assert.rejects(createBrief(editor, { tasks: [] }), /account_landing_page_records_creation_brief/);
  assert.equal(await createBrief(), briefId);
  assert.equal(await createBrief(), briefId);
  await assert.rejects(createBrief(editor, { ...brief, tasks: {} }), /landing_page_identity_conflict/);
  assert.deepEqual(await rows(`select name, created_by, creation_brief, version_number
    from public.account_landing_page_records where landing_page_id = $1`, [briefId]),
  [{ name: "Catálogo", created_by: editor, creation_brief: brief, version_number: null }]);
  assert.equal(await scalar("select count(*) from public.account_dialogues where id = $1", [briefId]), 0);
  await assert.rejects(rename(account, briefId, viewer, "Outro nome"), /landing_page_access_denied/);
  await assert.rejects(rename(otherAccount, briefId, outsider, "Outro nome"), /landing_page_not_found/);
  await assert.rejects(rename(account, v1, owner, "Outro nome"), /landing_page_not_found/);
  await assert.rejects(rename(account, briefId, editor, "  "), /landing_page_invalid_name/);
  assert.equal(await rename(account, briefId, owner, "Catálogo para síndicos"), "Catálogo para síndicos");
  assert.equal(await rename(account, identity, editor, "Nome gerencial anterior"), "Nome gerencial anterior");
  assert.equal(await rename(account, identity, editor, "Nome gerencial anterior"), "Nome gerencial anterior");
  assert.deepEqual(await inspectVersions(), savedVersions);
  assert.equal(await scalar("select count(*) from public.account_landing_page_records where landing_page_id = $1", [briefId]), 1);
  assert.deepEqual(await scalar("select creation_brief from public.account_landing_page_records where id = $1", [briefId]), brief);
  assert.equal(await create(account, legacyAfterMigration, editor), legacyAfterMigration);
  await db.exec("reset role");

  for (const [lp, version] of [[briefId, briefVersion], [legacyAfterMigration, legacyVersion]]) {
    await stage(account, lp, version, "index.html");
  }
  await db.exec("set role service_role");
  assert.equal(await save(briefVersion, { identity: briefId, actor: editor, name: "Título de conteúdo", files: ["index.html"] }), 1);
  assert.equal(await save(legacyVersion, { identity: legacyAfterMigration, actor: editor, name: "Nome da entrega antiga", files: ["index.html"] }), 1);
  assert.equal(await scalar("select name from public.account_landing_page_records where id = $1", [briefId]), "Catálogo para síndicos");
  assert.equal(await scalar("select name from public.account_landing_page_records where id = $1", [legacyAfterMigration]), "Nome da entrega antiga");
  assert.equal(await scalar("select suggested_name from public.account_landing_page_records where id = $1", [briefVersion]), "Título de conteúdo");
  await db.exec("reset role");
  assert.deepEqual(await rows(`select event, actor_user_id from public.audit_logs
    where record_id = $1 order by created_at, event`, [briefId]), [
    { event: "landing_page_created", actor_user_id: editor },
    { event: "landing_page_renamed", actor_user_id: owner },
  ]);
  assert.equal(await scalar("select count(*) from public.audit_logs where record_id = $1 and event = 'landing_page_renamed'", [identity]), 1);
  console.log("D23 Alternativa C: PostgreSQL 17 verified durable tasks, audit, permissions, tenant scope and preservation of names and versions.");

  await db.exec(readMigration("20261201194147_d23_creative_input_snapshot.sql"));
  const [personalizedId, personalizedRun, competingRun] = [110, 111, 112].map(id);
  const frozen = { brief, base: { version: 3, sections: [{ key: "offers", value: "Oferta vigente" }] }, images: [] };
  const claimBrief = (actor, run, snapshot = frozen, tenant = account) => scalar(
    "select public.claim_landing_page_creative_brief_v1($1,$2,$3,$4,'preview',$5,$6)",
    [tenant, personalizedId, actor, run, { ...config, promptVersion: "d23a-creation-v3" }, snapshot],
  );
  await db.exec("set role service_role");
  assert.equal(await scalar("select public.create_account_landing_page_brief_v1($1,$2,$3,$4,$5)",
    [account, personalizedId, editor, "Identidade C", brief]), personalizedId);
  assert.equal(await claimBrief(viewer, personalizedRun), false);
  assert.equal(await claimBrief(outsider, personalizedRun, frozen, otherAccount), false);
  await assert.rejects(claimBrief(editor, personalizedRun, { ...frozen, brief: {} }), /landing_page_creative_snapshot_invalid/);
  assert.equal(await scalar("select count(*) from public.account_dialogues where id = $1", [personalizedId]), 0);
  assert.equal(await claimBrief(editor, personalizedRun), true);
  assert.equal(await claimBrief(editor, competingRun, { ...frozen, base: null }), false);
  assert.equal(await scalar("select count(*) from public.account_landing_page_records where id = $1", [personalizedId]), 1);
  assert.deepEqual(await rows(`select creative_generation_id, creative_input_snapshot, creative_niche_description,
    creative_approved_by, creative_approved_message_id from public.account_dialogues where id = $1`, [personalizedId]), [{
    creative_generation_id: personalizedRun, creative_input_snapshot: frozen, creative_niche_description: "Arquitetura de jardins",
    creative_approved_by: editor, creative_approved_message_id: null,
  }]);
  assert.equal(await scalar("select creative_input_snapshot from public.account_dialogues where id = $1", [backgroundId]), null);
  await db.exec("reset role");
  for (const role of ["anon", "authenticated", "readonly", "ai_readonly"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(claimBrief(editor, personalizedRun), /permission denied/);
    await db.exec("reset role");
  }
  console.log("D23 personalized claim: PostgreSQL 17 verified the atomic snapshot, replay rejection and legacy compatibility.");

  const [futureId, futureRun] = [113, 114].map(id);
  const futureVersion = "d23a-creation-next";
  const futureConfiguration = { ...config, promptVersion: futureVersion };
  const claimFuture = ({
    tenant = account, actor = editor, run = futureRun, configuration = futureConfiguration, snapshot = frozen,
  } = {}) => scalar(
    "select public.claim_landing_page_creative_brief_v1($1,$2,$3,$4,'preview',$5,$6)",
    [tenant, futureId, actor, run, configuration, snapshot],
  );
  const history = () => rows(`select id, creative_background_configuration, creative_input_snapshot
    from public.account_dialogues where id in ($1, $2) order by id`, [backgroundId, personalizedId]);
  const historyBeforeCorrection = await history();
  await db.exec("set role service_role");
  assert.equal(await scalar("select public.create_account_landing_page_brief_v1($1,$2,$3,$4,$5)",
    [account, futureId, editor, "Identidade futura", brief]), futureId);
  await assert.rejects(claimFuture(), /landing_page_creative_snapshot_invalid/);
  await db.exec("reset role");

  await db.exec(readMigration("20261202141112_d23_decouple_creative_prompt_version.sql"));
  assert.deepEqual(await history(), historyBeforeCorrection);
  for (const role of ["anon", "authenticated", "readonly", "ai_readonly"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(claimFuture(), /permission denied/);
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  assert.equal(await claimFuture({ actor: viewer }), false);
  assert.equal(await claimFuture({ tenant: otherAccount, actor: outsider }), false);
  for (const promptVersion of [undefined, "", 4]) {
    await assert.rejects(claimFuture({ configuration: { ...config, promptVersion } }),
      /landing_page_creative_snapshot_invalid/);
  }
  await assert.rejects(claimFuture({ snapshot: { ...frozen, brief: {} } }), /landing_page_creative_snapshot_invalid/);
  await assert.rejects(claimFuture({ snapshot: { ...frozen, images: {} } }), /account_dialogues_creative_input_snapshot_check/);
  assert.equal(await scalar("select count(*) from public.account_dialogues where id = $1", [futureId]), 0);
  assert.equal(await claimFuture(), true);
  assert.equal(await claimFuture({ run: competingRun }), false);
  assert.deepEqual(await rows(`select creative_background_configuration, creative_input_snapshot
    from public.account_dialogues where id = $1`, [futureId]), [{
    creative_background_configuration: futureConfiguration, creative_input_snapshot: frozen,
  }]);
  await db.exec("reset role");
  assert.deepEqual(await history(), historyBeforeCorrection);
  console.log("D23 prompt version: PostgreSQL 17 verified independent versions, preserved history, context validation and unchanged access.");
} finally {
  await db.close();
}

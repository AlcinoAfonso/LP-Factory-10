// Pass the externally installed PGlite 0.3.x directory, or --native <pg directory>
// for a fresh, disposable PostgreSQL 17 server on 127.0.0.1:55437 as history_probe.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

assert.ok(process.argv[2], "Pass the PGlite package directory or --native followed by the pg directory");
const native = process.argv[2] === "--native";
const packageEntry = (directory, entry) => pathToFileURL(resolve(directory, entry)).href;
let createConnection;
let db;
if (native) {
  const { Client } = await import(packageEntry(process.argv[3], "esm/index.mjs"));
  createConnection = async () => {
    const client = new Client({ host: "127.0.0.1", port: 55437, database: "postgres", user: "history_probe" });
    await client.connect();
    return client;
  };
  const client = await createConnection();
  db = { query: client.query.bind(client), exec: client.query.bind(client), close: () => client.end() };
} else {
  const { PGlite } = await import(packageEntry(process.argv[2], "dist/index.js"));
  db = new PGlite();
}
const fixture = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const [account, otherAccount, owner, editor, viewer, otherOwner, page, otherPage, first, second, recovered,
  leaseOne, leaseTwo, fourth, pending, generation, concurrentRecovery] =
  Array.from({ length: 17 }, (_, index) => fixture(index + 1));
const rows = async (sql, args) => (await db.query(sql, args)).rows;
const scalar = async (sql, args) => Object.values((await rows(sql, args))[0])[0];
const archive = (archived, actor = editor, tenant = account) => scalar(
  "select public.set_account_landing_page_archived_v1($1,$2,$3,$4)", [tenant, page, actor, archived]);
const lease = (id, active) => scalar(
  "select public.set_landing_page_manual_save_lease_v1($1,$2,$3,$4,$5)", [account, page, editor, id, active]);
const recover = (version = recovered, from = first, actor = editor) => scalar(
  "select public.recover_account_landing_page_version_v1($1,$2,$3,$4,$5)", [account, page, actor, from, version]);
const save = (id, origin = "manual_edit") => scalar(
  "select public.append_account_landing_page_version_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
  [account, page, id, owner, "Nome sugerido", "Nicho usado", { offer: "Oferta", trafficSource: "Instagram" },
    { brief: { offer: "Oferta original" } }, origin, "index.html", ["assets/hero.webp", "index.html"]]);
const stage = (id) => rows(
  "insert into storage.objects values ('landing-page-version-files',$1),('landing-page-version-files',$2)",
  [`${account}/${page}/${id}/index.html`, `${account}/${page}/${id}/assets/hero.webp`]);
const migration = (name) => db.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8"));

try {
  assert.match(await scalar("show server_version"), /^17\./);
  assert.equal(await scalar("select to_regclass('public.accounts')"), null, "Use a fresh disposable database");
  await db.exec(`
    create role anon;
    create role authenticated;
    create role ai_readonly;
    create role readonly;
    create role service_role bypassrls;
    alter default privileges in schema public grant execute on functions to anon, authenticated, ai_readonly, readonly;
    create schema auth;
    create table auth.users (id uuid primary key);
    create table public.accounts (id uuid primary key, status text not null);
    create table public.account_users (
      account_id uuid references public.accounts, user_id uuid references auth.users,
      status text not null, role text not null, primary key (account_id, user_id)
    );
    create table public.audit_logs (
      table_name text, record_id uuid, action text, event text, user_id uuid, actor_user_id uuid,
      account_id uuid, changes_json jsonb, created_at timestamptz default clock_timestamp()
    );
    create schema storage;
    create table storage.buckets (id text primary key, name text not null, public boolean not null);
    create table storage.objects (bucket_id text references storage.buckets, name text, primary key (bucket_id, name));
    create table public.account_dialogues (
      id uuid primary key, account_id uuid not null, origin text not null, landing_page_identity_id uuid,
      creative_generation_id uuid, creative_generation_state text, creative_occurrence_closed boolean not null default false,
      pending_turn_token uuid
    );
  `);
  await migration("20261129130700_d23_landing_page_persistence.sql");
  await migration("20261201184647_d23_landing_page_task_definition.sql");
  await rows("insert into auth.users values ($1),($2),($3),($4)", [owner, editor, viewer, otherOwner]);
  await rows("insert into public.accounts values ($1,'active'),($2,'active')", [account, otherAccount]);
  await rows(`insert into public.account_users values
    ($1,$2,'active','owner'),($1,$3,'active','editor'),($1,$4,'active','viewer'),($5,$6,'active','owner')`,
  [account, owner, editor, viewer, otherAccount, otherOwner]);
  await scalar("select public.create_account_landing_page_identity_v1($1,$2,$3)", [account, page, owner]);
  await scalar("select public.create_account_landing_page_identity_v1($1,$2,$3)", [otherAccount, otherPage, otherOwner]);
  await stage(first);
  await stage(second);
  assert.equal(await save(first, "ai_generation"), 1);
  assert.equal(await save(second), 2);
  await scalar("select public.rename_account_landing_page_v1($1,$2,$3,'Nome gerencial')", [account, page, owner]);
  const prior = await rows("select * from public.account_landing_page_records where id in ($1,$2) order by version_number",
    [first, second]);

  await migration("20261211185258_d23_landing_page_history.sql");
  for (const role of ["anon", "authenticated", "readonly", "ai_readonly"]) {
    assert.equal(await scalar(`select has_function_privilege($1,
      'public.set_account_landing_page_archived_v1(uuid,uuid,uuid,boolean)', 'execute')`, [role]), false);
    assert.equal(await scalar(`select has_function_privilege($1,
      'public.recover_account_landing_page_version_v1(uuid,uuid,uuid,uuid,uuid)', 'execute')`, [role]), false);
  }
  await assert.rejects(archive(true, viewer), /landing_page_access_denied/);
  await assert.rejects(archive(true, otherOwner, otherAccount), /landing_page_not_found/);
  await assert.rejects(recover(recovered, first, viewer), /landing_page_access_denied/);
  await assert.rejects(recover(recovered, otherPage), /landing_page_not_found/);
  await assert.rejects(recover(recovered, second), /landing_page_source_is_latest/);
  await assert.rejects(recover(), /landing_page_files_missing/);

  await stage(recovered);
  assert.equal(await recover(), 3);
  assert.equal(await recover(), 3);
  const [copy] = await rows("select * from public.account_landing_page_records where id=$1", [recovered]);
  for (const field of ["suggested_name", "niche_description", "tasks", "context_snapshot", "entry_file", "files"]) {
    assert.deepEqual(copy[field], prior[0][field], field);
  }
  assert.equal(copy.version_origin, "recovery");
  assert.equal(copy.recovered_from_version_id, first);
  assert.equal(copy.created_by, editor);
  assert.ok(copy.created_at >= prior[0].created_at);
  const audit = await rows("select actor_user_id, changes_json from public.audit_logs where record_id=$1", [recovered]);
  assert.deepEqual(audit, [{ actor_user_id: editor, changes_json: {
    landing_page_id: page, version_number: 3, origin: "recovery", executed_by_ai: false,
  } }]);

  await lease(leaseOne, true);
  await lease(leaseTwo, true);
  await lease(leaseOne, false);
  await assert.rejects(archive(true), /landing_page_busy/);
  await lease(leaseTwo, false);
  await rows(`insert into public.account_dialogues (id, account_id, origin, landing_page_identity_id, pending_turn_token)
    values ($1,$2,'landing_page_creative',$1,$3)`, [page, account, pending]);
  await assert.rejects(archive(true), /landing_page_busy/);
  await rows(`update public.account_dialogues set pending_turn_token=null,
    creative_generation_id=$2, creative_generation_state='generating' where id=$1`, [page, generation]);
  await assert.rejects(archive(true), /landing_page_busy/);
  await rows("update public.account_dialogues set creative_generation_state='saving' where id=$1", [page]);
  await assert.rejects(archive(true), /landing_page_busy/);
  await rows("update public.account_dialogues set creative_generation_state='failed' where id=$1", [page]);
  await assert.rejects(archive(true), /landing_page_busy/);
  await rows("update public.account_dialogues set creative_occurrence_closed=true where id=$1", [page]);
  await rows("update public.account_landing_page_records set manual_save_leases=$2 where id=$1",
    [page, { [leaseOne]: "2000-01-01T00:00:00Z" }]);

  assert.equal(await archive(true), "archived");
  assert.equal(await archive(true), "archived");
  assert.equal(await recover(), 3);
  await assert.rejects(recover(recovered, first, owner), /landing_page_version_conflict/);
  await assert.rejects(recover(recovered, second), /landing_page_version_conflict/);
  assert.equal(await scalar("select count(*)::int from public.audit_logs where record_id=$1", [recovered]), 1);
  await assert.rejects(lease(leaseOne, true), /landing_page_archived/);
  await assert.rejects(recover(fourth), /landing_page_archived/);
  await assert.rejects(scalar("select public.rename_account_landing_page_v1($1,$2,$3,'Novo nome')",
    [account, page, editor]), /landing_page_archived/);
  await assert.rejects(rows("update public.account_dialogues set pending_turn_token=$2 where id=$1",
    [page, pending]), /landing_page_archived/);
  await assert.rejects(rows("update public.account_dialogues set creative_generation_id=$2 where id=$1",
    [page, fourth]), /landing_page_archived/);
  await stage(fourth);
  await assert.rejects(save(fourth), /landing_page_archived/);
  assert.equal(await save(second), 2);
  assert.equal(await archive(false), "draft");
  assert.equal(await save(fourth), 4);
  assert.equal(await scalar("select name from public.account_landing_page_records where id=$1", [page]), "Nome gerencial");
  const states = await rows(`select event, actor_user_id, changes_json from public.audit_logs
    where record_id=$1 and event in ('landing_page_archived','landing_page_unarchived') order by created_at`, [page]);
  assert.deepEqual(states, [
    { event: "landing_page_archived", actor_user_id: editor, changes_json: { from: "draft", to: "archived" } },
    { event: "landing_page_unarchived", actor_user_id: editor, changes_json: { from: "archived", to: "draft" } },
  ]);
  const preserved = await rows("select * from public.account_landing_page_records where id in ($1,$2) order by version_number",
    [first, second]);
  assert.deepEqual(preserved.map(({ manual_save_leases, recovered_from_version_id, ...version }) => {
    assert.equal(manual_save_leases, null);
    assert.equal(recovered_from_version_id, null);
    return version;
  }), prior);

  if (native) {
    const concurrent = await createConnection();
    try {
      await db.exec("set statement_timeout = '5s'");
      await concurrent.query("set statement_timeout = '5s'");
      await concurrent.query("begin");
      await concurrent.query("update public.account_dialogues set pending_turn_token=$2 where id=$1", [page, pending]);
      await assert.rejects(archive(true), /landing_page_busy/);
      await concurrent.query("commit");
      await assert.rejects(archive(true), /landing_page_busy/);
      await rows("update public.account_dialogues set pending_turn_token=null where id=$1", [page]);

      await concurrent.query("begin");
      await concurrent.query("select public.set_account_landing_page_archived_v1($1,$2,$3,true)", [account, page, editor]);
      const claim = assert.rejects(rows("update public.account_dialogues set pending_turn_token=$2 where id=$1",
        [page, pending]), /landing_page_archived/);
      await concurrent.query("commit");
      await claim;
      await archive(false);

      await concurrent.query("begin");
      await concurrent.query("select public.set_landing_page_manual_save_lease_v1($1,$2,$3,$4,true)",
        [account, page, editor, leaseOne]);
      await assert.rejects(archive(true), /landing_page_busy/);
      await concurrent.query("commit");
      await assert.rejects(archive(true), /landing_page_busy/);
      await lease(leaseOne, false);

      await stage(concurrentRecovery);
      await concurrent.query("begin");
      await concurrent.query("select public.recover_account_landing_page_version_v1($1,$2,$3,$4,$5)",
        [account, page, editor, first, concurrentRecovery]);
      assert.equal(await scalar("select count(*)::int from public.account_landing_page_records where id=$1",
        [concurrentRecovery]), 0);
      await concurrent.query("commit");
      await archive(true);
      await assert.rejects(lease(leaseOne, true), /landing_page_archived/);
      assert.equal(await recover(concurrentRecovery), 5);
      assert.equal(await scalar("select count(*)::int from public.audit_logs where record_id=$1",
        [concurrentRecovery]), 1);
      console.log("D23 concurrent claim, archive and save checks passed.");
    } finally {
      await concurrent.end();
    }
  }
  console.log("D23 history proof passed on PostgreSQL 17.");
} finally {
  await db.close();
}

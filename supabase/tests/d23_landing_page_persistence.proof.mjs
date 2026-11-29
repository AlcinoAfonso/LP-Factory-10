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
} finally {
  await db.close();
}

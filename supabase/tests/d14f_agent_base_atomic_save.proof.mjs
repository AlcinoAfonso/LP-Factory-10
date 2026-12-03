// Isolated PostgreSQL proof. Invoke with the installed pg module directory and test DB port.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout } from "node:timers/promises";

const port = Number(process.argv[3]);
assert.ok(process.argv[2] && Number.isInteger(port) && port > 1024);
const { default: pg } = await import(pathToFileURL(resolve(process.argv[2], "pg/lib/index.js")).href);
const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", database: "postgres" });
const dbName = "d14f_atomic_" + Date.now();
let db, other;
const id = n => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
const account = id(1), taxonId = id(2);
const catalog = {
  business: [{ key: "business_name", label: "Nome", format: "text" }],
  targets: [{ key: "about", label: "Quem somos", format: "text" },
    { key: "audience", label: "Público", format: "text" }],
};
const official = { name: "Corretagem imobiliária", textRevision: 1, taxonId: null, legacyUpdatedAt: null };
const generated = {
  about: { format: "text", origin: "agent_generated", value: "Atuação confirmada" },
  audience: { format: "text", origin: "agent_generated", value: "Público e decisões" },
};
const callSql = "select * from public.commit_generated_communication_intelligence_v1($1,$2,$3::jsonb,$4::jsonb,$5::jsonb)";
const args = (version, targetCatalog = catalog, niche = official, sections = generated) =>
  [account, version, targetCatalog, niche, sections];
const errorCode = code => error => error?.code === code;

await admin.connect();
try {
  for (const role of ["anon", "authenticated", "service_role", "ai_readonly"]) {
    const exists = await admin.query("select 1 from pg_roles where rolname=$1", [role]);
    if (!exists.rowCount) await admin.query("create role " + role + (role === "service_role" ? " bypassrls" : ""));
  }
  await admin.query("create database " + dbName);
  const connection = { host: "127.0.0.1", port, user: "postgres", database: dbName };
  db = new pg.Client(connection);
  await db.connect();
  await db.query([
    "create table public.accounts(id uuid primary key,status text not null);",
    "create table public.account_official_niches(account_id uuid primary key,description text,revision bigint);",
    "create table public.account_taxonomy(account_id uuid,taxon_id uuid,is_primary boolean,status text,updated_at timestamptz);",
    "create table public.business_taxons(id uuid primary key,name text,is_active boolean);",
    "create table public.communication_base_sections(section_key text primary key,category text,format text,label text,sort_order integer);",
    "create table public.account_communication_bases(account_id uuid primary key,sections_json jsonb,version integer,created_at timestamptz default now(),updated_at timestamptz default now());",
    "grant usage on schema public to service_role;",
    "grant select,update on all tables in schema public to service_role;",
  ].join("\n"));
  const migration = readFileSync(new URL("../migrations/20261119111600_d14f_agent_base_atomic_save.sql", import.meta.url), "utf8");
  await db.query(migration);
  assert.equal((await db.query("select has_function_privilege('service_role','public.commit_generated_communication_intelligence_v1(uuid,integer,jsonb,jsonb,jsonb)','EXECUTE') as allowed")).rows[0].allowed, true);
  assert.equal((await db.query("select has_function_privilege('authenticated','public.commit_generated_communication_intelligence_v1(uuid,integer,jsonb,jsonb,jsonb)','EXECUTE') as allowed")).rows[0].allowed, false);
  assert.equal((await db.query("select has_function_privilege('ai_readonly','public.commit_generated_communication_intelligence_v1(uuid,integer,jsonb,jsonb,jsonb)','EXECUTE') as allowed")).rows[0].allowed, false);

  await db.query("insert into accounts values($1,'active')", [account]);
  await db.query("insert into account_official_niches values($1,$2,1)", [account, official.name]);
  await db.query("insert into communication_base_sections values('business_name','business','text','Nome',1),('about','intelligence','text','Quem somos',1),('audience','intelligence','text','Público',2)");
  const original = {
    business_name: { format: "text", value: "Empresa", origin: "user_confirmed" },
    media_library: { format: "material_items", value: [], origin: "user_confirmed" },
    audience: { format: "text", value: "Texto manual anterior", origin: "user_reviewed" },
    future_category: { value: "Preservar" },
  };
  await db.query("insert into account_communication_bases(account_id,sections_json,version) values($1,$2,1)", [account, original]);

  await db.query("set role service_role");
  const saved = await db.query(callSql, args(1));
  assert.equal(saved.rowCount, 1);
  assert.equal(saved.rows[0].version, 2);
  assert.deepEqual(saved.rows[0].sections_json.business_name, original.business_name);
  assert.deepEqual(saved.rows[0].sections_json.media_library, original.media_library);
  assert.deepEqual(saved.rows[0].sections_json.future_category, original.future_category);
  assert.equal(saved.rows[0].sections_json.audience.origin, "agent_generated");
  await assert.rejects(db.query(callSql, args(1)), errorCode("40001"), "stale Base version");
  await assert.rejects(db.query(callSql, args(2, catalog, official, { about: generated.about })),
    errorCode("22023"), "partial replacement");

  await db.query("reset role");
  await db.query("update communication_base_sections set label='Novo público' where section_key='audience'");
  await db.query("set role service_role");
  await assert.rejects(db.query(callSql, args(2)), errorCode("40001"), "catalog change");
  await db.query("reset role");
  await db.query("update communication_base_sections set label='Público' where section_key='audience'");
  await db.query("update account_official_niches set revision=2 where account_id=$1", [account]);
  await db.query("set role service_role");
  await assert.rejects(db.query(callSql, args(2)), errorCode("40001"), "niche change");
  await db.query("reset role");
  await db.query("update account_official_niches set revision=1 where account_id=$1", [account]);

  const legacyStamp = "2026-11-19T11:00:00Z";
  await db.query("delete from account_official_niches where account_id=$1", [account]);
  await db.query("insert into business_taxons values($1,'Jardinagem',true)", [taxonId]);
  await db.query("insert into account_taxonomy values($1,$2,true,'active',$3)", [account, taxonId, legacyStamp]);
  const legacy = { name: "Jardinagem", textRevision: 0, taxonId, legacyUpdatedAt: legacyStamp };
  await db.query("set role service_role");
  const legacySaved = await db.query(callSql, args(2, catalog, legacy));
  assert.equal(legacySaved.rows[0].version, 3, "legacy niche remains supported");
  await db.query("reset role");
  await db.query("update account_taxonomy set updated_at=updated_at+interval '1 second'");
  await db.query("set role service_role");
  await assert.rejects(db.query(callSql, args(3, catalog, legacy)), errorCode("40001"), "stale legacy niche");
  await db.query("reset role");

  const before = await db.query("select sections_json,version from account_communication_bases where account_id=$1", [account]);
  assert.equal(before.rows[0].version, 3, "all rejected writes left the Base unchanged");

  // Prove that the RPC cannot overtake the official-niche account lock.
  other = new pg.Client(connection);
  await other.connect();
  await other.query("set lock_timeout='150ms'");
  await db.query("begin");
  await db.query("select id from accounts where id=$1 for update", [account]);
  await assert.rejects(other.query(callSql, args(3, catalog, {
    ...legacy, legacyUpdatedAt: "2026-11-19T11:00:01Z",
  })), errorCode("55P03"));
  await db.query("rollback");

  // Catalog administrative edits use this same advisory lock.
  await db.query("begin");
  await db.query("select pg_advisory_xact_lock(253,1)");
  await assert.rejects(other.query(callSql, args(3, catalog, {
    ...legacy, legacyUpdatedAt: "2026-11-19T11:00:01Z",
  })), errorCode("55P03"));
  await db.query("rollback");
  console.log("D14F atomic intelligence RPC: contract, permissions, conflict and locks PASS");

  const receiptMigration = readFileSync(new URL("../migrations/20261203124951_d14f_p03_category_three_commit_receipt.sql", import.meta.url), "utf8");
  await db.query(receiptMigration);
  const receiptCall = "select public.commit_generated_communication_intelligence_v2($1,$2,$3,$4,$5,$6,$7,$8) as outcome";
  for (const role of ["anon", "authenticated", "ai_readonly"]) {
    const privileges = await db.query(`select
      has_function_privilege($1, 'public.commit_generated_communication_intelligence_v2(uuid,integer,jsonb,jsonb,jsonb,uuid,text,text)', 'execute') as execute,
      has_table_privilege($1, 'public.communication_intelligence_commit_receipts', 'select,insert') as receipt_access`, [role]);
    assert.deepEqual(privileges.rows[0], { execute: false, receipt_access: false });
  }

  const extraTargets = ["market_insights", "value_proposition", "benefits", "differentiators", "faq"]
    .map((key, index) => ({ key, label: key, format: ["items", "text", "items", "items", "faq"][index] }));
  const p03Catalog = { ...catalog, targets: [...catalog.targets, ...extraTargets] };
  const p03Sections = { ...generated };
  for (const [index, target] of extraTargets.entries()) {
    await db.query("insert into communication_base_sections values($1,'intelligence',$2,$3,$4)",
      [target.key, target.format, target.label, index + 3]);
    const value = { text: "Proposta", items: ["Item"], faq: [{ question: "Pergunta?", answer: "Resposta" }] }[target.format];
    p03Sections[target.key] = { format: target.format, origin: "agent_generated", value };
  }
  await db.query("insert into account_official_niches values($1,$2,1)", [account, official.name]);
  await db.query("insert into accounts values($1,'active')", [id(3)]);
  await db.query("insert into account_communication_bases(account_id,sections_json,version) values($1,$2,3)", [id(3), original]);
  const digest = "a".repeat(64);
  const request = (version, generationId, sections = p03Sections) =>
    [account, version, p03Catalog, official, sections, generationId, "preview", digest];
  const receiptSave = async (client, parameters) => (await client.query(receiptCall, parameters)).rows[0].outcome;
  const readBase = async () => (await db.query(
    "select sections_json,version,updated_at from account_communication_bases where account_id=$1", [account])).rows[0];
  const receiptCount = async () => Number((await db.query(
    "select count(*) from communication_intelligence_commit_receipts where account_id=$1", [account])).rows[0].count);

  await db.query("set role service_role");
  await other.query("set role service_role");
  await other.query("reset lock_timeout");
  const firstRequest = request(3, id(11));
  assert.equal(await receiptSave(db, request(3, id(11), null)), "no_receipt");
  await db.query("begin");
  assert.equal(await receiptSave(db, firstRequest), "saved");
  await db.query("rollback");
  assert.equal((await readBase()).version, 3);
  assert.equal(await receiptCount(), 0, "rollback removes both the content write and its receipt");

  await db.query("begin");
  await receiptSave(db, firstRequest); // Commit below and discard this response.
  const retry = receiptSave(other, firstRequest);
  let blocked = false;
  for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
    const { rows } = await admin.query("select $1 = any(pg_blocking_pids($2)) as blocked", [db.processID, other.processID]);
    blocked = rows[0].blocked;
    if (!blocked) await setTimeout(10);
  }
  await db.query("commit");
  assert.equal(await retry, "replayed");
  assert.equal(blocked, true, "the identical request overlapped the uncommitted first write");
  const written = await readBase();
  assert.equal(written.version, 4);
  assert.equal(await receiptCount(), 1);
  for (const [key, section] of Object.entries(p03Sections)) assert.deepEqual(written.sections_json[key], section);
  for (const key of ["business_name", "media_library", "future_category"]) {
    assert.deepEqual(written.sections_json[key], original[key]);
  }
  assert.equal(await receiptSave(db, firstRequest), "replayed");
  assert.deepEqual(await readBase(), written, "a replay leaves both version and timestamp unchanged");

  for (const [index, incompatible] of [[0, id(3)], [1, 4], [6, "production"], [7, "b".repeat(64)]]) {
    const input = firstRequest.with(index, incompatible);
    await assert.rejects(receiptSave(db, input), error => error.message === "generation_receipt_mismatch");
  }
  await db.query("update account_communication_bases set version=5, sections_json=jsonb_set(sections_json, '{audience,value}', '\"Edição posterior\"') where account_id=$1", [account]);
  const edited = await readBase();
  assert.equal(await receiptSave(db, request(3, id(11), null)), "replayed");
  assert.deepEqual(await readBase(), edited);
  await assert.rejects(receiptSave(db, request(4, id(12))), error => error.message === "generation_base_changed");
  await db.query("update account_official_niches set revision=2 where account_id=$1", [account]);
  await assert.rejects(receiptSave(db, request(5, id(12))), error => error.message === "generation_niche_changed");
  await db.query("update account_official_niches set revision=1 where account_id=$1", [account]);
  await db.query("update communication_base_sections set label='Changed' where section_key='audience'");
  await assert.rejects(receiptSave(db, request(5, id(12))), error => error.message === "generation_catalog_changed");
  assert.equal(await receiptSave(db, request(3, id(11), null)), "replayed", "the receipt confirms history with a changed catalog");
  assert.deepEqual(await readBase(), edited);
  assert.equal(await receiptCount(), 1);
  console.log("D14F P03: full write, rollback, lost response, concurrent replay, current state and guards PASS");
} finally {
  if (other) await other.end().catch(() => {});
  if (db) await db.end().catch(() => {});
  await admin.query("drop database if exists " + dbName + " with (force)").catch(() => {});
  await admin.end();
}

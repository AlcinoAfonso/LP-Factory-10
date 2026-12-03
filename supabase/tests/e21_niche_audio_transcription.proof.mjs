// Run with node and an external @electric-sql/pglite directory. No hosted connection.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { PGlite } = await import(pathToFileURL(resolve(process.argv[2], "dist/index.js")).href);
const db = new PGlite();
const read = (name) => readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8");
const query = async (sql, args) => (await db.query(sql, args)).rows;
const value = async (sql, args) => Object.values((await query(sql, args))[0])[0];
const actor = "d1500000-0000-4000-8000-000000000001";
const workload = "pending_setup_conversation";
const model = "gpt-transcribe";
const textProof = { schema_version: 1, proof_kind: "operational", proof_result: "approved", source: "openai_api" };
const audioProof = { ...textProof, transcription_model: model, transcription_provider_request_id: "req_d15e" };
const unit = async () => (await query(`select * from openai_workload_operational_configurations
  where environment = 'preview' and workload = $1`, [workload]))[0];
const activeAudio = (environment) => query("select * from read_openai_active_niche_transcription_v1($1)", [environment]);
const saveText = (version) => value("select save_openai_workload_configuration_candidate_v1('preview',$1,'gpt-5.4-mini','low',null,$2,$3)",
  [workload, actor, version]);
const saveAudio = (version) => value("select save_openai_niche_transcription_candidate_v1('preview','gpt-5.4-mini','low',$1,$2,null,$3)",
  [actor, version, model]);
const discard = (version) => value("select discard_openai_workload_configuration_candidate_v1('preview',$1,$2,$3)",
  [workload, actor, version]);
const promote = (version, proof) => query("select * from promote_openai_workload_configuration_candidate_v1('preview',$1,$2,$3,$4)",
  [workload, JSON.stringify(proof), actor, version]);

try {
  const pg = await value("show server_version");
  assert.match(pg, /^17\./);
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create role ai_readonly;
    create schema auth; create table auth.users(id uuid primary key); create table public.accounts(id uuid primary key);`);
  for (const name of [
    "20260820190422_e21_2_3_openai_workload_operational_configurations.sql",
    "20260820213900_e21_2_taxon_input_catalog_sufficiency_workload.sql",
    "20260823144334_e21_2_5_openai_model_catalog.sql",
    "20260829171107_e20_7_4_dynamic_market_research_workload.sql",
    "20260911150000_e21_5_3_openai_active_cost_tracking.sql",
    "20260926111926_e21_2_6_openai_model_catalog_identity.sql",
    "20260927163500_e21_2_communication_base_workloads.sql",
  ]) await db.exec(read(name));
  // Use the E21 bootstrap section of E10.12, without loading unrelated account DDL.
  await db.exec(read("20261007153217_e10_12_account_context_attendance.sql")
    .split("-- Extend current allowlists without restoring retired workloads or changing old constraints.")[1].replace(/commit;\s*$/, ""));
  for (const name of [
    "20261023124919_e21_2_service_tier.sql",
    "20261114180100_e21_2_terra_fast_service_tier.sql",
  ]) await db.exec(read(name));
  // The shared project provisioned this model through the Admin catalogue before D14F.
  await db.exec(`insert into openai_model_catalog_models (modality, model, available_for_selection)
    values ('responses_text', 'gpt-6.2-sol', true);
    insert into openai_model_catalog_parameters (modality, model, parameter_kind, parameter_value, available_for_selection)
    select 'responses_text', 'gpt-6.2-sol', 'reasoning_effort', v, true from unnest(array['low','medium','high']) v;
    insert into openai_model_catalog_models (modality, model, available_for_selection)
    values ('image_generation', 'gpt-image-2.6-sunburst', true);
    insert into openai_model_catalog_parameters (modality, model, parameter_kind, parameter_value, available_for_selection)
    values ('image_generation', 'gpt-image-2.6-sunburst', 'quality', 'high', true);`);
  for (const name of [
    "20261123150000_d14f_agent_base_workload.sql",
    "20261129181000_e21_lp_creative_image_model.sql",
  ]) await db.exec(read(name));
  await db.exec(read("20260827203000_postgrest_safe_application_conflicts.sql").split("do $migration$\ndeclare")[0]);
  await query("insert into auth.users values ($1)", [actor]);

  const original = await unit();
  const legacyVersion = await saveText(original.configuration_version);
  const before = await unit();
  assert.equal(legacyVersion, before.configuration_version);
  await assert.rejects(() => activeAudio("preview"), { code: "42883" });
  const legacyCatalog = await query("select modality, model from openai_model_catalog_models order by modality, model");
  await db.exec(read("20261203223916_e21_niche_audio_transcription.sql"));
  assert.deepEqual(await unit(), { ...before, candidate_transcription_model: null });
  assert.deepEqual(await activeAudio("preview"), []);

  for (const role of ["anon", "authenticated", "ai_readonly"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(() => activeAudio("preview"), { code: "42501" });
    await assert.rejects(() => saveAudio(legacyVersion), { code: "42501" });
    await assert.rejects(() => query("select model from openai_model_catalog_transcription_models"), { code: "42501" });
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  await query("insert into openai_model_catalog_transcription_models(model, updated_by) values ($1,$2)", [model, actor]);
  assert.deepEqual(await query("select modality, model from openai_model_catalog_models order by modality, model"), legacyCatalog);
  await assert.rejects(() => saveAudio(legacyVersion), /transcription_model_not_available/);
  assert.equal((await unit()).configuration_version, legacyVersion);
  await query("update openai_model_catalog_transcription_models set available_for_selection=true where model=$1", [model]);
  let version = await saveAudio(legacyVersion);
  assert.equal((await unit()).candidate_transcription_model, model);
  await assert.rejects(() => promote(version, textProof), /transcription_model_not_proven/);
  await assert.rejects(() => promote(version, { ...audioProof, transcription_model: "wrong" }), /transcription_model_not_proven/);
  await query("update openai_model_catalog_transcription_models set available_for_selection=false where model=$1", [model]);
  await assert.rejects(() => promote(version, audioProof), /transcription_model_not_available/);
  await query("update openai_model_catalog_transcription_models set available_for_selection=true where model=$1", [model]);

  version = await saveText(version);
  assert.equal((await unit()).candidate_transcription_model, null);
  version = await saveAudio(version);
  version = await discard(version);
  assert.equal((await unit()).candidate_transcription_model, null);
  version = await saveAudio(version);
  const [revision] = await promote(version, audioProof);
  assert.deepEqual(await activeAudio("preview"), []);
  assert.equal((await unit()).candidate_transcription_model, null);
  version = await value("select activate_openai_workload_configuration_revision_v1('preview',$1,$2,$3,$4)",
    [workload, revision.candidate_revision_id, actor, revision.configuration_version]);
  assert.deepEqual(await activeAudio("preview"), [{ model, revision: String(revision.candidate_revision_number) }]);
  assert.deepEqual(await activeAudio("production"), []);
  await assert.rejects(() => query("update openai_workload_configuration_revisions set transcription_model=null where id=$1",
    [revision.candidate_revision_id]), { code: "42501" });
  await query("update openai_model_catalog_transcription_models set available_for_selection=false where model=$1", [model]);
  assert.equal((await activeAudio("preview"))[0].model, model);
  await value("select rollback_openai_workload_configuration_revision_v1('preview',$1,$2,$3,$4)",
    [workload, original.active_revision_id, actor, version]);
  assert.deepEqual(await activeAudio("preview"), []);
  assert.equal((await unit()).active_revision_id, original.active_revision_id);

  console.log(`D15-E PostgreSQL ${pg}: migration, ACL, legacy catalogue and candidate, proof, activation, environment and rollback passed.`);
} catch (error) {
  console.error({ code: error.code, message: error.message, detail: error.detail, where: error.where });
  process.exitCode = 1;
} finally {
  await db.close();
}

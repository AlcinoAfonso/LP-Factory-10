import assert from "node:assert/strict";
import test from "node:test";
import preflight from "./agents-preview-preflight.js";

const { checkD23aPreview, d23aModel } = preflight;

const preview = {
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "codex-app/d23a-agents-api-preview",
  OPENAI_API_KEY: "fixture-only",
};

test("consulta a OpenAI somente na branch de Preview autorizada", async () => {
  const fail = () => assert.fail("não deve consultar a OpenAI");
  for (const env of [{ ...preview, VERCEL_ENV: "production" }, { ...preview, VERCEL_GIT_COMMIT_REF: "outra" }]) {
    assert.equal(await checkD23aPreview(env, fail), "preview_disabled");
  }
  assert.equal(await checkD23aPreview({ ...preview, OPENAI_API_KEY: undefined }, fail), "credential_missing");
});

test("bloqueia credencial recusada, projeto divergente e cabeçalho sem efeito", async () => {
  assert.equal(await checkD23aPreview(preview, async () => new Response(null, { status: 401 })), "dev_access_denied");
  assert.equal(await checkD23aPreview(preview, async () => Response.json({ id: d23aModel }, {
    headers: { "openai-project": "proj_outro" },
  })), "dev_not_verified");
  assert.equal(await checkD23aPreview(preview, async () => Response.json({ id: d23aModel })), "dev_not_verified");
});

test("confirma acesso com apenas leituras e rejeita falta de escopo da Agents API", async () => {
  for (const status of [200, 403]) {
    const requests = [];
    const result = await checkD23aPreview(preview, async (url, options) => {
      requests.push({ path: new URL(url).pathname, method: options.method, project: options.headers["OpenAI-Project"] });
      if (requests.length === 1) return Response.json({ id: d23aModel });
      return new Response(null, { status: requests.length === 2 ? 401 : status });
    });
    assert.equal(result, status === 200 ? "dev_agents_read_ok" : "agents_read_denied");
    assert.deepEqual(requests.map(({ path, method }) => [method, path]), [
      ["GET", "/v1/models/gpt-6.2-sol"], ["GET", "/v1/models/gpt-6.2-sol"], ["GET", "/v1/agents/sessions"],
    ]);
    assert.equal(requests[0].project, requests[2].project);
    assert.notEqual(requests[0].project, requests[1].project);
  }
});

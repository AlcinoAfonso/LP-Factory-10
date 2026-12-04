const branch = "codex-app/d23a-agents-api-preview";
const project = "proj_MdQ83s8tBDWVavs7VwTbRZCs";
const rejectedProject = "proj_00000000000000000000000000000000";

const d23aModel = "gpt-6.2-sol";
const d23aTestAccount = "6607a581-1f53-4282-bb17-8423e4963191";
const d23aV9Version = "87c6aceb-6fde-49ed-8463-bf716b824cac";
const d23aV9LandingPage = "c0698010-1c79-47de-a1b3-4b66a37b8a40";

function d23aPreviewEnabled(env = process.env) {
  return env.VERCEL_ENV === "preview" && env.VERCEL_GIT_COMMIT_REF === branch;
}

async function checkD23aPreview(env = process.env, request = fetch) {
  if (!d23aPreviewEnabled(env)) return "preview_disabled";
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) return "credential_missing";

  const get = (path, projectId) => request("https://api.openai.com/v1" + path, {
    method: "GET",
    headers: {
      Authorization: "Bearer " + key,
      "OpenAI-Project": projectId,
      "OpenAI-Beta": "agents=v1",
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });

  try {
    const modelPath = "/models/" + d23aModel;
    const model = await get(modelPath, project);
    const reportedProject = model.headers.get("openai-project");
    if (!model.ok) {
      await model.body?.cancel();
      return model.status === 401 || model.status === 403 ? "dev_access_denied" : "model_unavailable";
    }
    const identity = await model.json();
    if (identity.id !== d23aModel) return "model_unavailable";
    if (reportedProject && reportedProject !== project) return "dev_not_verified";

    // Test whether OpenAI actually applies the project header if no effective project was returned.
    if (!reportedProject) {
      const control = await get(modelPath, rejectedProject);
      await control.body?.cancel();
      if (![401, 403, 404].includes(control.status)) return "dev_not_verified";
    }

    const agents = await get("/agents/sessions?limit=1", project);
    const agentsProject = agents.headers.get("openai-project");
    await agents.body?.cancel();
    if (agentsProject && agentsProject !== project) return "dev_not_verified";
    return agents.ok ? "dev_agents_read_ok" : "agents_read_denied";
  } catch {
    return "provider_unreachable";
  }
}

module.exports = { checkD23aPreview, d23aModel, d23aPreviewEnabled, d23aTestAccount, d23aV9LandingPage, d23aV9Version };

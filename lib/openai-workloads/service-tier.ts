import type { OpenAiProductWorkloadId, OpenAiServiceTier } from "./contracts";

// E21.2 policy only; the model/effort catalog retains its existing authority.
export function listOpenAiServiceTiers(model: string, workload?: OpenAiProductWorkloadId): readonly OpenAiServiceTier[] {
  if (model === "gpt-6.2-sol" && (workload === "communication_base_agent" || workload === "landing_page_creative")) return ["default"];
  if (model === "gpt-6-luna") return ["default", "fast"];
  if (model === "gpt-6.1-sol" || model === "gpt-6-astra" || model === "gpt-6.2-astra") return ["default", "fast", "ultrafast"];
  if (model === "gpt-6.1-terra") return ["default", "fast"];
  return [];
}

export function isEligibleOpenAiServiceTier(model: string, value: unknown, workload?: OpenAiProductWorkloadId): value is OpenAiServiceTier {
  return listOpenAiServiceTiers(model, workload).includes(value as OpenAiServiceTier);
}

export function isValidOpenAiServiceTierSnapshot(model: string, value: unknown, workload?: OpenAiProductWorkloadId): boolean {
  return (value == null && workload !== "communication_base_agent" && workload !== "landing_page_creative") || isEligibleOpenAiServiceTier(model, value, workload);
}

export function normalizeOpenAiAppliedServiceTier(value: unknown): string | null {
  return typeof value === "string" && ["default", "fast", "priority", "ultrafast", "auto", "flex", "scale"].includes(value)
    ? value : null;
}

export function openAiServiceTierWasApplied(requested: OpenAiServiceTier, applied: unknown): boolean {
  return applied === requested || (requested === "fast" && applied === "priority");
}

export function openAiServiceTierLabel(value: OpenAiServiceTier | null | undefined): string {
  return value === "default" ? "Standard" : value === "fast" ? "Fast" : value === "ultrafast" ? "Ultrafast" : "Legado — sem nível explícito";
}

// A dated provider snapshot is compatible with its requested model alias.
export function openAiResponseMatchesConfiguration(
  configuration: { model: string; reasoningEffort: string; serviceTier?: OpenAiServiceTier | null },
  response: { model?: unknown; reasoning?: unknown; service_tier?: unknown } | null,
): boolean {
  if (configuration.serviceTier != null && !openAiServiceTierWasApplied(configuration.serviceTier, response?.service_tier)) return false;
  if (typeof response?.model === "string" && response.model !== configuration.model &&
    !(response.model.startsWith(configuration.model + "-") &&
      /^\d{4}-\d{2}-\d{2}$/.test(response.model.slice(configuration.model.length + 1)))) return false;
  const reasoning = response?.reasoning;
  return !reasoning || typeof reasoning !== "object" || !("effort" in reasoning) ||
    reasoning.effort === configuration.reasoningEffort;
}

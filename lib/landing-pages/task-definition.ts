import { z } from "zod";

export const funnelStages = {
  top: "Topo — Atrair pessoas e despertar interesse.",
  middle: "Meio — Apresentar soluções e construir confiança.",
  bottom: "Fundo — Estimular a decisão de compra ou contratação.",
  delegate: "Não sei — Deixar o especialista decidir.",
} as const;

const delegate = "Deixar o especialista decidir";

export const promotions = {
  business: "Meu negócio de forma geral",
  existing_offers: "Uma ou mais ofertas específicas da Base de Comunicação",
  new_offer: "Uma nova oferta ou campanha",
  delegate,
} as const;

export const audiences = {
  existing: "O público já definido na Base de Comunicação",
  segment: "Um segmento específico desse público",
  new_audience: "Um novo público",
  delegate,
} as const;

export const visitorActions = {
  learn_business: "Conhecer o negócio",
  view_content: "Acessar conteúdo",
  subscribe: "Cadastrar-se para receber informações",
  request_information: "Solicitar informações",
  whatsapp: "Conversar pelo WhatsApp",
  learn_solution: "Conhecer uma solução",
  book_assessment: "Agendar uma avaliação",
  request_quote: "Solicitar orçamento",
  book_service: "Agendar atendimento",
  buy: "Comprar",
  hire: "Contratar",
  other: "Outra ação",
  delegate,
} as const;

export const trafficSources = {
  google_ads: "Google Ads",
  instagram: "Instagram",
  facebook: "Facebook",
  tiktok: "TikTok",
  organic_search: "Pesquisa orgânica",
  whatsapp: "WhatsApp",
  email: "E-mail",
  multiple: "Múltiplos canais",
  other: "Outra origem",
} as const;

const priorityActions = {
  top: ["learn_business", "view_content", "subscribe"],
  middle: ["request_information", "whatsapp", "learn_solution", "book_assessment"],
  bottom: ["request_quote", "book_service", "buy", "hire"],
  delegate: [],
  "": [],
} as const satisfies Record<keyof typeof funnelStages | "", readonly (keyof typeof visitorActions)[]>;

export function orderVisitorActions(stage: keyof typeof priorityActions) {
  const priority: readonly (keyof typeof visitorActions)[] = priorityActions[stage];
  const alternatives = (Object.keys(visitorActions) as (keyof typeof visitorActions)[])
    .filter((action) => !priority.includes(action));
  return { priority, alternatives };
}

export const promotionDetails = {
  existing_offers: "Quais ofertas da Base de Comunicação?",
  new_offer: "Qual nova oferta ou campanha?",
} as const;

export const audienceDetails = {
  segment: "Qual segmento desse público?",
  new_audience: "Qual novo público?",
} as const;

export const managementNameSchema = z.string().trim().min(1).refine((name) => !name.includes("\0"));
const optionalText = z.string().trim().refine((value) => !value.includes("\0")).optional();
const requiredDetail = z.object({ detail: managementNameSchema });
const trafficSourceSchema = z.discriminatedUnion("choice", [
  z.object({ choice: z.enum(["google_ads", "instagram", "facebook", "tiktok", "organic_search", "whatsapp", "email"]) }),
  z.object({ choice: z.enum(["multiple", "other"]), detail: managementNameSchema.max(200).optional() }),
]);
export const landingPageTasksSchema = z.object({
  funnelStage: z.enum(Object.keys(funnelStages) as (keyof typeof funnelStages)[]),
  promotion: z.discriminatedUnion("choice", [
    z.object({ choice: z.enum(["business", "delegate"]) }),
    requiredDetail.extend({ choice: z.enum(["existing_offers", "new_offer"]) }),
  ]),
  audience: z.discriminatedUnion("choice", [
    z.object({ choice: z.enum(["existing", "delegate"]) }),
    requiredDetail.extend({ choice: z.enum(["segment", "new_audience"]) }),
  ]),
  visitorAction: z.discriminatedUnion("choice", [
    z.object({ choice: z.enum(Object.keys(visitorActions) as (keyof typeof visitorActions)[]).exclude(["other"]) }),
    requiredDetail.extend({ choice: z.literal("other") }),
  ]),
  trafficSource: trafficSourceSchema.optional(),
  additionalInstructions: optionalText,
});

export type LandingPageTasks = z.infer<typeof landingPageTasksSchema>;
export const creationBriefSchema = z.object({
  tasks: landingPageTasksSchema,
  officialNiche: z.object({ description: z.string().min(1), revision: z.string().min(1) }),
});

export function parseTaskDefinition(form: FormData) {
  const trafficSource = form.get("trafficSource");
  const trafficDetail = form.get("trafficSourceDetail");
  return z.object({ id: z.uuid(), name: managementNameSchema, tasks: landingPageTasksSchema }).safeParse({
    id: form.get("landingPageId"),
    name: form.get("name"),
    tasks: {
      funnelStage: form.get("funnelStage"),
      promotion: { choice: form.get("promotion"), detail: form.get("promotionDetail") },
      audience: { choice: form.get("audience"), detail: form.get("audienceDetail") },
      visitorAction: { choice: form.get("visitorAction"), detail: form.get("visitorActionDetail") },
      ...(trafficSource && { trafficSource: {
        choice: trafficSource, detail: typeof trafficDetail === "string" ? trafficDetail.trim() || undefined : trafficDetail ?? undefined,
      } }),
      additionalInstructions: form.get("additionalInstructions") || undefined,
    },
  });
}

export function suggestManagementName(
  business: string, stage: keyof typeof funnelStages | "", action: keyof typeof visitorActions | "",
) {
  const suffix = action && action !== "other" && action !== "delegate"
    ? visitorActions[action]
    : stage && stage !== "delegate" ? funnelStages[stage].split(" — ")[0] + " do funil" : "Landing Page";
  return business ? `${business} — ${suffix}` : suffix;
}

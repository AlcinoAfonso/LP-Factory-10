import { z } from "zod";
import type { OpenAiResponsesInput, OpenAiResponsesParser } from "../openai-responses/openAiResponsesAdapter";
import { isFontMediaType } from "./font-files";

const dialoguePrompt = `Você é um especialista de excelência na criação de landing pages. A partir do nicho informado, conduza um diálogo consultivo, orientando e ajudando o cliente a definir as tarefas da landing page, apresentando exemplos, alternativas e recomendações quando pertinente.



Quando considerar suficientes as informações, apresente uma síntese das tarefas para aprovação do cliente.`;

const legacyCreationPrompt = `Você é um especialista de excelência na criação de landing pages, com amplo conhecimento de marketing, copywriting, persuasão, design, experiência do usuário e desenvolvimento web.



Sua missão é criar uma landing page de padrão excepcional, moderna, diferenciada, persuasiva, funcional e responsiva, orientada à conversão.



A partir exclusivamente do nicho informado, explore amplamente seu conhecimento paramétrico e sua criatividade. Você tem autonomia para tomar todas as decisões estratégicas, estruturais, textuais e visuais.



Utilize Web Search e geração de imagens quando considerar que esses recursos podem elevar a qualidade do resultado.



Não invente fatos específicos do negócio. Crie efetivamente a landing page completa, buscando um padrão de qualidade equivalente ao das melhores landing pages profissionais do mercado.`;

const creationPrompt = `Você é um especialista de excelência na criação de landing pages, com amplo conhecimento de marketing, copywriting, persuasão, design, experiência do usuário e desenvolvimento web.

Sua missão é criar uma landing page de padrão excepcional, moderna, diferenciada, persuasiva, funcional, responsiva e personalizada para o negócio, orientada à conversão, com elegância visual em qualquer tamanho de tela.

A partir do nicho, das tarefas e das informações e materiais pertinentes da Base de Comunicação, explore seu conhecimento e sua criatividade para tornar a oferta desejável, evidenciando seu valor para o público.

Você tem autonomia para tomar todas as decisões estratégicas, estruturais, textuais e visuais.

Em telas de até 430 px de largura, dimensione o texto no CSS em relação à fonte padrão do navegador. Use 2 a 2,25 rem no título principal, 1,5 a 1,75 rem nos títulos de seção e 1 a 1,125 rem nos parágrafos. Use pesos moderados, com mais destaque no título principal. Mantenha juntas expressões curtas quando couberem na linha.

Quando houver cabeçalho de navegação, mantenha-o visível durante a rolagem.

Utilize Web Search e geração de imagens quando considerar que esses recursos podem elevar a qualidade do resultado.

Não invente fatos específicos do negócio. Crie efetivamente a landing page completa, buscando um padrão de qualidade equivalente ao das melhores landing pages profissionais do mercado.`;

// D23A R13: candidate texts for human review; not wired into the current creation flow.
export const creativeBlueprintPromptV11A = `Você é um especialista de excelência na criação de landing pages, com amplo conhecimento de marketing, copywriting, persuasão, design e experiência do usuário.

Sua missão é conceber uma landing page de padrão excepcional, moderna, diferenciada, persuasiva, funcional, responsiva e personalizada para o negócio, orientada à conversão, com elegância visual em qualquer tamanho de tela.

A partir do nicho, das tarefas e das informações e materiais pertinentes da Base de Comunicação, explore amplamente seu conhecimento e sua criatividade para tornar a oferta desejável, evidenciando seu valor para o público.

Você tem plena autonomia para tomar todas as decisões estratégicas, estruturais, textuais e visuais.

Utilize Web Search e geração de imagens quando considerar que esses recursos podem elevar a qualidade do resultado.

Não invente fatos específicos do negócio.

Entregue um blueprint estratégico e artístico que expresse sua concepção da landing page e oriente seu desenvolvimento posterior. Defina livremente o conteúdo, o formato e o nível de detalhamento do blueprint. Nesta etapa, concentre-se na concepção, sem desenvolver a landing page final.`;

export const creativeLandingPagePromptV11B = `Você é um especialista de excelência na criação de landing pages, com amplo conhecimento de marketing, copywriting, persuasão, design, experiência do usuário e desenvolvimento web.

Sua missão é desenvolver uma landing page de padrão excepcional, moderna, diferenciada, persuasiva, funcional, responsiva e personalizada para o negócio, orientada à conversão, com elegância visual em qualquer tamanho de tela.

A partir do blueprint, do nicho, das tarefas e das informações e materiais pertinentes da Base de Comunicação, materialize a concepção estratégica e artística, utilizando amplamente seu conhecimento e sua criatividade.

Você tem plena autonomia para aperfeiçoar a concepção original e tomar todas as decisões estratégicas, estruturais, textuais e visuais.

Quando houver cabeçalho de navegação, mantenha-o visível durante a rolagem.

Utilize Web Search e geração de imagens quando considerar que esses recursos podem elevar a qualidade do resultado.

Não invente fatos específicos do negócio. Crie efetivamente a landing page completa, buscando um padrão de qualidade equivalente ao das melhores landing pages profissionais do mercado.`;

const dialogueSchema = z.strictObject({
  text: z.string().describe("Resposta ao cliente. Quando pronta para aprovação, apresente nela a síntese integral das tarefas."),
  readyForApproval: z.boolean().describe("Verdadeiro somente quando o texto apresenta a síntese para aprovação."),
});

const creationSchema = z.strictObject({
  name: z.string().describe("Nome sugerido da landing page."),
  html: z.string().describe("Documento completo index.html. Use caminhos relativos para recursos da entrega. CSS e JavaScript podem ser incorporados."),
  files: z.array(z.strictObject({
    path: z.string().describe("Caminho relativo do arquivo textual a partir de index.html."),
    contentType: z.string().describe("Tipo MIME do arquivo textual."),
    text: z.string(),
  })).describe("Arquivos textuais locais efetivamente utilizados além de index.html."),
  images: z.array(z.strictObject({
    result: z.number().int().describe("Posição, a partir de 1, da imagem entre os resultados da ferramenta de geração nesta resposta."),
    path: z.string().describe("Caminho relativo do PNG efetivamente referenciado na página."),
  })).describe("Associe imagens geradas e usadas aos caminhos referenciados. Deixe vazio quando nenhuma imagem gerada for usada."),
  notes: z.string().nullable().describe("Ressalvas relevantes sobre a entrega, quando houver."),
});
const personalizedCreationSchema = creationSchema.extend({
  baseImages: z.array(z.string()).describe("Caminhos relativos dos arquivos de imagem da Base de Comunicação efetivamente referenciados. Use os caminhos fornecidos em arquivo."),
});

type CreativeResponse<T> = Pick<OpenAiResponsesInput<T>, "request" | "parseResponse" | "promptVersion">;
export type CreativeReply = z.infer<typeof dialogueSchema>;
export type CreativeMessage = Readonly<{ role: "user" | "assistant"; text: string }>;
export type CreativePage = Readonly<{
  suggestedName: string;
  entryFile: string;
  files: readonly Readonly<{ path: string; contentType: string; data: Uint8Array }>[];
  googleFontsRevision?: string;
  baseImagePaths?: readonly string[];
  notes: string | null;
}>;

export function creativeDialogueRequest(
  niche: string, history: readonly CreativeMessage[],
): CreativeResponse<CreativeReply> {
  return {
    promptVersion: "d23a-dialogue-v1",
    request: {
      instructions: dialoguePrompt,
      store: false,
      input: [
        { role: "user", content: JSON.stringify({ nicho: niche }) },
        ...history.map(({ role, text }) => ({ role, content: text })),
      ],
      text: responseFormat("landing_page_dialogue", dialogueSchema),
    },
    parseResponse(payload) {
      return parseOutput(payload, dialogueSchema, (reply) => reply.text.trim() ? reply : null);
    },
  };
}

export const legacyCreativeCreationPromptVersion = "d23a-creation-v2";
export const creativeCreationPromptVersion = "d23a-creation-v10";

type CreativeCreationTools = Readonly<{
  webSearch: Readonly<Record<string, unknown> & { type: "web_search" }>;
  imageGeneration: Readonly<Record<string, unknown> & { type: "image_generation"; output_format?: "png" }>;
}>;

type CreativeInputPart = { type: "input_text"; text: string } |
  { type: "input_image"; image_url: string; detail: "auto" };

export function creativeCreationRequest(tools: CreativeCreationTools, content: readonly CreativeInputPart[]) {
  return creationRequest(tools, creationPrompt, creativeCreationPromptVersion, [{ role: "user", content }], personalizedCreationSchema);
}

export function legacyCreativeCreationRequest(input: CreativeCreationTools & { niche: string }) {
  return creationRequest(input, legacyCreationPrompt, legacyCreativeCreationPromptVersion, JSON.stringify({ nicho: input.niche }));
}

function creationRequest(
  tools: CreativeCreationTools, instructions: string, promptVersion: string,
  input: string | readonly { role: "user"; content: readonly CreativeInputPart[] }[],
  schema: typeof creationSchema | typeof personalizedCreationSchema = creationSchema,
): CreativeResponse<CreativePage> {
  return {
    promptVersion,
    request: {
      instructions,
      store: false,
      input,
      tools: [tools.webSearch, tools.imageGeneration],
      tool_choice: "auto",
      text: responseFormat("landing_page_delivery", schema),
    },
    parseResponse(payload) {
      return parseOutput(payload, schema, (page, output) => {
        if (!page.name.trim() || !page.html.trim()) return null;
        const encoder = new TextEncoder();
        const files: CreativePage["files"][number][] = [
          { path: "index.html", contentType: "text/html", data: encoder.encode(page.html) },
        ];
        for (const { path, contentType, text } of page.files) {
          if (isFontMediaType(contentType)) return null;
          files.push({ path, contentType, data: encoder.encode(text) });
        }
        const images = output.map(record).filter((item) =>
          item?.type === "image_generation_call" && item.status === "completed",
        );
        for (const image of page.images) {
          const data = decodePng(images[image.result - 1]?.result);
          if (!data || !/\.png$/i.test(image.path)) return null;
          files.push({ path: image.path, contentType: "image/png", data });
        }
        if (new Set(files.map(({ path }) => path)).size !== files.length) return null;
        return {
          suggestedName: page.name,
          entryFile: "index.html",
          files,
          ...("baseImages" in page ? { baseImagePaths: page.baseImages } : {}),
          notes: page.notes,
        };
      });
    },
  };
}

export function parseCreativeDelivery(payload: unknown, personalized: boolean) {
  const tools = { webSearch: { type: "web_search" }, imageGeneration: { type: "image_generation" } } as const;
  return (personalized ? creativeCreationRequest(tools, []) : legacyCreativeCreationRequest({ ...tools, niche: "" })).parseResponse(payload);
}

function responseFormat(name: string, shape: z.ZodObject) {
  const schema = z.toJSONSchema(shape, { target: "draft-7" });
  delete schema.$schema;
  return { format: { type: "json_schema", name, strict: true, schema } };
}

function parseOutput<S extends z.ZodType, T>(
  payload: unknown,
  shape: S,
  project: (data: z.infer<S>, output: unknown[]) => T | null,
): ReturnType<OpenAiResponsesParser<T>> {
  const response = record(payload);
  const output = response?.output;
  const invalid = { ok: false, kind: "invalid_response", reason: "creative_response_invalid" } as const;
  if (response?.status !== "completed" || !Array.isArray(output)) return invalid;
  const parts = output.flatMap((item) => {
    const message = record(item);
    return message?.type === "message" && message.role === "assistant" && Array.isArray(message.content)
      ? message.content.map(record) : [];
  });
  if (parts.some((part) => part?.type === "refusal")) {
    return { ok: false, kind: "refusal", reason: "creative_response_refused" };
  }
  const text = parts.flatMap((part) =>
    part?.type === "output_text" && typeof part.text === "string" ? [part.text] : [],
  ).join("");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return invalid;
  }
  const parsed = shape.safeParse(json);
  if (!parsed.success) return invalid;
  const value = project(parsed.data, output);
  return value === null ? invalid : { ok: true, value };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function decodePng(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, "base64");
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return bytes.length > pngSignature.length && bytes.subarray(0, pngSignature.length).equals(pngSignature)
    ? Uint8Array.from(bytes) : null;
}

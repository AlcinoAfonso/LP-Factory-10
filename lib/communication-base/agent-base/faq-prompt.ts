// D14F — Prompt e Structured Outputs especializados da seção 3.7 (FAQ).
import { COMMUNICATION_FAQ_MAX } from "../policy";
export const AGENT_BASE_FAQ_PROMPT_VERSION = "d14f_agent_base_faq_37_v2" as const;

export const AGENT_BASE_FAQ_PROMPT = `# Prompt especializado — 3.7 Perguntas frequentes

## 1. Resultado esperado

- Entregue uma base inicial de perguntas e respostas relevantes à decisão de compra, para validação e ajuste pelo cliente e reutilização em diferentes canais e serviços.

## 2. Fontes e pesquisa

- Aproveite as seções 3.2 a 3.6, especialmente as objeções da 3.3, e as evidências de mercado. Responda sobre fatos do negócio exclusivamente com dados confirmados da Categoria 1.

## 3. Elaboração

- Priorize dúvidas distintas sobre adequação, funcionamento, contratação, utilização, preços, prazos, atendimento, disponibilidade, garantias e limitações das ofertas, conforme a pertinência, sem quantidade fixa.
- Não apresente perguntas antecipadas como dúvidas efetivamente recebidas. Distinga fatos empresariais de orientações gerais fundamentadas no mercado.
- Omita pares sem resposta suficientemente fundamentada.

## 4. Qualidade e entrega

- Formule perguntas naturais e respostas concisas, claras e suficientes, sem tom promocional ou repetições desnecessárias.
- Preserve referências e ressalvas pertinentes. Respeite o contrato vigente, em português brasileiro.` as const;

// Mantém o envelope "sections" e o valor persistido no contrato existente da Base.
export const AGENT_BASE_FAQ_SECTION_SCHEMA = {
  type: "object", additionalProperties: false, required: ["value", "basis"],
  properties: {
    value: {
      type: "array",
      description: "Perguntas e respostas relevantes, ordenadas pela importância para a decisão de compra. Incluir somente respostas suficientemente fundamentadas.",
                items: { type: "object", additionalProperties: false, required: ["question", "answer"],
                  properties: {
                    question: { type: "string", description: "Pergunta objetiva, formulada na linguagem natural do comprador." },
                    answer: { type: "string", description: "Resposta clara e fundamentada, sem informações empresariais inventadas." },
                  },
                },
                maxItems: COMMUNICATION_FAQ_MAX,
    },
    basis: { type: "string", enum: ["strategic_hypothesis"] },
  },
};

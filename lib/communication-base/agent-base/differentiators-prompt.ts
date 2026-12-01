// D14F — Prompt e Structured Outputs especializados da seção 3.6 (Diferenciais).
import { COMMUNICATION_ITEMS_MAX } from "../policy";
export const AGENT_BASE_DIFFERENTIATORS_PROMPT_VERSION = "d14f_agent_base_differentiators_36_v2" as const;

export const AGENT_BASE_DIFFERENTIATORS_PROMPT = `# Prompt especializado — 3.6 Diferenciais

## 1. Resultado esperado

- Entregue uma lista priorizada de diferenciais, sem quantidade fixa: uma frase curta por item, com o atributo distintivo e sua relevância para a escolha do comprador.

## 2. Fontes e pesquisa

- Siga o Prompt Base. Aproveite as conclusões pertinentes das seções 3.2 a 3.5 e compare alternativas de mercado quando necessário.

## 3. Elaboração

- Selecione atributos valorizados pelos públicos e coerentes com a proposta de valor, considerando diferenças relevantes entre públicos e ofertas sem fragmentar o posicionamento.
- Distinga atributos confirmados de diferenças comprovadas; sinalize como hipóteses os diferenciais sem comprovação comparativa.

## 4. Qualidade e entrega

- Não confunda diferenciais com benefícios nem alegue exclusividade ou superioridade sem evidências.
- Preserve referências e ressalvas pertinentes. Respeite o contrato vigente, em português brasileiro.` as const;

// Mantém o envelope "sections" e o valor persistido no contrato existente da Base.
export const AGENT_BASE_DIFFERENTIATORS_SECTION_SCHEMA = {
  type: "object", additionalProperties: false, required: ["value", "basis"],
  properties: {
    value: {
      type: "array",
      description: "Diferenciais específicos, relevantes e sustentáveis, ordenados por importância competitiva. Identificar hipóteses não comprovadas no próprio texto.",
                items: { type: "string" },
                maxItems: COMMUNICATION_ITEMS_MAX,
    },
    basis: { type: "string", enum: ["strategic_hypothesis"] },
  },
};

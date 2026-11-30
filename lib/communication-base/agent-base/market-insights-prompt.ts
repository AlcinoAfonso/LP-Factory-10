// D14F — Prompt especializado 3.3 (Dores, desejos, crenças e objeções), aprovado para integração futura.
// Não altera a geração nem os testes experimentais existentes.
import { COMMUNICATION_ITEMS_MAX } from "../policy";
export const AGENT_BASE_MARKET_INSIGHTS_PROMPT_VERSION = "d14f_agent_base_market_insights_33_v2" as const;

export const AGENT_BASE_MARKET_INSIGHTS_PROMPT = `# Prompt especializado — 3.3 Dores, desejos, crenças e objeções

## 1. Resultado esperado

- Entregue uma lista concisa das principais dores, desejos, crenças e objeções dos potenciais compradores, específicas para o negócio e relevantes à decisão de compra.

## 2. Fontes e pesquisa

- Considere especialmente os públicos identificados na seção 3.2, seguindo as orientações do Prompt Base.

## 3. Elaboração

- Priorize descobertas distintas e relevantes, sem quantidade fixa. Identifique a categoria e, quando pertinente, o público associado.
- Preserve a perspectiva do comprador, sem antecipar o conteúdo das demais seções.

## 4. Qualidade e entrega

- Uma frase curta e direta por item, acrescentando somente detalhes indispensáveis.
- Preserve referências e ressalvas pertinentes, sem explicações sobre a pesquisa. Sinalize lacunas separadamente, quando houver campo apropriado.
- Respeite o contrato de saída vigente, em português brasileiro.` as const;

// Saída específica da seção; a integração compõe o invólucro "sections".
export const AGENT_BASE_MARKET_INSIGHTS_SECTION_SCHEMA = {
  type: "object", additionalProperties: false, required: ["value", "basis"],
  properties: {
    value: {
      type: "array",
      description: "Descobertas distintas sobre dores, desejos, crenças e objeções dos compradores; indicar público quando relevante, sem impor quantidades por categoria.",
      items: { type: "string" },
      maxItems: COMMUNICATION_ITEMS_MAX,
    },
    basis: { type: "string", enum: ["strategic_hypothesis"] },
  },
};

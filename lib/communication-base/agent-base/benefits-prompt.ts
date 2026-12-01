// D14F — Prompt e Structured Outputs especializados da seção 3.5 (Benefícios).
import { COMMUNICATION_ITEMS_MAX } from "../policy";
export const AGENT_BASE_BENEFITS_PROMPT_VERSION = "d14f_agent_base_benefits_35_v2" as const;

export const AGENT_BASE_BENEFITS_PROMPT = `# Prompt especializado — 3.5 Benefícios

## 1. Resultado esperado

- Entregue uma lista priorizada de benefícios, sem quantidade fixa: uma frase curta por ganho distinto e relevante para o comprador.

## 2. Fontes e pesquisa

- Fundamente os benefícios nas ofertas confirmadas da Categoria 1, aproveitando as conclusões pertinentes das seções 3.2 a 3.4 e as evidências de mercado.

## 3. Elaboração

- Relacione as necessidades prioritárias às capacidades confirmadas das ofertas, considerando ganhos funcionais, práticos, econômicos e emocionais e diferenças relevantes entre públicos e ofertas.
- Distinga benefícios fundamentados de ganhos hipotéticos.

## 4. Qualidade e entrega

- Evite generalidades, redundâncias, garantias de resultado e quantificações sem evidências. Não confunda ganhos com atributos ou diferenciais nem repita a formulação da proposta de valor.
- Preserve referências e ressalvas pertinentes. Respeite o contrato vigente, em português brasileiro.` as const;

// Mantém o envelope "sections" e o valor persistido no contrato existente da Base.
export const AGENT_BASE_BENEFITS_SECTION_SCHEMA = {
  type: "object", additionalProperties: false, required: ["value", "basis"],
  properties: {
    value: {
      type: "array",
      description: "Benefícios distintos, específicos e relevantes para os compradores, ordenados por importância comercial.",
                items: { type: "string" },
                maxItems: COMMUNICATION_ITEMS_MAX,
    },
    basis: { type: "string", enum: ["strategic_hypothesis"] },
  },
};

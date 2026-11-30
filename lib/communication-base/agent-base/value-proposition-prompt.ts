// D14F — Prompt e contrato de saída especializados da seção 3.4 (Proposta de valor).
export const AGENT_BASE_VALUE_PROPOSITION_PROMPT_VERSION = "d14f_agent_base_value_proposition_34_v2" as const;

export const AGENT_BASE_VALUE_PROPOSITION_PROMPT = `# Prompt especializado — 3.4 Proposta de valor

## 1. Resultado esperado

- Entregue uma proposta de valor específica e convincente, preferencialmente em um parágrafo curto: para quem, qual necessidade, como a oferta a atende e que transformação possibilita.

## 2. Fontes e pesquisa

- Siga o Prompt Base; aproveite as seções 3.2 e 3.3 e as evidências de mercado.

## 3. Elaboração

- Priorize o valor percebido das ofertas disponíveis, preservando diferenças relevantes entre públicos e ofertas sem fragmentar o posicionamento. Destaque singularidade perante alternativas só quando fundamentada.

## 4. Qualidade e entrega

- Evite slogans, generalidades, promessas infundadas e listas de benefícios ou diferenciais.
- Preserve referências e ressalvas pertinentes. Respeite o contrato vigente, em português brasileiro.` as const;

// Integra o envelope "sections" já consumido pelo parser e pela Base, sem alterar seu formato persistido.
export const AGENT_BASE_VALUE_PROPOSITION_SECTION_SCHEMA = {
  type: "object", additionalProperties: false, required: ["value", "basis"],
  properties: {
    value: { type: "string", description: "Texto final da proposta de valor, pronto para leitura e edição na Base de Comunicação." },
    basis: { type: "string", enum: ["strategic_hypothesis"] },
  },
};

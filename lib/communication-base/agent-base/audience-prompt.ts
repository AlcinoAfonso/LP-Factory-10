// D14F — Prompt especializado 3.2 (Público e contexto), aprovado para integração futura.
// Não altera a geração nem os testes experimentais existentes.
export const AGENT_BASE_AUDIENCE_PROMPT_VERSION = "d14f_agent_base_audience_32_v2" as const;

export const AGENT_BASE_AUDIENCE_PROMPT = `# Prompt especializado — 3.2 Público e contexto

## 1. Resultado esperado

- Entregue os públicos com maior potencial de compra, preferencialmente em duas ou três frases por perfil: quem compra, em que contexto, o que precisa, o que o motiva e como decide.

## 2. Fontes e pesquisa

- Siga o Prompt Base. Distinga públicos informados pelo negócio de segmentos hipotéticos.

## 3. Elaboração

- Priorize a adequação às ofertas e o potencial comercial, sem quantidade fixa. Inclua critérios de escolha, decisores, influenciadores e aspectos geográficos ou setoriais relevantes.

## 4. Qualidade e entrega

- Evite personas fictícias, demografia arbitrária e generalizações. Reserve o detalhamento de dores, desejos, crenças e objeções à seção 3.3.
- Preserve referências e ressalvas pertinentes, sem relato de pesquisa. Indique lacunas em campo próprio, se houver.
- Respeite o contrato vigente, em português brasileiro.` as const;

// Typed contract for this section; the wrapper "sections" is built by the existing integration.
export const AGENT_BASE_AUDIENCE_SECTION_SCHEMA = {
  type: "object", additionalProperties: false, required: ["value", "basis"],
  properties: {
    value: { type: "string", description: "Análise estratégica dos públicos compradores potenciais, seus contextos e fatores de decisão; diferenciar públicos confirmados de segmentos hipotéticos." },
    basis: { type: "string", enum: ["strategic_hypothesis"] },
  },
};

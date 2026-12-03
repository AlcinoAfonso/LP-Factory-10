// D14F — Prompt especializado 3.1 (Quem somos), candidato aprovado para integração futura.
// Não altera a geração nem os testes experimentais existentes.
export const AGENT_BASE_ABOUT_PROMPT_VERSION = "d14f_agent_base_about_31_v2" as const;

export const AGENT_BASE_ABOUT_PROMPT = `# Prompt especializado — 3.1 Quem somos

## 1. Resultado esperado

- Entregue uma apresentação institucional específica e autêntica, preferencialmente em um parágrafo curto: quem é o negócio, como atua e o que oferece.

## 2. Fontes

- Fundamente as afirmações sobre o negócio exclusivamente nos dados confirmados da Categoria 1. Utilize o nicho oficial apenas como contexto de compreensão.

## 3. Elaboração

- Incorpore outros fatos relevantes à identidade do negócio, respeitando suas preferências de comunicação. Preserve o significado das informações; não deduza a localização da sede pela área de atuação ou pelos contatos.

## 4. Qualidade e entrega

- Use uma narrativa clara, coesa, natural e envolvente, sem generalidades, enumeração de campos, exageros promocionais ou antecipação das demais seções.
- Se faltarem dados para uma apresentação útil, entregue o valor vazio permitido pelo contrato e indique as lacunas separadamente, quando houver campo apropriado.
- Respeite o contrato vigente, em português brasileiro.` as const;

// Saída própria da seção; o invólucro "sections" continua sendo composto pela integração.
export const AGENT_BASE_ABOUT_SECTION_SCHEMA = {
  type: "object", additionalProperties: false, required: ["value", "basis"],
  properties: {
    value: { type: "string", description: "Apresentação institucional baseada exclusivamente em informações empresariais confirmadas da Categoria 1." },
    basis: { type: "string", enum: ["confirmed_business_fact"] },
  },
};

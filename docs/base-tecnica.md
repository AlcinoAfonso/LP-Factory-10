0. Introdução

0.1 Cabeçalho
- Documento: Base Técnica LP Factory 10
- Versão: v2.0.96
- Data: 17/10/2026

0.2 Contrato do documento (consulta)
- Regras técnicas duráveis; não mantém inventários, configuração externa ou histórico de casos.

0.2.1 TIPO_DO_DOCUMENTO
- TIPO_DO_DOCUMENTO: prescritivo

0.2.2 GUIA_DE_CONSULTA
- Consultar em runtime, SSR, acesso, segurança, adapters, imports, camadas e observabilidade.
- Fontes próprias: execução em `AGENTS.md`; plataformas/envs/secrets em `docs/platform-config.md`; banco em `docs/schema.md`; casos em `docs/roadmap.md`; visual em `docs/design-system.md`.

1. Identificação do Projeto
- LP Factory 10; repositório canônico `AlcinoAfonso/LP-Factory-10`.
- Consultar o GitHub real antes de assumir paths, branches, arquivos ou estrutura. Configuração externa em `docs/platform-config.md`.

2. Stack & Dependências

2.1 Framework
- Core: Next.js App Router, SSR/Server Components, React, TypeScript strict e Zod.
- Versões: `package.json` e `package-lock.json`; npm canônico com lockfile alinhado e versionado.
- Runtime Node.js; versão confirmada no ambiente real. Defaults do framework seguem 3.13.

2.2 Backend
- Supabase: PostgreSQL, Auth, Storage, RLS e PostgREST/Data API; configuração em `docs/platform-config.md`.
- Mutações 1:1 exigem `.maxAffected(1)`; validação JWT usa JWKS + `kid`.

2.3 UI
- Visual/componentes/tokens/estados: `docs/design-system.md`; aqui somente segurança, imports e boundaries.
- SULB é o vendor interno de Auth copiado do Supabase. Auth fora desse escopo exige exceção expressa nesta Base; alterações somente quando necessárias e conforme allowlist 6.4.

2.4 Configurações operacionais de Auth
- Redirect URLs, SMTP/Resend, sender e DNS: `docs/platform-config.md`.

2.5 Regras de Import (canônica)
- `@supabase/*` somente em adapters de domínio, `lib/supabase/*` e exceções SULB de 6.4.
- UI/client não consulta dados de domínio no Supabase. Auth/SULB usa wrappers de `lib/supabase/*`, salvo import direto expressamente autorizado em 6.4.
- Este bloco é normativo para imports; demais seções somente o referenciam.

3. Regras Técnicas Globais

3.1 Segurança
- Views expostas a usuário: `security_invoker = true`; tabelas sensíveis: RLS obrigatório.
- Dados sensíveis não podem ficar acessíveis no client. Cookie da última conta segue 5.1.2.

3.2 Fluxo de acesso a dados
- Fluxo: UI → Providers → Adapters → DB; imports Supabase seguem 2.5.

3.3 Estrutura canônica
- Domínio: `adapters/` para DB, `contracts.ts` público e `index.ts` para reexports; DB somente por adapters. Tipos canônicos de status seguem 6.3.

3.3.1 Vocabulário e topologia
- Camada: Core no root, `automations/` ou `services/` com deploy independente; `.github/workflows/` somente orquestra.
- Seção do Core: Account, Admin ou Partner Dashboard. Domínio transversal serve seções; `access` concentra acesso compartilhado.
- Boundary exige responsabilidade e massa de código próprias. Path canônico é a residência obrigatória de artefatos novos.

3.3.2 Classificação, boundaries e paths
- Antes de novo recorte: camada → seção/domínio → boundary → path → shared real ou falso shared.
- Confirmar paths no repositório; exceção existente não vira padrão.
- Componente dependente de action, estado ou boundary da rota nasce em `app/.../_components`; `components/features` exige compartilhamento real.
- Não antecipar boundary Partner nem manter seção/boundary de produto retirado sem consumidor.

3.3.3 Billing checkout
- Checkout server-side em `lib/billing-checkout/`; contratos/adapters no código e configuração externa em `docs/platform-config.md`.
- UI não acessa secrets nem cria sessão diretamente. Redirect não comprova pagamento; entitlement exige confirmação server-side pelo fluxo aprovado.

3.4 CI e validação
- Git, PR, autoridade de merge e validações: `AGENTS.md`; Preview quando houver impacto em runtime/UI.
- Checks de segurança falham fechado contra padrões proibidos no client; exceções server-side explícitas e mínimas no workflow canônico.
- Acesso/Auth valida fluxos afetados conforme `docs/automations.md` e READMEs locais. Workflows/configuração externa não são inventariados aqui.
- Runs, checks, commit statuses, logs, Job Summaries, artefatos, Previews e deployments históricos expiram e nunca são prova exclusiva de encerramento. Conclusão durável no PR/Git e nas fontes canônicas.
- Antes do merge, aplicar a seção 7.

3.4.1 Manutenção de dependências
- Manter package/lockfile alinhados e instalação reprodutível.
- Manutenção automática valida, bloqueia publicação se falhar gate crítico e commita somente mudança real; detalhes no workflow vigente.

3.4.2 Validação local e sandbox
- Rotina de validação, exceção documental e build no sandbox: `AGENTS.md`; scripts em `package.json`. Build aplicável é validado em CI/Vercel.

3.4.3 Automações e inspeções operacionais
- Automações isoladas em `automations/`; workflows somente orquestram.
- Catálogo/uso: `docs/automations.md` e README local; plataformas/secrets por nome: `docs/platform-config.md`.
- Inspeção de banco read-only, salvo mutação expressamente aprovada.

3.4.4 Migrations Supabase versionadas
- Runtime só depende de banco aplicado e validado no ambiente alvo.
- Schema muda por nova migration em `supabase/migrations/`, revisada e validada antes do apply remoto. Migration aplicada é imutável; correção/reversão incremental forward-only.
- SQL avulso só para inspeção read-only ou exceção expressa; SQL Editor fora do fluxo normal.
- Apply somente pelo workflow aprovado após merge autorizado; gates, versões, CLI, secrets e projeto em `docs/platform-config.md` e no workflow.
- Actions/CLIs mutáveis exigem referências controladas e revisão prévia.

3.5 Secrets & Variáveis
- Código server-side lê variáveis somente pelos nomes de `docs/platform-config.md`. Secrets nunca em chat, log, print, client bundle ou documento.
- Vazamento exige revogação e substituição imediatas. Flags, endpoints, projetos e escopos ficam na fonte operacional.

3.6 Tipos TypeScript
- Tipos canônicos de `lib/types/status.ts` não são redefinidos em outro módulo; ver 6.3. Adapters normalizam valores do DB.

3.7 Convenções
- TS: camelCase
- SQL: snake_case
- -1 = ilimitado para limites numéricos

3.8 Integração com o contrato de banco
- `docs/schema.md` governa objetos e comportamentos do banco. Mudança exige migration, atualização do Schema e revisão de views, functions, RPCs e adapters dependentes.
- Runtime não redefine nem presume contrato ausente do ambiente alvo.

3.8.1 Convenções transversais para novas tabelas

3.8.1.1 Chave primária
- Entidade: `id uuid primary key default gen_random_uuid()`
- Relação 1:1: FK como PK
- Vínculo puro N:N: PK composta

3.8.1.2 Relacionamentos
- Toda FK deve ser explícita
- Toda FK deve definir `ON DELETE` e `ON UPDATE`

3.8.1.3 Campos de domínio
- Campos como `status`, `type`, `scope`, `source_type`, `context_type` e equivalentes não nascem como texto solto sem contrato
- Quando a tabela tiver histórico operacional, deve haver decisão explícita sobre `created_at` e `updated_at`

3.8.1.4 Constraints e índices
- Toda unicidade relevante deve ser protegida no BD
- Índice só entra por motivo claro: FK relevante, unicidade, hierarquia ou consulta operacional prevista

3.8.1.5 Segurança e governança
- Toda tabela deve ter decisão explícita de segurança, acesso, auditoria e participação no Trigger Hub.
- Tabela exposta ao app, tenant, admin ou fluxo operacional deve nascer com RLS, policies e grants aplicáveis na mesma migration.
- Tabela interna pode omitir grants para `anon` e `authenticated` quando seu modelo de acesso estiver explícito.
- Grants e RLS/policies são controles independentes; nenhum substitui o outro.

3.9 Rate limit administrativo
- Não reutilizar contratos legados de tokens ou limites removidos.
- Nova política de limite deve ser definida no boundary administrativo responsável, com escopo, chave, janela, resposta e observabilidade explicitamente contratados.
- Ausência de política aprovada não autoriza fallback permissivo nem limite inventado no client.

3.10 Anti-Patterns
- Não hardcodar lógica de planos/limites. Demais proibições: imports/SULB em 2.5 e 6.4; views em 3.1; cookie em 5.1.2.

3.11 Capacidades comerciais e grants
- `lib/commercial-entitlements/` informa plano efetivo; `lib/commercial-capabilities/` resolve capacidades repo-only por API pública fail-closed, com registry interno.
- Medição e gate ficam no consumidor; plan_id, nome ou metadado legado isolados não liberam capacidade.
- get_feature, herança section → lp → account → plan → default e snapshot por conta não são contratos materializados. Grants/overrides/snapshots futuros exigem recorte aprovado e substituição explícita da fonte, sem resolver paralelo.

3.12 PostgREST e Data API
- Fixar search_path conforme Schema e usar aliases explícitos em consultas com múltiplas relações.
- Índice de busca textual exige consulta ativa e necessidade de desempenho justificada.
- HTTP 416/PGRST103 terminal encerra paginação por range e preserva itens carregados.
- Erro de domínio/conflito não usa código transacional que acione retry automático.

3.13 Compatibilidade do framework
- Aguardar APIs assíncronas de SSR/Server Components quando exigido: cookies, headers, params e searchParams.
- Sessão/cookie exigem rota dinâmica, sem cache compartilhado entre usuários.
- Preferir bundler/defaults nativos, incluindo Turbopack quando aplicável; evitar webpack customizado quando tsconfig resolver.
- Formulários/actions seguem APIs vigentes; versões e contratos exatos no código/dependências.

3.14 Padrão de Adapters
- DB via adapters coesos no boundary; legado fora do path pode permanecer por compatibilidade, sem expansão. Dividir quando houver múltiplas responsabilidades.
- Retornar DTO final, sem DBRow ou normalização na UI. Shape incompatível exige versão e migração explícitas.
- Colunas explícitas, ordem determinística e enums sem fallback silencioso. Paginação segue 3.12; deny difere de erro operacional.

3.14.1 Commercial entitlements
- Elegibilidade por API pública server-side de `lib/commercial-entitlements/`; entrada inválida, ausência, erro ou exceção falham fechado. UI não consulta Supabase diretamente.
- View/campos/estados no Schema e no código.

3.14.2 Admin commercial entitlements
- Mutação server-only no Admin, protegida por requirePlatformAdmin; concede, atualiza ou cancela, atualizando ativo quando aplicável e recusando conflito/duplicidade.
- Checkout/Stripe/webhook não contornam essa autoridade. Payloads e persistência no código/Schema.

3.14.3 Stripe webhook
- Processamento server-side em `lib/billing-checkout/`; validar assinatura e evento antes de persistir, com idempotência e retry seguro.
- Entitlement somente pelo evento aprovado no código. Configuração em `docs/platform-config.md`; persistência no Schema; sem payload bruto, cartão, secret ou PII sensível em logs/metadata.

3.14.5 Resolução de nicho e taxonomia
- `lib/onboarding/niche-resolution/` governa contratos, thresholds e schemas. Matching, confiança e persistência server-side; UI/actions/routes não chamam RPC nem duplicam decisões semânticas.
- Resolvedor complementar só usa IA quando determinístico insuficiente, com Structured Outputs e configuração operacional canônica. Não cria taxon/alias nem grava vínculo oficial; sugestão inferida exige confirmação humana e revalidação do candidato permitido com proveniência user_confirmed_ai.
- Resolução operacional difere do nicho oficial. A descrição exibida só se torna oficial após confirmação do usuário autorizado; manter um nicho vigente por conta, autoria, data e revisão. Mudança exige novo aceite, concorrência otimista e guarda de produto, inclusive rascunho. Vínculos taxonômicos legados permanecem como compatibilidade de persistência e dos consumidores existentes, sem sincronização inferida nem seleção de outro modo de identificação; contrato físico no Schema.
- Falha técnica permite retry/correção; ausência semântica legítima permite entendimento operacional confirmado, sem inventar taxon. Falha de persistência impede conclusão parcial.
- Logs não levam prompt, resposta, formulário, payload, aliases ou candidatos completos; domínio persiste somente contexto necessário sob limites/ACLs do Schema.
- Taxon nasce inativo; CRUD administrativo exige platform_admin, pai ativo e concorrência otimista. Atendimento não mantém taxons/aliases; sem gate factual E20. Conversa segue 3.14.6.

3.14.6 Pending Setup conversacional
- `lib/onboarding/pending-setup/` isola persistência; client e boundaries de acesso, perfil e taxonomia não a acessam diretamente.
- Conversa executável somente para conta pending_setup, membership ativa e owner autenticado. Após active, preservar transcript/vínculo sem chat executável. Exceção D14D: o mesmo agente atende conta ativa somente para definição/redefinição de nicho, com propósito próprio, membership/papel autorizados e confirmação determinística; não reabre nem escreve na conversa concluída.
- Histórico append-only por conta/usuário. Reservar versão/token antes dos efeitos; reautorizar na escrita; retomada idempotente sem duplicar entrada ou efeito.
- Novas conversas inicializam Diálogo e Summary sem backfill, cópia ou inferência histórica. O gate do Pending Setup suspende a IA e preserva contexto para retomada.
- Diálogo pertence à conta e atribui cada mensagem ao participante, instante e jornada; rascunho não submetido não é mensagem. Resumo é a síntese empresarial única da conta, compartilhável entre usuários autorizados sem misturar identidades e separado do estado do fluxo. Ambos são contexto subordinado às fontes oficiais, sem reconciliação retroativa obrigatória.
- O ditado no Pending Setup e no modal de nicho da Base usa captura nativa e devolve texto ao rascunho editável para envio manual. As Actions revalidam ator e Diálogo; o áudio é validado e descartado sem persistência. A voz depende do modelo opcional na revisão ativa de `pending_setup_conversation` e da admissão D10D. Sua ocorrência própria é atribuída à conta e ao workload, com vínculo ao Diálogo somente quando já existe. O custo usa evidência faturável e tarifa aplicável, com indisponibilidade explícita quando faltarem dados.
- Nas duas jornadas D15E, apresentar síntese breve após entendimento suficiente e só atualizar memória empresarial com aceite explícito. No Pending Setup, o WhatsApp opcional aparece após a confirmação empresarial salva, acima do botão existente de passagem comercial; se válido, é gravado atomicamente com a conclusão, sem IA. Omissão ou número incompleto não bloqueia a passagem; a correção de contato já enviado durante diálogos anteriores permanece suportada pelo claim legado. Diálogo e retomada preservados; aceite parcial ou abandono não antecipam memória empresarial. Nicho oficial exige aceite específico da proposta vigente. Hipóteses e fontes externas não viram fatos por inferência.
- Interpretar mensagem inteira sem repetir contexto antecipado. Nome preferido, nome contextual do negócio e nome público oficial são distintos; efeitos oficiais exigem validação determinística e confirmação competente.
- O núcleo consumido pelas duas jornadas usa Structured Outputs em foreground, com contexto autorizado desde o primeiro turno. Metadados inconsistentes não invalidam texto conversacional seguro. Web Search pontual usa tema genérico sem dados privados e apresenta fontes no chat. O aceite não aciona pesquisa.
- Confirmação semântica usa exatamente a descrição exibida e a revisão observada, sem exigir taxon_id; a operação determinística revalida ator, estado, concorrência e produto. Vínculo taxonômico legado exige categoria/hierarquia ativas, deduplicação e proteção do primário. Sem compreensão segura, preservar entendimento operacional e pendência, sem inventar nicho. Pesquisa não oficializa nicho nem altera Base ou Resumo por inferência.
- No Pending Setup, mensagem, estado, Resumo autorizado e efeito de confirmação são atômicos. Alteração externa impede sobrescrita/falso sucesso; descartar proposta obsoleta preserva contexto/histórico sem reavaliação ou reconfirmação automáticas.
- Pending Setup não escreve nem depende da Base. O consumidor D14D consulta Resumo, nicho oficial e projeção server-side dos dados confirmados pertinentes da Base, que prevalecem sobre interpretações antigas. Essa leitura revalida conta/membership/papel e independe de entitlement, sem alterar o acesso direto à Base. A escrita do Resumo compara o estado observado para evitar sobrescrita concorrente. Com aceite específico do nicho, a confirmação consome a proposta persistida e grava nicho oficial e classificação no Resumo atomicamente. Contexto não confirmado não altera nicho oficial ou Base.
- Comportamentos comerciais e requisitos de conclusão: `docs/roadmap.md` — E10.11–E10.12. Encerramento inconclusivo preserva pendência/contexto, não promove conta, não bloqueia retomada nem cria estado; sem contador/tempo fixo. Excesso ao contrato físico falha fechado, sem perda silenciosa para anunciar sucesso.
- Conclusão exige nicho textual confirmado, vínculo taxonômico legado com confirmação comprovada ou entendimento operacional confirmado; é transacional/idempotente e promove pending_setup → active sem entitlement. Atendimento não governa mudanças posteriores. Formulário E10.4 não é fallback; account_profiles histórico e card de nicho somente no consumidor active existente.

3.15 Conteúdo composicional de `commercial_activation`
- `lib/conversion-content/commercial-activation/` governa registry, schema, resolver e renderer. Composição define módulo, variante, ordem e obrigatoriedade; artefato não duplica essas decisões.
- Validação estrita server-side: sem HTML bruto, scripts, CSS, Tailwind ou nomes livres de componentes. IDs desconhecidos/duplicados ou combinações não registradas falham fechado.
- Obrigatória inválida/ausente invalida artefato; opcional inválida só pode ser omitida com log seguro. CTAs usam destino seguro aprovado; contratos executáveis no código/package.json.

3.15.1 Geração administrativa de draft de `commercial_activation`
- Geração Admin server-side com requirePlatformAdmin, Responses API/Structured Outputs e configuração operacional canônica; fluxo linear, sem Agents SDK, job, fila, agente ou IA no runtime público.
- Fontes somente aprovadas pelo código/Schema; planos são fonte parcial, sem autorizar garantias, condições, descontos, promoções ou promessas.
- Validar envelope/seções contra composição/registry antes de persistir draft. Publicação separada; proveniência relacional/contextual conforme contrato.
- Compensar falha parcial após criação para não aparentar conclusão; sem prompt integral, pesquisa bruta, payload sensível ou resposta completa em logs.

3.15.2 Parametrização raiz de `landing_page`
- `lib/conversion-content/landing-page/` mantém contrato raiz; consumir somente API pública de `lib/conversion-content/index.ts`, sem registry/schema interno.
- Versão, preset ou parâmetro desconhecidos falham fechado, sem fallback; saída imutável. Evolução preserva raiz → módulo → variante; APIs removidas não são reutilizadas.

3.15.4 Catálogo de entradas de `landing_page`
- Deprecada em 01/10/2026: catálogo factual retirado, sem consumidor ativo. Destino: `docs/roadmap.md` — E22.7; `docs/schema.md` — 1.35.

3.15.7 Preparação factual do taxon para `landing_page`
- Deprecada em 01/10/2026: preparação/avaliação factual retiradas. Destino: `docs/roadmap.md` — E22.7; `docs/schema.md` — 1.35.

3.15.8 Liberação factual administrativa de taxon
- Deprecada em 01/10/2026: liberação por cobertura factual retirada. Ativação no CRUD independente segue 3.14.5; retirada na E22.7 do roadmap.

3.15.9 Estado residual do antigo produto de `landing_page`
- Produto LP legado sem consumidor de conteúdo, escrita, revisão, reprodução, entrega de assets ou compatibilidade de catálogo. A guarda de redefinição de nicho pode consultar somente a existência de produto da conta, inclusive rascunho, sem reativar o produto.
- Resíduos físicos inertes no `docs/schema.md`; limpeza destrutiva de banco/dados/Storage exige recorte próprio.

3.15.10 Visualização privada de Landing Pages do D23
- O recebimento server-only confere a integridade do manifesto e dos vínculos estáticos sem montar a prévia. A versão é confirmada após a persistência dos originais. Uma falha de visualização permite recarregar a versão salva e preserva a entrega e seu histórico.
- A abertura da prévia e cada leitura de arquivo revalidam sessão, conta, elegibilidade, LP e versão. A leitura confere o caminho no manifesto e entrega os bytes do Storage em streaming, com resposta privada sem cache. O Dashboard busca apenas a entrada e os arquivos referenciados, com concorrência limitada e reuso por arquivo em cada abertura.
- O Dashboard entrega os recursos por uma porta dedicada ao iframe `srcdoc` sandboxed de origem opaca. O iframe cria URLs de Blob locais e fecha a porta antes de executar o conteúdo da LP. A CSP do documento externo bloqueia a navegação de rede do iframe interno. A CSP da prévia bloqueia fetch, subrecursos externos, formulários e popups. Links externos e embeds ficam inativos.
- A edição manual em Production, Preview e desenvolvimento local está disponível para membros autorizados de contas elegíveis. Usa uma segunda porta, limitada a seleção e alterações transitórias. Destinos declarativos são metadados inertes no template autorizado de edição. Ao trocar imagem, o Dashboard revalida acesso de edição à versão e o vínculo da imagem privada confirmada no acervo, e envia somente os bytes da escolha ao iframe. O visualizador comum mantém seu fluxo.
- Ao salvar a edição manual, o Dashboard confirma o rascunho pela porta de edição. A prévia recusa alterações em textos que o JavaScript autoral reescreveu, inclusive com o valor original. O servidor revalida o autor e a versão de origem, materializa mudanças tipadas sobre o HTML original e recusa alvos sem correspondência estática. As imagens do acervo são revalidadas pelo digest e copiadas para os arquivos privados da nova versão. O append e a auditoria vigentes registram a origem manual e reconhecem o reenvio da mesma tentativa. Falhas mantêm o rascunho, e o sucesso abre a versão registrada.
- A prévia preserva HTML/CSS/JS incorporados ou associados, âncoras, referências estáticas locais e arquivos embutidos. A fidelidade de referências dinâmicas e mídias externas depende da avaliação com a primeira entrega real. A prova hospedada de upload/download permanece obrigatória antes da integração efetiva do Agente LP na Etapa 4.
- No recebimento da entrega criativa, links e imports de CSS do Google Fonts com família, estilo normal/itálico e peso são resolvidos para arquivos TTF originais e licenças SIL OFL 1.1 do repositório oficial na mesma revisão fixada. O HTML/CSS autoral é preservado. A versão guarda os originais, as licenças e a procedência com SHA-256. O manifesto assíncrono conserva a revisão na reentrega. A prévia resolve a referência para o CSS local e serve a fonte por Blob. Fontes empacotadas são verificadas por extensão, MIME, cabeçalho e arquivo de licença antes do salvamento.

**DC-12 — Exclusão assistida de foto**

1. Conformidade verifica o pedido e identifica a conta, o número interno do caso e o SHA-256 do arquivo exato. Inclui no inventário versões reencodadas conhecidas, páginas exportadas, cache e demais cópias sob gestão da LPF. Se houver retenção legal, registra o motivo, acesso restrito e prazo antes de definir o que deve ser eliminado.
2. O superadmin abre a conta no Admin e usa **Excluir foto → Conferir exclusão**. O inventário procura os mesmos bytes nos buckets privados da Base e das versões. Confirme que os dois buckets nunca tiveram histórico de objetos. Se houver cópias recuperáveis, trate as versões físicas antes da operação. Se o inventário detectar a imagem incorporada no código, suspenda a conclusão, remova a referência e os bytes desse arquivo na operação de hospedagem autorizada e confira de novo.
3. Revise o inventário e confirme a exclusão. A operação aguarda uma conta sem gravações de mídia em andamento, bloqueia a readmissão do arquivo pelo SHA-256, retira as referências da Base e remove os objetos pela Storage API. Na prévia privada, o endereço da imagem removida responde 410 e a página apresenta um pixel transparente. Uma nova versão criada a partir da antiga reaproveita o pixel. Se uma execução interrompida deixar um bloqueio, Operação confirma o término da execução antes de liberar o marcador e repetir a conferência. Marcadores internos ficam restritos ao armazenamento privado.
4. Depois da confirmação, abra a Base e o seletor, verifique a versão mais recente e uma antiga e salve uma nova versão a partir da antiga. Confira o endereço anterior com sessão nova, após a propagação da invalidação do cache. Registre o resultado no caso. Para páginas hospedadas fora da prévia D23, retire ou substitua a foto no host e verifique a URL pública e o cache. Impedir que restaurações de backup voltem a disponibilizar a foto faz parte do fechamento do caso.

3.15.11 Especialista Criativo — D23, Etapa 4
- A criação direta anterior registrava a identidade e a autorização no mesmo acionamento. As operações já admitidas permanecem acessíveis para consulta e recuperação, com a versão apresentada após o salvamento durável.
- `d23a-creation-v2` permanece associado ao contrato histórico de entrada apenas por nicho e à recuperação de respostas já admitidas. Conversas, tarefas e aprovações anteriores preservam seus contratos e a recuperação sem reenvio.
- E21 resolve o snapshot textual e de imagem do ambiente. D10D admite um único despacho por UUID de geração, na ocorrência da LP. A Responses API executa com `background: true`, janela padrão e `store: false`. O UUID opaco da geração permite correlacionar o desfecho após perda da confirmação inicial. Se a invocação de envio terminar sem confirmação, a retomada pode registrar a incerteza, sem reenvio e mantendo a aceitação de um webhook tardio. A geração aceita segue no provedor sem prazo imposto pela aplicação.
- O webhook assinado recupera a resposta pelo ID e confere reserva e ambiente. Persiste o manifesto e a evidência financeira sanitizada antes de finalizar. Revalida a conta, a elegibilidade e o vínculo de edição do autor registrado, independentemente de sessão, e reusa o recebimento privado com o mesmo UUID e os mesmos digests. A prévia é disponibilizada após confirmação da versão. A ocorrência só é fechada com desfecho definitivo e o terminal financeiro confirmado.
- Se a confirmação da RPC de fechamento exceder o prazo do recorder, a conclusão assíncrona confere `closed_at` da mesma ocorrência e instância no ledger antes de atualizar o indicador da aplicação. Sem fechamento confirmado, a recuperação segue pendente.
- O webhook retorna sucesso após confirmação durável. Durante trabalho pendente, a função pode continuar no mesmo limite do Vercel e o provedor pode reenviar o evento. Uma falha transitória de gravação permite repetir uma vez com os mesmos arquivos já recuperados. Na reentrega, a recuperação confere primeiro a versão e os originais já persistidos. Quando faltarem arquivos, recupera a resposta enquanto estiver retida. Indisponibilidade além dessa retenção pode deixar a entrega pendente e a ocorrência aberta.
- D23 Alternativa C: Criar Landing Page confirma tarefas e nome gerencial no formulário único. A ação revalida sessão, conta, papel de edição, elegibilidade e nicho oficial. O mesmo clique autoriza uma geração assíncrona pelos controles transversais vigentes. A ativação requer a migration da reserva de contexto. A identidade conserva nome editável e o detalhe permite acompanhar e recuperar a geração.
- A criação recebe nicho registrado, tarefas confirmadas e conteúdo estruturado disponível das três categorias da Base. Imagens privadas revisadas são lidas por conta, item e caminho e enviadas como `input_image`. Links externos preservam a referência da Base. A reserva anterior à admissão registra a versão do prompt e congela o texto, a revisão e os digests das imagens. A recuperação valida o snapshot quando presente, copia para o Storage da versão os originais privados selecionados e verifica os digests. A versão conserva as tarefas e o contexto congelados. Alterações de texto ou de identificador do prompt dispensam migration enquanto a estrutura do contexto permanece compatível.

3.16 Configuração e observabilidade de workloads OpenAI
- `lib/openai-workloads/` resolve configuração somente pela API pública, sem variáveis legadas de modelo ou registry interno no consumidor. Produto é textual; catálogo de modelos de imagem permanece independente.
- Boundary comum não transporta chamadas nem contém secrets, prompts, schemas funcionais, fallback ou persistência de domínio.
- Registry code-owned mantém identidade, modalidade, apresentação, vocabulário e baseline Development. Ambiente explícito; proveniência repo_catalog com revisão versionada ou supabase_operational com revisão decimal positiva.
- Em Preview/Production, a revisão ativa Supabase rege toda execução, sem cache, seleção alternativa ou fallback local; OPENAI_OPERATIONAL_CONFIG_ENABLED legado não substitui a ativa. Development mantém o baseline.
- Catálogo global governa pares exatos modelo/parâmetro tipado disponíveis, sem elegíveis hardcoded por workload; lifecycle por ambiente/workload governa candidata, revisão pendente, ativações e histórico. Estado físico/apply no Schema.
- Novo ID exige confirmação ao vivo pela OpenAI; erro/divergência bloqueia cadastro. Não infere efforts nem substitui prova operacional; variantes de caixa não criam escolhas e grafias históricas permanecem.
- Elegibilidade corrente somente em criação/edição, prova e promoção de candidata. Save/promoção revalidam sob locks ordenados; prova revalida imediatamente antes do transporte sem lock externo. Ativação pendente validada e rollback não consultam catálogo.
- Ativas, históricas e snapshots revalidam workload, origem, revisão, modalidade, ID técnico e parâmetro tipado, sem exigir disponibilidade atual ou lista estática.
- Leitura corrente limitada à allowlist vigente; workload retirado permanece inerte, sem compatibilizador por ID legado.
- Admin usa projeção pública imutável; reautoriza platform_admin antes de leitura privilegiada e em cada mutação; ator derivado no servidor. Paginação completa/ordenada conforme 3.12, sem projeção utilizável após falha/parcialidade. Nomes/recortes vêm da matriz pública code-owned.
- Candidata, prova, pendente, ativação e rollback são explícitos. Salvar e aplicar reúne uma confirmação humana, prova técnica antes da escrita e save → promote → activate pelas RPCs versionadas existentes; sucesso somente após ativação confirmada. Falha antes da ativação preserva a ativa; estados intermediários continuam sujeitos ao lifecycle, sem retry automático. Os controles separados permanecem disponíveis.
- Nível de serviço explícito exige elegibilidade pelo modelo exato e confirmação do nível devolvido pela API. Modelo, effort e nível de serviço passam por prova administrativa exclusivamente técnica; avaliação funcional dos agentes é separada e não bloqueia a candidata. Snapshots legados sem nível explícito permanecem sem backfill nem Standard inferido. Nível ativo explícito prevalece sobre o payload do consumidor e o padrão do projeto OpenAI.
- OPENAI_API_KEY server-only, restrita nessa gestão à validação explícita de identidade/prova autorizada. Nunca em client/form/read model/log. Falha, recusa ou metadado inseguro não promove nem descarta candidata.
- Cada tentativa registra modelo, esforço, revisão, níveis solicitado/aplicado e metadados técnicos seguros de resultado/falha, latência, IDs e usage; ausentes null. Divergência do nível explícito, modelo ou esforço devolvido falha como incompatibilidade, sem consumir a resposta como sucesso. Web Search admite contagens nullable, sem URLs/conteúdo. Sem prompt, resposta integral, negócio, PII, secrets ou cálculo monetário no evento comum.
- D23A/E21: `landing_page_creative` integra o grupo administrativo Agente LP, com revisão textual independente e `imageModel` especializado no mesmo snapshot; qualidade e dimensões da ferramenta são automáticas. A revisão ativa governa Preview/Production, inclusive o modelo de imagem; bootstrap não dispensa prova operacional e QA de imagem. O Especialista em Personalização mantém futura unidade técnica própria.
- `lib/openai-costs/` governa finanças separado dos workloads, que só fornecem identidade, configuração e usage públicos; sem provider administrativo, persistência ou preço no boundary comum.
- Ledger ativo separado do histórico congelado openai_lp_*. Consumidor declara contexto econômico e usa API pública do recorder, sem Supabase, rows financeiras ou pricing.
- Cada novo envio cobrável exige admissão durável confirmada. Após o processamento, a finalização financeira e o encerramento da ocorrência são tentativas com prazo finito, sem alterar o resultado funcional.
- O serviço solicita o encerramento usando a identidade da ocorrência quando comprova um desfecho definitivo. Diálogos retomáveis, falha isolada de seção, salvamento incerto e silêncio do cliente preservam a ausência de confirmação. O encerramento financeiro não comprova salvamento nem completude do custo.
- Execução, operação cobrável e retry têm IDs idempotentes distintos. Universo/conta/atribuição nunca por heurística; sem vínculo comprovável permanece não atribuído.
- Pricing code-owned, prospectivo e temporal: decimal exato; cobertura versionada com vigência e fontes oficiais em `lib/openai-costs/pricing.ts`, por modelo aplicado, modalidade, serviço aplicado e faixa de contexto. Snapshot preserva serviço solicitado/aplicado e componentes de entrada, leitura de cache, gravação por retenção (30 min/12 h), saída e Web Search sem dupla contagem; falta de evidência/tarifa torna a operação indisponível. Replay reutiliza snapshot encerrado, sem reprecificação/backfill. Categorias/unidades exatas no contrato de pricing.
- E21.2 consulta cobertura financeira antes da ativação como aviso informativo, sem alterar catálogo, prova, elegibilidade ou autoridade de ativação. Novo modelo/preço exige conferência oficial e incorporação controlada prospectiva; versão anterior e terminais permanecem preservados.
- Read model ativo por keyset mantém execução sem operação, retry, não atribuído e indisponível; cursor inválido/repetido/regressivo impede agregado parcial.
- /admin/custos-openai é superfície única sob demanda para platform_admin; action reautoriza e lê em paralelo oficial, ativo e histórico do mesmo período. Sem polling, cache periódico, job ou automação.
- Reconciliação global = oficial - ativo calculável - histórico congelado. Filtros de universo/conta/workload só alteram projeção ativa; total oficial e reconciliação permanecem globais.
- O subtotal ativo por modelo usa a mesma projeção filtrada e os valores do ledger. A identificação vem do modelo aplicado ou, em snapshots anteriores, do modelo usado no cálculo. Os custos sem identificação permanecem no subtotal correspondente e o histórico congelado fica separado.
- DTO financeiro somente sanitizado do contrato público; sem prompt, resposta integral, negócio, URL de fonte, PII, secret ou detalhe financeiro interno indevido. Histórico pagina integralmente; diagnóstico expõe só HTTP/código/tipo sanitizados.
- Oficial, controle ativo e histórico são fontes independentes. A reconciliação exige as três leituras. Gasto oficial sem evento histórico permanece na diferença, sem rateio.
- A consulta exata por ocorrência D10D independe do período e das três leituras agregadas. O detalhe soma os snapshots das operações admitidas uma vez e só apresenta total quando houver encerramento financeiro comprovado e todas as operações forem calculáveis. Diálogos com vínculo D10D mantêm a consulta por diálogo e informam os UUIDs das ocorrências para apuração individual.
- D10D Etapa 5 vincula a ação funcional e a instância do produto no lifecycle antes da admissão cobrável. Quando há dimensões declaradas, a confirmação de v4 é obrigatória para o envio. Na Base de Comunicação, o UUID da conta identifica a instância. As sete seções da geração integral compartilham o UUID da geração. Ajuste localizado tem outro UUID. Ocorrências anteriores conservam a identificação comprovada na origem.
- Após aplicar e validar os contratos versionados da Etapa 5, a competência do ledger ativo usa o início da operação em UTC. O Admin combina período, conta e produto, apresenta a parcela mensal da ocorrência e consulta o acumulado da Base a partir do histórico com vínculo explícito. O detalhe por UUID preserva o custo integral e a reconciliação continua global.
- D23/D10D: a criação da nova Landing Page usa a identidade de `account_landing_page_records`, declarada antes de cada admissão pela RPC v5, sem usar o evento e a FK de LP legados. O Especialista Criativo compartilha um UUID de ocorrência do acionamento; o desfecho funcional definitivo governa o pedido de fechamento. Dentro da mesma operação Responses, o custo combina texto, Web Search e imagem nativa com snapshot prospectivo sanitizado; cache desconhecido ou agregado de imagens sem comprovação de completude mantém o custo indisponível. O primeiro teste cobrável exige governança E21 ativa, cobertura prospectiva, migration e validação do D23.

4. DB Contract
- Objetos/estado exatos: `docs/schema.md`; dependências e migrations seguem 3.8/3.4.4, sem inventário duplicado.
- SECURITY DEFINER exige aprovação explícita no Schema, motivo e limites; views de usuário usam security_invoker e registro no Schema.

5. Arquitetura de Acesso

5.1 Conceitos Fundamentais

5.1.1 Access Context
- access decide server-side com objetos no Schema e contratos/guards no código. Ausência difere de conta/membership bloqueados; falhar fechado quando não permitidos.
- UI/providers consomem contexto sanitizado sem autorizar ou elevar privilégios. Setup/gates usam estado canônico, nunca campos legados/deprecated.

5.1.2 Persistência SSR da última conta
- last_account_subdomain somente server-side: HttpOnly, SameSite=Lax e Secure em Production; duração no código.
- Middleware persiste em navegação real como best-effort; guard SSR faz a escrita autoritativa após allow. Conta inválida/bloqueada exige limpeza antes do fallback sem loop; cache segue 3.13.

5.2 Adapters, Guards e Consumidores
- Adapters acessam DB; guards SSR autorizam; client não reinterpreta decisão. Privilégio Admin centralizado nos guards existentes.
- Distinguir deny, bloqueio e erro, sem fallback permissivo; inventário no repositório.

5.3 Fluxos de Sessão e Auth

5.3.1 Login e redirecionamentos
- Login pode usar client SULB autorizado; autorização de conta permanece SSR.
- Retorno somente por path interno seguro; URL externa, protocolo ou prefixo // cai no destino padrão seguro. Copy/loading/erros exatos no código.

5.3.2 Signup, confirmação e recuperação
- Signup/reenvio usam clients/imports SULB autorizados e redirects internos aprovados; templates/e-mail em `docs/platform-config.md`.
- GET nunca consome token/código. Verificação, sessão e senha somente no POST; senha exige token/código validado e sessão correspondente.
- Recuperação neutra contra enumeração; limitação server-side no Supabase Auth, copy/cooldown no código. Sem e-mail, senha, token, código ou formulário sensível em logs.

5.3.3 Observabilidade
- Acesso, Auth e actions críticas emitem logs estruturados de resultado/motivo seguro, request_id e latência disponíveis; nomes/campos específicos no código.
- Sem PII, secrets, credenciais, tokens, códigos, payload bruto, prompts ou formulário. Falha de logging não bloqueia fluxo.
- Mutação seguida de redirect revalida rota quando houver risco de UI stale.

5.4 Gateway `/a` e seção privada
- /a/home é gateway público; seção privada exige conta resolvida/autorizada. Tentar última conta permitida e fallback determinístico, sem allow/deny próprio no gateway.
- Primeira conta só pelo fluxo server-side aprovado e sem qualquer membership; vínculo existente impede auto-criação adicional.
- Guard SSR governa allow/deny, bloqueios e redirects. Limpar cookie inválido antes de voltar ao gateway sem loop; ausência autenticada usa fallback informativo seguro. Status/destinos no código.

6. Estrutura de Arquivos Essencial

6.1 Repositório real
- Pastas, arquivos, exports e paths: repositório real. Antes de criar/mover, aplicar 3.3.2; sem árvore duplicada.

6.2 Paths normativos
- Path documental só quando normativo para boundary, fonte ou exceção. Atualizar quando mudar classificação, boundary, allowlist ou contrato.

6.3 Tipos e contratos críticos
- Usar API pública do boundary; tipos/exports específicos no código.
- AccountStatus, MemberStatus e MemberRole têm fonte única em lib/types/status.ts; não redefinir. Legado não autoriza novo path não canônico.

6.4 Arquivos SULB autorizados a importar Supabase (fonte única normativa)
Fonte normativa da allowlist SULB para exceções de Auth. Qualquer novo arquivo em app/auth/ não pode importar @supabase/* até ser incluído nesta lista.
- lib/supabase/client.ts
- lib/supabase/middleware.ts
- lib/supabase/server.ts
- lib/supabase/service.ts
- app/auth/confirm/route.ts
- app/auth/update-password/page.tsx
- app/auth/protected/page.tsx

7. Checklist mínima (anti-regressão)
- Residência/estrutura: repositório real e 3.3.2.
- Segurança/banco: 3.1, 3.4.4, 3.8, 4 e Schema.
- Boundaries/imports: 2.5, 3.2, 3.3, 3.14 e allowlist 6.4.
- Acesso/Auth: seção 5 e fontes operacionais aplicáveis.
- Domínios: API pública e validadores canônicos, sem duplicar lógica.
- Release: 3.4/AGENTS.md; executar ou justificar validações/Preview e respeitar autoridade de merge.

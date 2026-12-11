import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";
import { manualLandingPageEditEnabled } from "../../../../../lib/landing-pages/manual-edit-environment";
import { readLandingPageManagementDetail } from "../../../../../lib/landing-pages/persistence";
import { readCreativeDialogue } from "../../../../../lib/landing-pages/creative-dialogue-persistence";
import { creativeRecoveryAt, creativeRequestsEnabled } from "../../../../../lib/landing-pages/creative-runtime";
import { audiences, funnelStages, landingPageTasksSchema, promotions, trafficSources, visitorActions, type LandingPageTasks } from "../../../../../lib/landing-pages/task-definition";
import { resolveOpenAiWorkloadEnvironment } from "../../../../../lib/openai-workloads";
import { LandingPageDate, LandingPageStatus, ManagementSection, linkClass, readAuthorized } from "../_components/presentation";
import { changeLandingPageArchiveAction, recoverLandingPageVersionAction } from "../_components/management-actions";
import { CreativeConversation } from "./CreativeConversation";
import { LandingPageComparison } from "./LandingPageComparison";
import { LandingPageHistoryAction } from "./LandingPageHistoryAction";
import { LandingPageName } from "./LandingPageName";
import { LandingPagePreview } from "./LandingPagePreview";

export const maxDuration = 300;

const taskLabels = new Map([
  ["briefing", "Briefing"], ["objective", "Objetivo"], ["objetivo", "Objetivo"],
  ["funnelstage", "Etapa do funil"], ["etapadofunil", "Etapa do funil"],
  ["offer", "Oferta"], ["oferta", "Oferta"], ["targetaudience", "Público-alvo"], ["audience", "Público-alvo"], ["publicoalvo", "Público-alvo"],
  ["desiredconversion", "Conversão desejada"], ["conversaodesejada", "Conversão desejada"],
  ["trafficsource", "Origem do tráfego"], ["origemdotrafego", "Origem do tráfego"],
  ["additionalinstructions", "Orientações adicionais"], ["orientacoesadicionais", "Orientações adicionais"],
]);

function taskLabel(key: string) {
  const normalized = key.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "");
  const words = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
  return taskLabels.get(normalized) ?? (words ? words[0].toUpperCase() + words.slice(1) : key);
}

function taskText(value: unknown): string {
  if (typeof value === "string") return value.trim() ? value : "";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (Array.isArray(value)) return value.map(taskText).filter(Boolean).join("\n");
  if (value && typeof value === "object") {
    return Object.entries(value).map(([key, entry]) => {
      const text = taskText(entry);
      return text ? `${taskLabel(key)}: ${text}` : "";
    }).filter(Boolean).join("\n");
  }
  return "";
}

function definedTasks(tasks: LandingPageTasks) {
  const traffic = tasks.trafficSource;
  return [
    ["Etapa do funil", funnelStages[tasks.funnelStage]],
    ["Oferta", [promotions[tasks.promotion.choice], "detail" in tasks.promotion && tasks.promotion.detail].filter(Boolean).join("\n")],
    ["Público-alvo", [audiences[tasks.audience.choice], "detail" in tasks.audience && tasks.audience.detail].filter(Boolean).join("\n")],
    ["Ação do visitante", [visitorActions[tasks.visitorAction.choice], "detail" in tasks.visitorAction && tasks.visitorAction.detail].filter(Boolean).join("\n")],
    ["Origem do tráfego", traffic && [trafficSources[traffic.choice], "detail" in traffic && traffic.detail].filter(Boolean).join("\n")],
    ["Orientações adicionais", tasks.additionalInstructions],
  ].filter(([, value]) => value);
}

export default async function LandingPageDetail({ params, searchParams }: {
  params: Promise<{ account: string; landingPageId: string }>;
  searchParams: Promise<{ versao?: string | string[] }>;
}) {
  const [{ account, landingPageId }, query] = await Promise.all([params, searchParams]);
  if (Array.isArray(query.versao)) notFound();
  const result = await readAuthorized(readLandingPageManagementDetail(account, landingPageId, query.versao));
  if (!result) notFound();

  const { identity, version, versions, creationBrief, canEditVersion, canRename, canStartBrief, canManageHistory } = result;
  const conversation = await readAuthorized(readCreativeDialogue(account, identity.id));
  const archived = identity.status === "archived";
  const archiveBlocked = Boolean(identity.manualSavePending || conversation?.pending ||
    (conversation?.generation && !conversation.generation.occurrenceClosed));
  const environment = resolveOpenAiWorkloadEnvironment();
  const listHref = `/a/${encodeURIComponent(account)}/landing-pages`;
  const detailHref = `${listHref}/${identity.id}`;
  const previewBase = `${detailHref}/visualizacao`;
  const displayName = identity.name ?? "LP sem nome";
  const recoveredFrom = versions.find((item) => item.id === version?.recovered_from_version_id);
  const canRecover = canManageHistory && !archived && version && version.id !== identity.latestVersion?.id;
  const notes = version && typeof version.context_snapshot.notes === "string" ? version.context_snapshot.notes : null;
  const canStartPersonalized = Boolean(creationBrief && canStartBrief && creativeRequestsEnabled()
    && environment !== "unknown");
  const conversationProps = conversation && {
    account, landingPageId: identity.id,
    brief: Boolean(creationBrief),
    canEdit: !archived && conversation.canEdit && (!conversation.environment || conversation.environment === environment),
    canSend: creationBrief ? canStartPersonalized : !archived && conversation.canEdit && creativeRequestsEnabled() &&
      environment !== "unknown" && (!conversation.environment || conversation.environment === environment),
    conversation: {
      niche: conversation.niche, messages: conversation.messages, approval: conversation.approval,
      pending: conversation.pending && { retryAt: creativeRecoveryAt(conversation.pending.startedAt) },
      failedTurnIds: conversation.failedTurnIds,
      generation: conversation.generation && {
        state: conversation.generation.state, retryAt: creativeRecoveryAt(conversation.generation.startedAt),
        hasDelivery: conversation.generation.delivery !== null, occurrenceClosed: conversation.generation.occurrenceClosed,
        background: conversation.generation.background === true,
        canQueryProvider: Boolean(conversation.generation.responseId),
      },
    },
  };
  const historicalTasks = version && landingPageTasksSchema.safeParse(version.tasks);
  const details = historicalTasks && historicalTasks.success
    ? definedTasks(historicalTasks.data).map(([label, value]) => ({ key: label, label, value }))
    : version ? Object.entries(version.tasks)
      .map(([key, value]) => ({ key, label: taskLabel(key), value: taskText(value) })).filter((task) => task.value) : [];

  return (
    <ManagementSection>
      {/* Load the protected list with a fresh request after the detail flow. */}
      <a href={archived ? `${listHref}?estado=archived` : listHref} className={`${linkClass} -ml-2 text-sm`}>Voltar para Landing Pages</a>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <LandingPageName account={account} landingPageId={identity.id} name={identity.name}
            fallback={conversation ? "Nova Landing Page" : "LP sem nome"} canRename={canRename} />
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <LandingPageStatus status={identity.status} />
            {version ? <span>Versão {version.version_number}{conversation ? " salva" : ""}</span> : <span>Criada em <LandingPageDate timestamp={identity.created_at} /></span>}
          </div>
          {recoveredFrom && <p className="text-sm text-muted-foreground">Versão {version?.version_number} criada a partir da versão {recoveredFrom.version_number}.</p>}
        </div>
        {canManageHistory && <div className="space-y-1">
          <LandingPageHistoryAction key={identity.status} operation={archived ? "unarchive" : "archive"} disabled={!archived && archiveBlocked}
            action={changeLandingPageArchiveAction.bind(null, account, identity.id, !archived, version?.id)} />
          {!archived && archiveBlocked && <p className="text-sm text-muted-foreground">Aguarde a conclusão da criação ou do salvamento para arquivar.</p>}
        </div>}
      </div>

      {version ? (
        <>
          {versions.length > 1 && (
            <div className="flex flex-wrap items-end gap-2">
              <form method="get" action={detailHref} className="flex w-full max-w-sm items-end gap-2 sm:w-auto sm:flex-1">
                <label className="flex-1 space-y-1 text-sm font-medium">
                  <span>Versão</span>
                  <Select key={version.id} name="versao" defaultValue={version.id} className="min-h-11">
                    {versions.map((item) => <option key={item.id} value={item.id}>Versão {item.version_number}</option>)}
                  </Select>
                </label>
                <Button variant="secondary" type="submit" className="min-h-11 border border-border">Ver versão</Button>
              </form>
              <LandingPageComparison versions={versions} selected={version} previewBase={previewBase} pageName={displayName} />
              {canRecover && <LandingPageHistoryAction key={version.id} operation="recover" number={version.version_number}
                action={recoverLandingPageVersionAction.bind(null, account, identity.id, version.id)} />}
            </div>
          )}
          <LandingPagePreview
            src={`${previewBase}/${version.id}`}
            title={`Visualização de ${displayName}, versão ${version.version_number}`}
            editableVersion={canEditVersion && manualLandingPageEditEnabled() ? version.version_number : undefined}
          />
          <details className="rounded-md border border-border">
            <summary className="min-h-11 cursor-pointer px-3 py-2.5 font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-4">
              Tarefas da versão
            </summary>
            <dl className="grid gap-x-6 gap-y-3 px-3 pb-3 text-sm sm:grid-cols-2 sm:px-4">
              <div>
                <dt className="font-medium">Nicho histórico</dt>
                <dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{version.niche_description}</dd>
              </div>
              {details.map((task) => (
                <div key={task.key}>
                  <dt className="font-medium [overflow-wrap:anywhere]">{task.label}</dt>
                  <dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{task.value}</dd>
                </div>
              ))}
              {notes && <div><dt className="font-medium">Ressalvas</dt><dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{notes}</dd></div>}
            </dl>
            {details.length === 0 && <p className="px-3 pb-3 text-sm text-muted-foreground sm:px-4">Nenhuma tarefa registrada para esta versão.</p>}
          </details>
          {conversationProps && (conversationProps.conversation.messages.length > 0 ||
            (conversationProps.conversation.generation && !conversationProps.conversation.generation.occurrenceClosed)) && (
            <details className="space-y-2">
              <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-medium">Histórico da criação</summary>
              <CreativeConversation {...conversationProps} saved />
            </details>
          )}
        </>
      ) : creationBrief ? (
        <>
          {conversationProps ? <CreativeConversation {...conversationProps} saved={false} /> :
            canStartPersonalized ? (
              <CreativeConversation account={account} landingPageId={identity.id} saved={false} canEdit canSend brief
                conversation={{ niche: creationBrief.officialNiche.description, messages: [], approval: null,
                  pending: null, failedTurnIds: [], generation: null }} />
            ) : <EmptyState title="Nenhuma versão salva" description="As tarefas foram salvas. A criação da página ainda não foi iniciada." />}
          <details className="rounded-md border border-border">
            <summary className="min-h-11 cursor-pointer px-3 py-2.5 font-semibold text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:px-4">
              Tarefas definidas
            </summary>
            <dl className="grid gap-x-6 gap-y-3 px-3 pb-3 text-sm sm:grid-cols-2 sm:px-4">
              {definedTasks(creationBrief.tasks).map(([label, value]) => (
                <div key={label}>
                  <dt className="font-medium">{label}</dt>
                  <dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{value}</dd>
                </div>
              ))}
            </dl>
          </details>
        </>
      ) : conversationProps ? <CreativeConversation {...conversationProps} saved={false} /> : <EmptyState title="Nenhuma versão salva" />}
    </ManagementSection>
  );
}

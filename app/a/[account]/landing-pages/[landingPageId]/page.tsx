import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";
import { readLandingPageManagementDetail } from "../../../../../lib/landing-pages/persistence";
import { LandingPageDate, LandingPageStatus, ManagementSection, linkClass, readAuthorized } from "../_components/presentation";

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

export default async function LandingPageDetail({ params, searchParams }: {
  params: Promise<{ account: string; landingPageId: string }>;
  searchParams: Promise<{ versao?: string | string[] }>;
}) {
  const [{ account, landingPageId }, query] = await Promise.all([params, searchParams]);
  if (Array.isArray(query.versao)) notFound();
  const result = await readAuthorized(readLandingPageManagementDetail(account, landingPageId, query.versao));
  if (!result) notFound();

  const { identity, version, versions } = result;
  const listHref = `/a/${encodeURIComponent(account)}/landing-pages`;
  const details = version ? Object.entries(version.tasks)
    .map(([key, value]) => ({ key, label: taskLabel(key), value: taskText(value) })).filter((task) => task.value) : [];

  return (
    <ManagementSection>
      <Link href={listHref} className={`${linkClass} -ml-2 text-sm`}>Voltar para Landing Pages</Link>
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-foreground [overflow-wrap:anywhere]">{identity.name ?? "LP sem nome"}</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <LandingPageStatus status={identity.status} />
          {version ? <span>Versão {version.version_number}</span> : <span>Criada em <LandingPageDate timestamp={identity.created_at} /></span>}
        </div>
      </div>

      {version ? (
        <>
          {versions.length > 1 && (
            <form method="get" action={`${listHref}/${identity.id}`} className="flex max-w-sm items-end gap-2">
              <label className="flex-1 space-y-1 text-sm font-medium">
                <span>Versão</span>
                <Select name="versao" defaultValue={version.id} className="min-h-11">
                  {versions.map((item) => <option key={item.id} value={item.id}>Versão {item.version_number}</option>)}
                </Select>
              </label>
              <Button variant="secondary" type="submit" className="min-h-11 border border-border">Ver versão</Button>
            </form>
          )}
          <section aria-labelledby="version-tasks" className="space-y-3 rounded-md border border-border p-3 sm:p-4">
            <h2 id="version-tasks" className="text-base font-semibold text-foreground">Tarefas da versão</h2>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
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
            </dl>
            {details.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma tarefa registrada para esta versão.</p>}
          </section>
        </>
      ) : <EmptyState title="Nenhuma versão salva" />}
    </ManagementSection>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { createHash } from "node:crypto";
import {
  checkD23aPreview, d23aModel, d23aPreviewEnabled, d23aTestAccount, d23aV9LandingPage, d23aV9Version,
} from "@/landing-pages/agents-preview-preflight";
import { readCreativeBackground } from "@/landing-pages/creative-background-persistence";
import { readLandingPageDeliveryFiles, readLandingPageVersion, requireAccess } from "@/landing-pages/persistence";
import { linkClass, ManagementSection, readAuthorized } from "../../_components/presentation";

const credentialStatus: Record<Awaited<ReturnType<typeof checkD23aPreview>>, string> = {
  preview_disabled: "Preview indisponível nesta implantação.",
  credential_missing: "O Preview não recebeu a credencial OpenAI.",
  dev_access_denied: "A OpenAI recusou o acesso com o projeto LPF10-DEV.",
  model_unavailable: "O modelo GPT-6.2 Sol está indisponível neste projeto.",
  dev_not_verified: "A resposta da OpenAI não comprovou o projeto LPF10-DEV.",
  agents_read_denied: "A chave não tem acesso de leitura às sessões da Agents API neste projeto.",
  provider_unreachable: "A consulta à OpenAI falhou. Nenhuma sessão foi iniciada.",
  dev_agents_read_ok: "A OpenAI aceitou o projeto LPF10-DEV, o modelo e a leitura de sessões.",
};

async function verifyV9(access: Awaited<ReturnType<typeof requireAccess>>, account: string) {
  const [version, source] = await Promise.all([
    readLandingPageVersion(account, d23aV9LandingPage, d23aV9Version),
    readCreativeBackground(access.client, "production", {
      id: d23aV9Version, accountId: access.accountId, landingPageId: d23aV9LandingPage,
    }),
  ]);
  const snapshot = source?.snapshot;
  if (!version || source?.configuration.promptVersion !== "d23a-creation-v9" ||
      snapshot?.base?.version !== 46 || snapshot.images.length !== 2) return false;
  const files = await readLandingPageDeliveryFiles(access, d23aV9LandingPage, d23aV9Version, snapshot.images);
  return files?.length === 2 && files.every(file => {
    const image = snapshot.images.find(item => item.path === file.path);
    return createHash("sha256").update(file.data).digest("hex") === image?.digest;
  });
}

export default async function AgentsPreviewPage({ params }: {
  params: Promise<{ account: string; landingPageId: string }>;
}) {
  const { account, landingPageId } = await params;
  if (!d23aPreviewEnabled() || landingPageId !== d23aV9LandingPage) notFound();
  const access = await readAuthorized(requireAccess(account, true));
  if (access.accountId !== d23aTestAccount) notFound();
  const [credential, hasV9] = await Promise.all([
    checkD23aPreview(), verifyV9(access, account).catch(() => false),
  ]);
  const back = "/a/" + encodeURIComponent(account) + "/landing-pages/" + landingPageId;

  return (
    <ManagementSection>
      <Link href={back} className={linkClass}>Voltar para a Landing Page de referência</Link>
      <h1 className="text-2xl font-semibold text-foreground">Prova da Agents API</h1>
      <dl className="space-y-3 text-sm">
        <div><dt className="font-medium">Acesso à OpenAI</dt><dd>{credentialStatus[credential]}</dd></div>
        <div><dt className="font-medium">Insumos do V9</dt><dd>{hasV9 ? "Tarefas, Base 46 e dois originais conferidos." : "Os insumos congelados não foram confirmados."}</dd></div>
        <div><dt className="font-medium">Configuração da prova</dt><dd>{d23aModel}, esforço médio, Standard, até dois turnos e US$ 1,20.</dd></div>
      </dl>
      <p className="text-sm text-muted-foreground">A execução aguarda a validação do controle financeiro e da entrega privada.</p>
    </ManagementSection>
  );
}

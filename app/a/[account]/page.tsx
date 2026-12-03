import { PendingSetupConversation } from "./_components/PendingSetupConversation";
import { NicheResolutionCard } from "./_components/NicheResolutionCard";
import { AccountNicheConversation } from "./_components/AccountNicheConversation";
import { loadHomeNicheConversationAction } from "./niche-resolution-actions";
import { pendingSetupWhatsApp } from "../../../lib/onboarding/niche-agent/dialogue";
import { isNicheVoiceAvailable } from "../../../lib/onboarding/niche-agent/voice";
import { isAccountNicheEditingEnabled } from "../../../lib/onboarding/niche-resolution/adapters/accountTaxonomyAdapter";
import { GenericCommercialPage } from "./_components/commercial-page/GenericCommercialPage";
import { PublishedCommercialActivationPage } from "./_components/commercial-page/PublishedCommercialActivationPage";
import { loadAccountJourney } from "./account-journey-loader";
import { redirect } from "next/navigation";
import { FeedbackMessage } from "@/components/ui/feedback-message";

type PageProps = {
  params: Promise<{ account: string }> | { account: string };
};

export default async function Page({ params }: PageProps) {
  const resolvedParams = await params;
  const accountSubdomain = (resolvedParams.account ?? "").trim().toLowerCase();

  const journey = await loadAccountJourney({ accountSubdomain });

  if (journey.view === "pending_setup") {
    const { conversation } = journey;
    if (!conversation) return (
      <main className="mx-auto max-w-3xl px-4 py-8">
        <FeedbackMessage tone="error">Não foi possível carregar a conversa. Atualize a página para tentar novamente.</FeedbackMessage>
      </main>
    );

    return (
      <PendingSetupConversation
        accountSubdomain={accountSubdomain}
        conversation={{
          id: conversation.id,
          version: conversation.version,
          preferredName: conversation.preferredName,
          preferredNameDeclined: conversation.preferredNameDeclined,
          businessDisplayName: conversation.businessDisplayName,
          businessNameCandidate: conversation.businessNameCandidate,
          attendanceEnabled: conversation.attendanceEnabled,
          stage: conversation.stage,
          messages: conversation.messages,
          dialogueState: conversation.dialogueState,
        }}
        passageEnabled={journey.passageEnabled}
        whatsappMode={pendingSetupWhatsApp(conversation.messages)}
        voiceEnabled={conversation.attendanceEnabled && await isNicheVoiceAvailable()}
      />
    );
  }
  if (journey.view === "base") {
    redirect(`/a/${encodeURIComponent(accountSubdomain)}/base-comunicacao`);
  }
  if (journey.view === "account_unavailable") {
    return (
      <main className="mx-auto max-w-5xl px-6 py-10">
        <section className="rounded-xl border bg-white p-6 shadow-sm">
          <h1 className="text-2xl font-semibold">Dashboard</h1>
          <p className="mt-2 text-sm text-gray-600">
            Esta conta não está disponível para exibir a página comercial.
          </p>
        </section>
      </main>
    );
  }
  if (journey.view === "waiting") {
    const nicheEditor = isAccountNicheEditingEnabled() ? await loadHomeNicheConversationAction(accountSubdomain) : null;
    return <>{nicheEditor ? <div className="mx-auto max-w-5xl px-4 pt-4"><AccountNicheConversation account={accountSubdomain} state={nicheEditor} home /></div> : null}<CommercialWaitingState /></>;
  }
  if (journey.view === "journey_unavailable") {
    return (
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <section className="rounded-2xl border border-surface-border bg-white p-6 shadow-card sm:p-9">
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">Conta indisponível</h1>
          <p role="alert" className="mt-4 text-sm leading-6 text-graytech-600 sm:text-base">
            Não foi possível carregar sua conta agora. Tente novamente em instantes.
          </p>
          <a href={`/a/${encodeURIComponent(accountSubdomain)}`} className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-5 py-3 text-sm font-semibold text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2">
            Tentar novamente
          </a>
        </section>
      </main>
    );
  }
  if (journey.view === "commercial") {
    const editorEnabled = isAccountNicheEditingEnabled();
    const nicheEditor = editorEnabled ? await loadHomeNicheConversationAction(accountSubdomain) : null;
    const commercialPage =
      journey.bundle ? (
        <PublishedCommercialActivationPage
          accountSubdomain={accountSubdomain}
          bundle={journey.bundle}
          showFinancialActions={journey.showFinancialActions}
        />
      ) : (
        <GenericCommercialPage
          accountSubdomain={accountSubdomain}
          showFinancialActions={journey.showFinancialActions}
        />
      );

    return (
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-10">
        <div className="space-y-6">
          {nicheEditor ? <AccountNicheConversation account={accountSubdomain} state={nicheEditor} home /> : !editorEnabled && journey.nicheResolution ? (
            <NicheResolutionCard
              accountSubdomain={accountSubdomain}
              resolution={journey.nicheResolution}
            />
          ) : null}

          {commercialPage}
        </div>
      </main>
    );
  }

  if (journey.view === "home") {
    return <DashboardOnboarding />;
  }

  return <DashboardPublic />;
}

function CommercialWaitingState() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-5xl items-center px-4 py-10 sm:px-6">
      <section className="w-full rounded-2xl border border-surface-border bg-white p-6 shadow-card sm:p-10">
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-brand-700">
          Ativação comercial
        </p>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
          Esta conta aguarda ativação comercial pelo proprietário.
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-6 text-graytech-600 sm:text-base">
          O proprietário da conta pode concluir a contratação. Seus acessos existentes permanecem disponíveis.
        </p>
      </section>
    </main>
  );
}

function DashboardOnboarding() {
  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">Onboarding</h1>
        <p className="text-sm text-gray-600">Faca login ou crie sua conta para continuar.</p>
      </div>
    </main>
  );
}

function DashboardPublic() {
  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">LP Factory</h1>
        <p className="text-sm text-gray-600">Acesse sua conta ou visite a home publica.</p>
      </div>
    </main>
  );
}

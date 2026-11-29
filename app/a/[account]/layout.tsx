import { AccessProvider } from "@/providers/AccessProvider";
import { getUserEmail } from "@/lib/auth/authAdapter";
import { Header } from "@/components/layout/Header";
import { isAccountMembersEnabled } from "@/lib/access/account-members/config";
import { readCommercialEntitlementSignal } from "../../../lib/commercial-entitlements";
import { isCommunicationBaseEnabled } from "../../../lib/communication-base/config";
import { getClientAccountSectionContext } from "../_server/section-guard";
import { getAccountOfficialNiche } from "../../../lib/onboarding/niche-resolution/adapters/accountOfficialNicheAdapter";
import { getConfirmedOperationalNicheResolutionLabel } from "../../../lib/onboarding/niche-resolution/adapters/accountNicheResolutionUserAdapter";
import { readCompletedPendingSetupName } from "../../../lib/onboarding/pending-setup/adapters/pendingSetupConversationAdapter";
import { readCommunicationBase } from "../../../lib/communication-base/adapters/communicationBaseAdapter";

type LayoutProps = {
  children: React.ReactNode;
  params: Promise<{ account: string }>;
};

export default async function Layout({ children, params }: LayoutProps) {
  const resolvedParams = await params;
  const slug = (resolvedParams?.account || "").trim().toLowerCase();

  if (slug === "home") {
    return <AccessProvider value={null}>{children}</AccessProvider>;
  }

  const ctx = await getClientAccountSectionContext(slug);
  const userEmail = await getUserEmail();
  const accountId = ctx?.account?.id ?? null;
  const hasAccountAccess = Boolean(accountId && !ctx?.blocked && ctx?.account?.status === "active" && ctx?.member?.status === "active");
  const commercialEntitlement = hasAccountAccess && accountId
    ? await readCommercialEntitlementSignal({ accountId })
    : null;
  const commerciallyEligible = commercialEntitlement?.ok === true && commercialEntitlement.signal.isCommerciallyEligible;
  const communicationBaseEnabled = isCommunicationBaseEnabled() && commerciallyEligible;
  const primaryTaxon = accountId
    ? await getAccountOfficialNiche({ accountId })
    : null;
  const operationalNicheLabel = accountId && !primaryTaxon
    ? await getConfirmedOperationalNicheResolutionLabel({ accountId })
    : null;
  const resolvedNicheLabel = primaryTaxon?.name ?? operationalNicheLabel;
  const [currentBase, completedSetupName] = hasAccountAccess && accountId
    ? await Promise.all([readCommunicationBase(accountId), readCompletedPendingSetupName(accountId)])
    : [null, null];
  const savedPublicName = currentBase?.ok ? currentBase.value?.sections.business_name?.value : null;
  const publicName = typeof savedPublicName === "string" && savedPublicName.trim()
    ? savedPublicName.trim() : completedSetupName;
  const enrichedCtx = resolvedNicheLabel
    ? {
        ...ctx,
        account: {
          ...ctx.account,
          primaryTaxonName: resolvedNicheLabel,
        },
      }
    : ctx;

  return (
    <AccessProvider value={enrichedCtx as any}>
      <Header
        userEmail={userEmail}
        accountIdentity={publicName ? { publicName, officialTaxonName: primaryTaxon?.name ?? null, operationalNicheLabel } : undefined}
        accountMembersEnabled={isAccountMembersEnabled()}
        communicationBaseEnabled={communicationBaseEnabled}
        landingPagesEnabled={commerciallyEligible && Boolean(ctx?.member?.role)}
      />
      {children}
    </AccessProvider>
  );
}

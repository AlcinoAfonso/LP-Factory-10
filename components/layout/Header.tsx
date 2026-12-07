'use client';

import { useAccessContext } from '@/providers/AccessProvider';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import UserMenu from '@/components/layout/UserMenu';
import { Button } from '@/components/ui/button';
import { useHeaderMenu } from './useHeaderMenu';

type HeaderVariant = 'public' | 'authenticated' | 'account';

interface HeaderProps {
  accountIdentity?: { publicName: string; officialTaxonName: string | null; operationalNicheLabel?: string | null };
  userEmail?: string | null;
  accountMembersEnabled?: boolean;
  communicationBaseEnabled?: boolean;
  landingPagesEnabled?: boolean;
}

export function Header({ userEmail, accountMembersEnabled = false, communicationBaseEnabled = false, landingPagesEnabled = false, accountIdentity }: HeaderProps) {
  const ctx = useAccessContext();

  const variant = getVariant(ctx, userEmail);

  if (!ctx && !userEmail) {
    return <HeaderPublic />;
  }

  switch (variant) {
    case 'account':
      return (
        <HeaderAccount
          account={ctx.account!}
          identity={accountIdentity}
          userEmail={userEmail ?? undefined}
          role={(ctx?.member?.role ?? undefined) as string | undefined}
          membersEnabled={accountMembersEnabled}
          communicationBaseEnabled={communicationBaseEnabled}
          landingPagesEnabled={landingPagesEnabled}
        />
      );
    case 'authenticated':
      return <HeaderAuthenticated userEmail={userEmail} />;
    case 'public':
    default:
      return <HeaderPublic />;
  }
}

function getVariant(ctx: Partial<any>, userEmail?: string | null): HeaderVariant {
  if (ctx?.account?.subdomain) return 'account';
  if (userEmail) return 'authenticated';
  return 'public';
}

function BrandWordmark() {
  return (
    <Link
      href="/a/home"
      aria-label="Ir para início"
      className="brand-wordmark min-h-11 items-center rounded-md px-2 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Image src="/images/brand/lp-factory-light.png" alt="" width={1668} height={497} sizes="92px" className="h-auto w-[5.75rem]" data-brand-variant="light" />
      <Image src="/images/brand/lp-factory-dark.png" alt="" width={1668} height={497} sizes="92px" className="h-auto w-[5.75rem]" data-brand-variant="dark" />
    </Link>
  );
}

/* ==================== Variações ==================== */

function HeaderPublic() {
  return (
    <header className="border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
        <BrandWordmark />

        <nav className="flex items-center gap-3">
          <Link
            href="/auth/login"
            className="rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-accent"
          >
            Entrar
          </Link>

          <Link
            href="/auth/sign-up"
            className="rounded-md border border-brand-600/30 bg-brand-50 px-3 py-1.5 text-sm font-medium text-brand-700 transition-colors hover:bg-brand-50/70 [@media(prefers-color-scheme:dark)]:bg-accent [@media(prefers-color-scheme:dark)]:text-primary [@media(prefers-color-scheme:dark)]:hover:bg-accent/80"
          >
            Criar conta
          </Link>
        </nav>
      </div>
    </header>
  );
}

function HeaderAuthenticated({ userEmail }: { userEmail?: string | null }) {
  return (
    <header className="border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
        <BrandWordmark />

        <nav className="flex items-center gap-3">
          <UserMenu userEmail={userEmail ?? undefined} />
        </nav>
      </div>
    </header>
  );
}

function HeaderAccount({
  account,
  identity,
  userEmail,
  role,
  membersEnabled,
  communicationBaseEnabled,
  landingPagesEnabled,
}: {
  identity?: HeaderProps["accountIdentity"];
  account: { name?: string | null; subdomain?: string | null; status?: string | null; primaryTaxonName?: string | null };
  userEmail?: string;
  role?: string;
  membersEnabled: boolean;
  communicationBaseEnabled: boolean;
  landingPagesEnabled: boolean;
}) {
  const pathname = usePathname();
  const currentPath = pathname?.replace(/\/$/, '');
  const baseHref = `/a/${account.subdomain}/base-comunicacao`;
  const landingPagesHref = `/a/${account.subdomain}/landing-pages`;
  const keepVisible = currentPath === baseHref;
  const membersHref = membersEnabled && (role === 'owner' || role === 'admin')
    ? `/a/${account.subdomain}/members`
    : undefined;
  const publicName = identity?.publicName.trim();
  const accountLabel = publicName || account.name?.trim() || account.subdomain || 'Minha conta';
  const operationalNiche = publicName && !identity?.officialTaxonName && identity?.operationalNicheLabel;
  const nicheLabel = publicName
    ? identity?.officialTaxonName || (operationalNiche ? `Referência operacional: ${operationalNiche}` : null)
    : account.primaryTaxonName?.trim();

  return (
    <header className={`${keepVisible ? 'sticky top-0 z-40' : 'relative z-30'} border-b border-border bg-background`}>
      <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-8 sm:px-4">
        <div className="col-start-1 row-start-1 flex items-start gap-2 sm:items-center">
          <AccountOffers
            key={pathname}
            baseHref={communicationBaseEnabled ? baseHref : undefined}
            baseCurrent={keepVisible}
            landingPagesHref={landingPagesEnabled ? landingPagesHref : undefined}
            landingPagesCurrent={currentPath === landingPagesHref || Boolean(currentPath?.startsWith(`${landingPagesHref}/`))}
          />
          <BrandWordmark />
        </div>

        <div className="col-span-2 row-start-2 min-w-0 justify-self-end text-left sm:col-span-1 sm:col-start-2 sm:row-start-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere] sm:text-base">{accountLabel}</span>
            <StatusChip status={account.status} />
          </div>
          {nicheLabel ? <p className={`text-sm text-muted-foreground [overflow-wrap:anywhere] ${operationalNiche ? 'line-clamp-2' : ''}`} title={operationalNiche || undefined}>{nicheLabel}</p> : null}
        </div>

        <div className="col-start-2 row-start-1 self-start sm:col-start-3 sm:self-auto">
          <UserMenu key={pathname} userEmail={userEmail} userRole={role} accountMenu={{ membersHref, membersCurrent: currentPath === membersHref }} />
        </div>
      </div>
    </header>
  );
}

function AccountOffers({ baseHref, baseCurrent, landingPagesHref, landingPagesCurrent }: {
  baseHref?: string;
  baseCurrent: boolean;
  landingPagesHref?: string;
  landingPagesCurrent: boolean;
}) {
  const { id, open, triggerRef, close, toggle, onClickCapture, onKeyDown } = useHeaderMenu();

  return (
    <div className="flex w-11 shrink-0 flex-col items-start sm:relative sm:block sm:w-auto" onClickCapture={onClickCapture} onKeyDown={onKeyDown}>
      <Button
        ref={triggerRef}
        variant="secondary"
        className="size-11 border border-border !p-0 max-sm:!text-foreground max-sm:hover:bg-accent max-sm:focus-visible:ring-offset-background max-sm:aria-expanded:bg-accent"
        aria-label="Ofertas"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M4 6h16M4 12h16M4 18h16" className={open ? 'hidden sm:block' : undefined} />
          {open && <path d="m6 6 12 12M18 6 6 18" className="sm:hidden" />}
        </svg>
      </Button>
      {open && (
        <nav id={id} aria-label="Ofertas" className="z-50 mt-[3px] w-60 max-w-[calc(100vw-1.5rem)] rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg sm:absolute sm:left-0 sm:top-full sm:mt-2">
          {baseHref ? (
            <Link
              href={baseHref}
              aria-current={baseCurrent ? 'page' : undefined}
              onClick={close}
              className="flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-brand-700 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:text-primary max-sm:aria-[current=page]:underline max-sm:aria-[current=page]:underline-offset-4"
            >
              Base de Comunicação
            </Link>
          ) : null}
          {landingPagesHref ? (
            <Link
              href={landingPagesHref}
              aria-current={landingPagesCurrent ? 'page' : undefined}
              onClick={close}
              className="flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-brand-700 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:text-primary max-sm:aria-[current=page]:underline max-sm:aria-[current=page]:underline-offset-4"
            >
              Landing Pages
            </Link>
          ) : (
            <span className="flex min-h-11 items-center rounded-md px-3 text-sm text-muted-foreground">
              Landing Pages<span className="sr-only"> — indisponível</span>
            </span>
          )}
        </nav>
      )}
    </div>
  );
}

/* ======= Auxiliar inline (chip de status) ======= */

function StatusChip({ status }: { status?: string | null }) {
  const st = (status ?? 'inactive').toString();

  const map: Record<string, { cls: string; label: string }> = {
    active: { cls: 'bg-state-success/10 text-state-success border-state-success/20', label: 'Ativa' },
    inactive: { cls: 'bg-muted text-muted-foreground border-border', label: 'Inativa' },
    suspended: { cls: 'bg-state-error/10 text-state-error border-state-error/20', label: 'Suspensa' },
    pending_setup: { cls: 'bg-brand-500/10 text-brand-700 border-brand-600/20', label: 'Configuração pendente' },
  };

  const fallback = { cls: 'bg-muted text-muted-foreground border-border', label: st };
  const { cls, label } = map[st] ?? fallback;

  return (
    <span
      className={`rounded-full border px-2 py-0.5 text-xs leading-none ${cls}`}
      aria-label={`status da conta: ${label}`}
      title={`Status: ${label}`}
    >
      {label}
    </span>
  );
}

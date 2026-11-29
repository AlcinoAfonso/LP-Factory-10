// components/layout/UserMenu.tsx
'use client';

import Link from 'next/link';
import { LogoutButton } from '@/components/logout-button';
import { useAccessContext } from '@/providers/AccessProvider';
import { AccountSwitcher } from '@/components/features/account-switcher/AccountSwitcher';
import { useHeaderMenu } from './useHeaderMenu';

const accountActionClass = 'flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm text-popover-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

export default function UserMenu({
  userEmail: emailProp,
  userRole: roleProp,
  accountMenu,
}: {
  userEmail?: string;
  userRole?: string;
  accountMenu?: { membersHref?: string; membersCurrent: boolean };
}) {
  const ctx = useAccessContext() as any;
  const { id, open, triggerRef, close, toggle, onClickCapture, onKeyDown } = useHeaderMenu();

  // Fonte principal: props; fallback: contexto
  const userEmail: string =
    emailProp ??
    (ctx?.user?.email as string | undefined) ??
    (ctx?.member?.email as string | undefined) ??
    '—';

  const userRole: string =
    roleProp ?? (ctx?.member?.role as string | undefined) ?? '—';

  const initial = userEmail.trim().charAt(0).toUpperCase();
  const label = accountMenu ? 'Menu da conta' : 'Menu do usuário';
  const identity = `${userEmail} · ${userRole}`;

  return (
    <div className={accountMenu ? 'sm:relative' : 'relative'} onClickCapture={onClickCapture} onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-describedby={accountMenu ? `${id}-identity` : undefined}
        aria-haspopup={accountMenu ? undefined : 'menu'}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
        className={`inline-flex ${accountMenu ? 'size-11' : 'size-8'} items-center justify-center rounded-full border border-brand-600/20 bg-brand-50 text-sm font-medium text-brand-700 transition-colors hover:bg-brand-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`}
        title={accountMenu ? identity : userEmail}
      >
        {/[A-Z0-9]/i.test(initial) ? initial : 'U'}
      </button>
      {accountMenu && <span id={`${id}-identity`} className="sr-only">{identity}</span>}

      {open && (accountMenu ? (
        <nav id={id} aria-label={label} className="absolute right-3 top-full z-50 mt-2 w-52 max-w-[calc(100vw-1.5rem)] rounded-lg border border-border bg-popover p-1 shadow-lg sm:right-0">
          {accountMenu.membersHref && (
            <Link href={accountMenu.membersHref} aria-current={accountMenu.membersCurrent ? 'page' : undefined}
              onClick={close} className={accountActionClass}>
              Membros
            </Link>
          )}
          <AccountSwitcher menuRow />
          <Link href="/workspace/profile" onClick={close} className={accountActionClass}>
            Perfil
          </Link>
          <LogoutButton className={accountActionClass} />
        </nav>
      ) : (
        <div
          id={id}
          role="menu"
          aria-label={label}
          className="absolute right-0 z-50 mt-2 w-72 overflow-hidden rounded-lg border border-border bg-popover shadow-lg"
        >
          {/* Cabeçalho: email e papel (sem separador abaixo) */}
          <div className="px-4 py-3">
            <div className="truncate text-sm font-medium text-popover-foreground">{userEmail}</div>
            <div className="text-xs text-muted-foreground">{userRole}</div>
          </div>

          {/* Ações */}
          <nav className="p-1">
            <MenuItem href="/workspace/profile" onClick={close}>
              Perfil
            </MenuItem>

            {/* Novo — Switcher de contas dentro do menu */}
            <div className="px-2 py-1">
              <AccountSwitcher />
            </div>

            {/* Removido "Criar outra conta" aqui para evitar duplicidade:
                já existe dentro do AccountSwitcher */}
            <div className="my-1 h-px w-full bg-border" />

            {/* Apenas UM botão de sair */}
            <div className="px-2 pb-2">
              <LogoutButton />
            </div>
          </nav>
        </div>
      ))}
    </div>
  );
}

function MenuItem({
  href,
  children,
  onClick,
}: {
  href: string;
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      role="menuitem"
      className="flex w-full items-center rounded-md px-3 py-2 text-sm text-popover-foreground transition-colors hover:bg-accent"
    >
      {children}
    </Link>
  );
}

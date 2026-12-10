import Link from 'next/link';
import { AdminMobileMenu } from '@/components/admin/AdminMobileMenu';
import { AdminUserMenu } from '@/components/admin/AdminUserMenu';

type AdminHeaderProps = {
  userEmail?: string | null;
};

export function AdminHeader({ userEmail }: AdminHeaderProps) {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <AdminMobileMenu />
          <Link
            href="/admin/contas"
            aria-label="Ir para Contas no Admin Dashboard"
            className="inline-flex min-h-11 min-w-0 items-center truncate text-[13px] font-medium text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-0 md:rounded-md md:border md:border-brand-600/20 md:bg-brand-50 md:px-2.5 md:py-1 md:text-sm md:font-semibold md:tracking-wide md:text-brand-700 md:hover:border-brand-600/35 md:hover:bg-brand-50/70"
          >
            LP Factory Administrativo
          </Link>
        </div>

        {userEmail ? <AdminUserMenu userEmail={userEmail} /> : null}
      </div>
    </header>
  );
}

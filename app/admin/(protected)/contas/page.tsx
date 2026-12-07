import Link from "next/link";
import Form from "next/form";

import { AdminStatusBadge, accountStatusTone } from "@/components/admin/AdminStatusBadge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { formatAdminDate, getParamValue } from "@/lib/admin/adminFormat";
import { listAdminAccounts } from "@/lib/admin/adapters/adminReadOnlyAdapter";
import { AccountColumnFilter } from "./AccountColumnFilter";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type AdminAccountsPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

const accountStatusOptions = [
  ["", "Todos os status"],
  ["active", "Ativas"],
  ["pending_setup", "Em setup"],
  ["inactive", "Inativas"],
  ["suspended", "Suspensas"],
] as const;

function accountsHref(filters: Record<string, string>) {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  return query.size ? `/admin/contas?${query}` : "/admin/contas";
}

export default async function AdminAccountsPage({ searchParams }: AdminAccountsPageProps) {
  const params = (await searchParams) ?? {};
  const search = getParamValue(params.q);
  const niche = getParamValue(params.niche).trim().slice(0, 120);
  const selectedStatus = accountStatusOptions.find(([value]) => value === getParamValue(params.status));
  const status = selectedStatus?.[0] ?? "";
  const result = await listAdminAccounts({ search, status, niche });

  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">Contas</h1>

      <Form
        className="flex items-end gap-2 border-b border-border pb-2"
        action="/admin/contas"
        scroll={false}
        aria-label="Buscar contas"
      >
        {status && <input type="hidden" name="status" value={status} />}
        {niche && <input type="hidden" name="niche" value={niche} />}
        <div className="grid min-w-0 flex-1 gap-1">
          <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <label className="font-medium" htmlFor="account-search">Buscar</label>
            {!result.error && <span role="status">{`${result.total} registro${result.total === 1 ? "" : "s"}`}</span>}
          </div>
          <Input key={JSON.stringify([search, status, niche])} id="account-search" className="h-11" name="q" placeholder="Nome, subdomínio ou domínio" defaultValue={search} />
        </div>
        <Button className="size-11 shrink-0 px-0" type="submit" aria-label="Buscar contas">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="10.5" cy="10.5" r="6" />
            <path d="m15 15 5 5" />
          </svg>
        </Button>
        {(search || status || niche) && (
          <Link
            className="inline-flex h-11 items-center rounded-md px-2 text-sm font-medium text-primary transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            href="/admin/contas"
            scroll={false}
            aria-label="Limpar busca e filtros"
          >
            Limpar
          </Link>
        )}
      </Form>

      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-border text-sm">
          <thead className="bg-muted/60 text-left text-xs font-medium uppercase text-muted-foreground">
            <tr>
              <th scope="col" className="w-1/3 px-2 py-2 min-[561px]:w-auto">Conta</th>
              <th scope="col" className="px-2">
                <AccountColumnFilter label="Nicho" activeValue={niche} search={search} status={status} clearHref={accountsHref({ q: search, status })} />
              </th>
              <th scope="col" className="w-px px-1 min-[561px]:px-2">
                <AccountColumnFilter
                  label="Status"
                  activeValue={status ? selectedStatus?.[1] ?? "" : ""}
                  options={accountStatusOptions.map(([value, label]) => ({
                    label,
                    href: accountsHref({ q: search, niche, status: value }),
                    selected: value === status,
                  }))}
                />
              </th>
              <th scope="col" className="hidden px-2 py-2 min-[561px]:table-cell">Domínio</th>
              <th scope="col" className="hidden px-2 py-2 min-[561px]:table-cell">Criada em</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {result.items.map((account) => (
              <tr key={account.id}>
                <td className="px-2 py-1 [overflow-wrap:anywhere]">
                  <Link
                    className="inline-flex min-h-11 min-w-11 max-w-full items-center rounded-sm font-medium text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    href={`/admin/contas/${account.id}`}
                  >
                    <span>{account.name}</span>
                  </Link>
                </td>
                <td className="px-2 py-1 text-muted-foreground [overflow-wrap:anywhere]">
                  {account.niche ?? "—"}
                </td>
                <td className="px-1 py-1 min-[561px]:px-2">
                  <AdminStatusBadge tone={accountStatusTone(account.status)}>{account.status}</AdminStatusBadge>
                </td>
                <td className="hidden px-2 py-1 text-muted-foreground [overflow-wrap:anywhere] min-[561px]:table-cell">
                  {account.domain ?? "-"}
                </td>
                <td className="hidden px-2 py-1 text-muted-foreground min-[561px]:table-cell">
                  {formatAdminDate(account.createdAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.items.length === 0 && (
        <EmptyState
          title={result.error ? "Não foi possível carregar as contas" : "Nenhuma conta encontrada"}
          description={result.error ? "Tente novamente em instantes." : undefined}
        />
      )}
    </div>
  );
}

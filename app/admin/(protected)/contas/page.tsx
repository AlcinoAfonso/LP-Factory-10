import Link from "next/link";

import { AdminStatusBadge, accountStatusTone } from "@/components/admin/AdminStatusBadge";
import { EmptyState } from "@/components/ui/empty-state";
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
  const search = getParamValue(params.q).trim();
  const niche = getParamValue(params.niche).trim().slice(0, 120);
  const selectedStatus = accountStatusOptions.find(([value]) => value === getParamValue(params.status));
  const status = selectedStatus?.[0] ?? "";
  const result = await listAdminAccounts({ search, status, niche });

  return (
    <div className="space-y-3">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Contas</h1>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {!result.error && <span role="status">{`${result.total} registro${result.total === 1 ? "" : "s"}`}</span>}
          {(search || status || niche) && (
            <Link
              className="inline-flex h-11 items-center rounded-md px-2 font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              href="/admin/contas"
              scroll={false}
              aria-label="Limpar busca e filtros"
            >
              Limpar
            </Link>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full divide-y divide-border text-[13px] leading-[1.125rem] xl:table-fixed">
          <thead className="bg-muted/60 text-left text-xs font-medium uppercase text-muted-foreground">
            <tr>
              <th scope="col" className="w-[38%] px-2 min-[390px]:w-2/5 min-[561px]:w-[34%] xl:w-[30%]">
                <AccountColumnFilter label="Conta" activeValue={search} otherFilters={{ niche, status }} clearHref={accountsHref({ niche, status })} />
              </th>
              <th scope="col" className="px-2 xl:w-[28%]">
                <AccountColumnFilter label="Nicho" activeValue={niche} otherFilters={{ q: search, status }} clearHref={accountsHref({ q: search, status })} />
              </th>
              <th scope="col" className="w-px px-1 min-[561px]:px-2 xl:w-28">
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
              <th scope="col" className="hidden px-2 py-2 lg:table-cell">Domínio</th>
              <th scope="col" className="hidden whitespace-nowrap px-2 py-2 min-[561px]:table-cell xl:w-32">Criada em</th>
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
                <td className="hidden px-2 py-1 text-muted-foreground [overflow-wrap:anywhere] lg:table-cell">
                  {account.domain ?? "-"}
                </td>
                <td className="hidden whitespace-nowrap px-2 py-1 text-xs tabular-nums text-muted-foreground min-[561px]:table-cell">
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

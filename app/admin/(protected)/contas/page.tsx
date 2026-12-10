import Link from "next/link";

import { AdminStatusBadge, accountStatusTone } from "@/components/admin/AdminStatusBadge";
import { EmptyState } from "@/components/ui/empty-state";
import { formatAdminDate, getParamValue } from "@/lib/admin/adminFormat";
import { listAdminAccounts } from "@/lib/admin/adapters/adminReadOnlyAdapter";
import type { AdminAccountOrder } from "@/lib/admin/adapters/adminAccountsAdapter";
import { ADMIN_PAGE_SIZE, cleanAdminSearch } from "@/lib/admin/adapters/adminReadOnlyHelpers";
import { AccountColumnFilter, type AccountOrderChoice } from "./AccountColumnFilter";
import { AccountListControls } from "./AccountListControls";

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

const ordersByColumn = {
  name: ["name-asc", "name-desc"],
  niche: ["niche-asc", "niche-desc"],
  status: ["status-asc", "status-desc"],
  domain: ["domain-asc", "domain-desc"],
  date: ["recent", "oldest"],
} as const satisfies Record<string, readonly AdminAccountOrder[]>;

const allOrders = Object.values(ordersByColumn).flat();

const pageLinkClass = "inline-flex min-h-11 items-center rounded-md px-2 text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function accountsHref(filters: Record<string, string>) {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  return query.size ? `/admin/contas?${query}` : "/admin/contas";
}

export default async function AdminAccountsPage({ searchParams }: AdminAccountsPageProps) {
  const params = (await searchParams) ?? {};
  const search = cleanAdminSearch(getParamValue(params.q));
  const niche = getParamValue(params.niche).trim().slice(0, 120);
  const selectedStatus = accountStatusOptions.find(([value]) => value === getParamValue(params.status));
  const status = selectedStatus?.[0] ?? "";
  const selectedOrder = allOrders.find((value) => value === getParamValue(params.order)) ?? "recent";
  const order = selectedOrder === "recent" ? "" : selectedOrder;
  const showColumns = getParamValue(params.columns) === "all";
  const columns = showColumns ? "all" : "";
  const filters = { q: search, niche, status, order, columns };
  const withoutSearch = { niche, status, order, columns };
  const withoutNiche = { q: search, status, order, columns };
  const domainVisibility = showColumns ? "" : "hidden lg:table-cell";
  const dateVisibility = showColumns ? "" : "hidden min-[561px]:table-cell";
  const accountWidth = showColumns ? "w-32 lg:w-[34%] xl:w-[30%]" : "w-[38%] min-[390px]:w-2/5 min-[561px]:w-[34%] xl:w-[30%]";
  const fixedAccountColumn = showColumns ? "sticky left-0 z-10 lg:static lg:z-auto" : "";
  function orderOptions(column: keyof typeof ordersByColumn): AccountOrderChoice[] {
    return ordersByColumn[column].map((value) => {
      const ascending = value.endsWith("-asc") || value === "oldest";
      const alphabeticLabel = ascending ? "A–Z" : "Z–A";
      return {
        label: column === "date" ? (ascending ? "Mais antigas" : "Mais recentes") : alphabeticLabel,
        shortLabel: column === "date" ? (ascending ? "Antigas" : "Recentes") : alphabeticLabel,
        href: accountsHref({ ...filters, order: value === "recent" ? "" : value }),
        selected: selectedOrder === value,
        direction: ascending ? "ascending" : "descending",
      };
    });
  }
  const nameOrders = orderOptions("name");
  const nicheOrders = orderOptions("niche");
  const statusOrders = orderOptions("status");
  const domainOrders = orderOptions("domain");
  const dateOrders = orderOptions("date");
  const criteria = [
    { label: "Conta", value: search, removeHref: accountsHref(withoutSearch) },
    { label: "Nicho", value: niche, removeHref: accountsHref(withoutNiche) },
    { label: "Status", value: status ? selectedStatus?.[1] ?? "" : "", removeHref: accountsHref({ q: search, niche, order, columns }) },
  ].filter(({ value }) => value);
  const result = await listAdminAccounts({ search, status, niche, order: selectedOrder, page: Number(getParamValue(params.page)) });
  const pageCount = Math.ceil(result.total / ADMIN_PAGE_SIZE);

  return (
    <div className="space-y-3">
      <AccountListControls
        total={result.error ? null : result.total}
        criteria={criteria}
        dateOrders={dateOrders}
        domainOrders={domainOrders}
        showColumns={showColumns}
        toggleColumnsHref={accountsHref({ ...filters, columns: showColumns ? "" : "all", page: result.page > 1 ? String(result.page) : "" })}
        clearHref={accountsHref({ order, columns })}
      />

      {showColumns && <p className="text-xs text-muted-foreground lg:hidden">Deslize a tabela para ver as colunas à direita.</p>}
      <div
        className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        tabIndex={showColumns ? 0 : undefined}
        role={showColumns ? "region" : undefined}
        aria-label={showColumns ? "Tabela de contas com todas as colunas" : undefined}
      >
        <table className={`w-full divide-y divide-border text-[13px] leading-[1.125rem] xl:table-fixed ${showColumns ? "min-w-[41rem] lg:min-w-0" : ""}`}>
          <thead className="bg-muted/60 text-left text-xs font-medium uppercase text-muted-foreground">
            <tr>
              <th scope="col" aria-sort={nameOrders.find(({ selected }) => selected)?.direction} className={`px-2 ${accountWidth} ${fixedAccountColumn} ${showColumns ? "bg-muted lg:bg-transparent" : ""}`}>
                <AccountColumnFilter label="Conta" orders={nameOrders} filter={{ kind: "text", name: "q", activeValue: search, otherFilters: withoutSearch, clearHref: accountsHref(withoutSearch) }} />
              </th>
              <th scope="col" aria-sort={nicheOrders.find(({ selected }) => selected)?.direction} className="px-2 xl:w-[28%]">
                <AccountColumnFilter label="Nicho" orders={nicheOrders} filter={{ kind: "text", name: "niche", activeValue: niche, otherFilters: withoutNiche, clearHref: accountsHref(withoutNiche) }} />
              </th>
              <th scope="col" aria-sort={statusOrders.find(({ selected }) => selected)?.direction} className="w-px px-1 min-[561px]:px-2 xl:w-28">
                <AccountColumnFilter
                  label="Status"
                  orders={statusOrders}
                  filter={{
                    kind: "choices",
                    activeValue: status ? selectedStatus?.[1] ?? "" : "",
                    options: accountStatusOptions.map(([value, label]) => ({
                      label,
                      href: accountsHref({ ...filters, status: value }),
                      selected: value === status,
                    })),
                  }}
                />
              </th>
              <th scope="col" aria-sort={domainOrders.find(({ selected }) => selected)?.direction} className={`px-2 ${domainVisibility} ${showColumns ? "min-w-36 lg:min-w-0" : ""}`}>
                <AccountColumnFilter label="Domínio" orders={domainOrders} />
              </th>
              <th scope="col" aria-sort={dateOrders.find(({ selected }) => selected)?.direction} className={`px-2 xl:w-32 ${dateVisibility}`}>
                <AccountColumnFilter label="Criada em" orders={dateOrders} />
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {result.items.map((account) => (
              <tr key={account.id}>
                <td className={`px-2 py-1 [overflow-wrap:anywhere] ${fixedAccountColumn} ${showColumns ? "bg-surface-app lg:bg-transparent" : ""}`}>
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
                <td className={`px-2 py-1 text-muted-foreground [overflow-wrap:anywhere] ${domainVisibility}`}>
                  {account.domain ?? "-"}
                </td>
                <td className={`whitespace-nowrap px-2 py-1 text-xs tabular-nums text-muted-foreground ${dateVisibility}`}>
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
      {pageCount > 1 && (
        <nav className="flex flex-wrap items-center justify-end gap-x-2 text-sm text-muted-foreground" aria-label="Paginação de contas">
          <span className="mr-auto text-xs">Página {result.page} de {pageCount}</span>
          {result.page > 1 && (
            <Link className={pageLinkClass} href={accountsHref({ ...filters, page: result.page === 2 ? "" : String(result.page - 1) })}>
              Página anterior
            </Link>
          )}
          {result.page < pageCount && (
            <Link className={pageLinkClass} href={accountsHref({ ...filters, page: String(result.page + 1) })}>
              Próxima página
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}

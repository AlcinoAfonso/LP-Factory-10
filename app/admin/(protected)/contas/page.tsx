import Link from "next/link";

import { AdminStatusBadge, accountStatusTone } from "@/components/admin/AdminStatusBadge";
import { EmptyState } from "@/components/ui/empty-state";
import { formatAdminDate, getParamValue } from "@/lib/admin/adminFormat";
import { listAdminAccounts } from "@/lib/admin/adapters/adminReadOnlyAdapter";
import type { AdminAccountOrder } from "@/lib/admin/adapters/adminAccountsAdapter";
import { ADMIN_PAGE_SIZE, cleanAdminSearch } from "@/lib/admin/adapters/adminReadOnlyHelpers";
import { AccountColumnFilter } from "./AccountColumnFilter";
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

const orderChoices = [
  { value: "recent", label: "Mais recentes", shortLabel: "Recentes" },
  { value: "name-asc", label: "Nome A–Z", shortLabel: "A–Z" },
  { value: "name-desc", label: "Nome Z–A", shortLabel: "Z–A" },
] as const satisfies ReadonlyArray<{ value: AdminAccountOrder; label: string; shortLabel: string }>;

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
  const selectedOrder = orderChoices.find(({ value }) => value === getParamValue(params.order)) ?? orderChoices[0];
  const order = selectedOrder.value === "recent" ? "" : selectedOrder.value;
  const filters = { q: search, niche, status, order };
  const withoutSearch = { niche, status, order };
  const withoutNiche = { q: search, status, order };
  const orderOptions = orderChoices.map(({ value, label, shortLabel }) => ({
    label,
    shortLabel,
    href: accountsHref({ ...filters, order: value === "recent" ? "" : value }),
    selected: selectedOrder.value === value,
  }));
  const criteria = [
    { label: "Conta", value: search, removeHref: accountsHref(withoutSearch) },
    { label: "Nicho", value: niche, removeHref: accountsHref(withoutNiche) },
    { label: "Status", value: status ? selectedStatus?.[1] ?? "" : "", removeHref: accountsHref({ q: search, niche, order }) },
  ].filter(({ value }) => value);
  const result = await listAdminAccounts({ search, status, niche, order: selectedOrder.value, page: Number(getParamValue(params.page)) });
  const pageCount = Math.ceil(result.total / ADMIN_PAGE_SIZE);

  return (
    <div className="space-y-3">
      <AccountListControls
        total={result.error ? null : result.total}
        criteria={criteria}
        order={orderOptions.find(({ selected }) => selected) ?? orderOptions[0]}
        orderOptions={orderOptions}
        clearHref={accountsHref({ order })}
      />

      <div className="overflow-x-auto">
        <table className="w-full divide-y divide-border text-[13px] leading-[1.125rem] xl:table-fixed">
          <thead className="bg-muted/60 text-left text-xs font-medium uppercase text-muted-foreground">
            <tr>
              <th scope="col" className="w-[38%] px-2 min-[390px]:w-2/5 min-[561px]:w-[34%] xl:w-[30%]">
                <AccountColumnFilter label="Conta" activeValue={search} otherFilters={withoutSearch} clearHref={accountsHref(withoutSearch)} />
              </th>
              <th scope="col" className="px-2 xl:w-[28%]">
                <AccountColumnFilter label="Nicho" activeValue={niche} otherFilters={withoutNiche} clearHref={accountsHref(withoutNiche)} />
              </th>
              <th scope="col" className="w-px px-1 min-[561px]:px-2 xl:w-28">
                <AccountColumnFilter
                  label="Status"
                  activeValue={status ? selectedStatus?.[1] ?? "" : ""}
                  options={accountStatusOptions.map(([value, label]) => ({
                    label,
                    href: accountsHref({ ...filters, status: value }),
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

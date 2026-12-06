import Link from "next/link";

import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminStatusBadge, accountStatusTone } from "@/components/admin/AdminStatusBadge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatAdminDate, getParamValue } from "@/lib/admin/adminFormat";
import { listAdminAccounts } from "@/lib/admin/adapters/adminReadOnlyAdapter";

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
];

export default async function AdminAccountsPage({ searchParams }: AdminAccountsPageProps) {
  const params = (await searchParams) ?? {};
  const search = getParamValue(params.q);
  const status = getParamValue(params.status);
  const result = await listAdminAccounts({ search, status });

  return (
    <div className="space-y-3">
      <AdminPageHeader
        title="Contas"
        description="Leitura operacional das contas reais da plataforma, sem mutacoes administrativas nesta etapa."
        meta={`${result.total} registro${result.total === 1 ? "" : "s"}`}
      />

      <form
        className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-2 border-b border-border pb-2 min-[561px]:grid-cols-[minmax(0,1fr)_auto_auto_auto]"
        action="/admin/contas"
        aria-label="Filtros da lista de contas"
      >
        <label className="col-span-full grid min-w-0 gap-1 min-[561px]:col-span-1">
          <span className="text-xs font-medium text-muted-foreground">Buscar</span>
          <Input className="h-11" name="q" placeholder="Nome, subdomínio ou domínio" defaultValue={search} />
        </label>

        <label className="grid min-w-0 gap-1">
          <span className="text-xs font-medium text-muted-foreground">Status</span>
          <Select className="h-11 px-2 min-[561px]:w-40" name="status" defaultValue={status}>
            {accountStatusOptions.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>

        <Button className="h-11 px-3" type="submit">
          Filtrar
        </Button>
        <Link
          className="inline-flex h-11 items-center rounded-md px-2 text-sm font-medium text-primary transition hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          href="/admin/contas"
        >
          Limpar
        </Link>
      </form>

      {result.items.length === 0 ? (
        <EmptyState
          title="Nenhuma conta encontrada"
          description="A leitura real esta conectada, mas os filtros atuais nao retornaram registros."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-border text-sm">
            <thead className="bg-muted/60 text-left text-xs font-medium uppercase text-muted-foreground">
              <tr>
                <th scope="col" className="px-2 py-2">Conta</th>
                <th scope="col" className="px-2 py-2">Status</th>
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
                    <div className="text-xs text-muted-foreground">{account.subdomain ?? "Sem subdominio"}</div>
                  </td>
                  <td className="px-2 py-1">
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
      )}
    </div>
  );
}

import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";
import { readLandingPageCreationEntry, readLandingPageManagementList } from "../../../../lib/landing-pages/persistence";
import { CreateLandingPage } from "./_components/CreateLandingPage";
import { LandingPageOrder } from "./_components/LandingPageOrder";
import { LandingPageDate, LandingPageStatus, ManagementSection, linkClass, readAuthorized, statusLabel } from "./_components/presentation";

export const maxDuration = 300;

type Query = { estado?: string | string[]; ordem?: string | string[] };

function StatusFilter({ href, current, order, states }: {
  href: string;
  current: string;
  order: string;
  states: (keyof typeof statusLabel)[];
}) {
  return (
    <form action={href} method="get" className="flex items-center gap-1">
      <input name="ordem" type="hidden" value={order} />
      <label className="min-w-0 flex-1">
        <span className="sr-only">Filtrar por estado</span>
        <Select name="estado" defaultValue={current} className="min-h-11">
          <option value="">Todos</option>
          {states.map((status) => <option key={status} value={status}>{statusLabel[status]}</option>)}
        </Select>
      </label>
      <Button type="submit" variant="secondary" className="min-h-11 px-2 font-normal">Filtrar</Button>
    </form>
  );
}

export default async function LandingPagesPage({ params, searchParams }: {
  params: Promise<{ account: string }>;
  searchParams: Promise<Query>;
}) {
  const [{ account }, query] = await Promise.all([params, searchParams]);
  const [entries, creationEntry] = await readAuthorized(Promise.all([
    readLandingPageManagementList(account), readLandingPageCreationEntry(account),
  ]));
  const href = `/a/${encodeURIComponent(account)}/landing-pages`;
  const states = [...new Set(entries.map((entry) => entry.status))];
  const status = states.find((value) => value === query.estado) ?? "";
  const order = query.ordem === "asc" ? "asc" : "desc";
  const sortDirection = order === "asc" ? "ascending" : "descending";
  const rows = entries.filter((entry) => !status || entry.status === status).sort((a, b) => {
    const byDate = new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
    return (order === "asc" ? byDate : -byDate) || a.id.localeCompare(b.id);
  });
  const filters = new URLSearchParams(status ? { estado: status } : undefined);
  const recentHref = filters.size ? `${href}?${filters}` : href;
  filters.set("ordem", "asc");
  const orderHrefs = { desc: recentHref, asc: `${href}?${filters}` };

  return (
    <ManagementSection>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold text-foreground">Landing Pages</h1>
        <CreateLandingPage account={account} landingPageId={randomUUID()} entry={creationEntry} />
      </div>

      {entries.length === 0 ? <EmptyState title="Nenhuma Landing Page ainda" /> : (
        <>
          {states.length > 1 && (
            <div className="sm:hidden"><StatusFilter href={href} current={status} order={order} states={states} /></div>
          )}
          <div className="rounded-md border border-border">
            <table className="w-full table-fixed border-collapse text-left text-[13px] leading-[1.125rem] sm:text-sm sm:leading-5">
              <caption className="sr-only">Landing Pages da conta</caption>
              <thead className="bg-muted text-foreground">
                <tr>
                  <th scope="col" className="px-2 py-2 font-medium sm:w-1/4 sm:px-3">Nome</th>
                  <th scope="col" className="hidden w-[27%] px-3 py-2 font-medium sm:table-cell">Nicho histórico</th>
                  <th scope="col" aria-sort={sortDirection} className="w-[49%] px-2 font-medium sm:hidden">
                    <div className="flex items-center justify-between gap-1">
                      <span>Estado</span>
                      <LandingPageOrder order={order} hrefs={orderHrefs} />
                    </div>
                  </th>
                  <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell sm:w-[18%]">
                    Estado
                    {states.length > 1 && <StatusFilter href={href} current={status} order={order} states={states} />}
                  </th>
                  <th scope="col" aria-sort={sortDirection} className="hidden px-3 font-medium sm:table-cell">
                    <LandingPageOrder order={order} hrefs={orderHrefs} />
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-border align-middle">
                    <th scope="row" className="px-2 py-1 text-foreground [overflow-wrap:anywhere] sm:px-3">
                      <Link href={`${href}/${row.id}`} className={`${linkClass} min-w-11 max-w-full !px-0 underline`}>
                        <span>{row.name ?? "LP sem nome"}</span>
                      </Link>
                      {row.niche && (
                        <span className="block text-xs font-normal text-muted-foreground sm:hidden">
                          <span className="sr-only">Nicho histórico: </span>{row.niche}
                        </span>
                      )}
                    </th>
                    <td className="hidden px-3 py-1 text-foreground [overflow-wrap:anywhere] sm:table-cell">{row.niche ?? "Ainda sem versão"}</td>
                    <td className="px-2 py-1 sm:px-3">
                      <LandingPageStatus status={row.status} />
                      <span className="mt-1 block text-xs text-muted-foreground sm:hidden">
                        <span className="sr-only">Última atualização: </span><LandingPageDate timestamp={row.updatedAt} />
                      </span>
                    </td>
                    <td className="hidden px-3 py-1 text-muted-foreground sm:table-cell"><LandingPageDate timestamp={row.updatedAt} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </ManagementSection>
  );
}

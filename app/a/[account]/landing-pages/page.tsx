import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";
import { readLandingPageManagementList } from "../../../../lib/landing-pages/persistence";
import { readCreativeEntry } from "../../../../lib/landing-pages/creative-dialogue-persistence";
import { CreateLandingPage } from "./_components/CreateLandingPage";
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
  const [entries, creativeEntry] = await readAuthorized(Promise.all([
    readLandingPageManagementList(account), readCreativeEntry(account),
  ]));
  const href = `/a/${encodeURIComponent(account)}/landing-pages`;
  const states = [...new Set(entries.map((entry) => entry.status))];
  const status = states.find((value) => value === query.estado) ?? "";
  const order = query.ordem === "asc" ? "asc" : "desc";
  const rows = entries.filter((entry) => !status || entry.status === status).sort((a, b) => {
    const byDate = new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
    return (order === "asc" ? byDate : -byDate) || a.id.localeCompare(b.id);
  });
  const sortHref = { pathname: href, query: { ...(status ? { estado: status } : {}), ordem: order === "asc" ? "desc" : "asc" } };
  const changeOrder = order === "asc" ? "Mais recentes primeiro" : "Mais antigas primeiro";

  return (
    <ManagementSection>
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2">
        <h1 className="text-2xl font-semibold text-foreground">Landing Pages</h1>
        <CreateLandingPage account={account} landingPageId={randomUUID()} state={creativeEntry} />
      </div>

      {entries.length === 0 ? <EmptyState title="Nenhuma Landing Page ainda" /> : (
        <>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:hidden">
            <StatusFilter href={href} current={status} order={order} states={states} />
            <Link href={sortHref} className={`${linkClass} text-sm`}>{changeOrder}</Link>
          </div>
          <div className="rounded-md border border-border">
            <table className="w-full table-fixed border-collapse text-left text-sm">
              <caption className="sr-only">Landing Pages da conta</caption>
              <thead className="bg-muted text-foreground">
                <tr>
                  <th scope="col" className="px-2 py-2 font-medium sm:w-1/4 sm:px-3">Nome</th>
                  <th scope="col" className="hidden w-[27%] px-3 py-2 font-medium sm:table-cell">Nicho histórico</th>
                  <th scope="col" className="w-[35%] px-2 py-2 font-medium sm:w-[23%] sm:px-3">
                    Estado<span className="sm:hidden"> e data</span>
                    <div className="hidden sm:block">
                      <StatusFilter href={href} current={status} order={order} states={states} />
                    </div>
                  </th>
                  <th scope="col" aria-sort={order === "asc" ? "ascending" : "descending"} className="hidden px-1 py-1 font-medium sm:table-cell">
                    <Link href={sortHref} className={linkClass}>
                      Última atualização <span aria-hidden="true">{order === "asc" ? "↑" : "↓"}</span>
                      <span className="sr-only">. {changeOrder}</span>
                    </Link>
                  </th>
                  <th scope="col" className="w-[4.25rem] px-2 py-2 font-medium sm:w-[4.75rem]">Ação</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-border align-middle">
                    <th scope="row" className="px-2 py-1 text-foreground [overflow-wrap:anywhere] sm:px-3">
                      <span className="font-medium">{row.name ?? "LP sem nome"}</span>
                      <span className="block text-xs font-normal text-muted-foreground sm:hidden">
                        <span className="sr-only">Nicho histórico: </span>{row.niche ?? "Ainda sem versão"}
                      </span>
                    </th>
                    <td className="hidden px-3 py-1 text-foreground [overflow-wrap:anywhere] sm:table-cell">{row.niche ?? "Ainda sem versão"}</td>
                    <td className="px-2 py-1 sm:px-3">
                      <LandingPageStatus status={row.status} />
                      <span className="mt-1 block text-xs text-muted-foreground sm:hidden">
                        <span className="sr-only">Última atualização: </span><LandingPageDate timestamp={row.updatedAt} />
                      </span>
                    </td>
                    <td className="hidden px-3 py-1 text-muted-foreground sm:table-cell"><LandingPageDate timestamp={row.updatedAt} /></td>
                    <td className="px-1 py-1">
                      <Link href={`${href}/${row.id}`} className={linkClass} aria-label={`Abrir ${row.name ?? "LP sem nome"}`}>Abrir</Link>
                    </td>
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

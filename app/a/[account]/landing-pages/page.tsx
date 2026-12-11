import { randomUUID } from "node:crypto";
import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";
import { readLandingPageCreationEntry, readLandingPageManagementList } from "../../../../lib/landing-pages/persistence";
import { CreateLandingPage } from "./_components/CreateLandingPage";
import { LandingPageColumnControl, LandingPageCriteria, type ListCriterion } from "./_components/LandingPageListControls";
import { LandingPageDate, LandingPageStatus, ManagementSection, linkClass, readAuthorized, statusLabel } from "./_components/presentation";

export const maxDuration = 300;

type Query = Record<string, string | string[] | undefined>;
type ListOrder = "asc" | "desc" | "nome-asc" | "nome-desc" | "nicho-asc" | "nicho-desc";

const names = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
const localDay = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "America/Sao_Paulo" });
const noVersionLabel = "Ainda sem versão";

function displayedName(name: string | null) {
  return name ?? "LP sem nome";
}

function normalizedText(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
}

function textFilter(value: Query[string]) {
  return typeof value === "string" ? value.slice(0, 160).trim() : "";
}

function dateFilter(value: Query[string]) {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : "";
}

function formattedDay(day: string) {
  return day.split("-").reverse().join("/");
}

export default async function LandingPagesPage({ params, searchParams }: {
  params: Promise<{ account: string }>;
  searchParams: Promise<Query>;
}) {
  const [{ account }, query] = await Promise.all([params, searchParams]);
  const [entries, creationEntry] = await readAuthorized(Promise.all([
    readLandingPageManagementList(account), readLandingPageCreationEntry(account),
  ]));
  const href = "/a/" + encodeURIComponent(account) + "/landing-pages";
  const states = ["draft", "archived"] as const;
  const status = query.estado === "todos" ? "todos" : states.find((value) => value === query.estado) ?? "";
  const name = textFilter(query.nome);
  const withoutVersion = query["sem-versao"] === "1";
  const niche = withoutVersion ? "" : textFilter(query.nicho);
  let from = dateFilter(query.de);
  let to = dateFilter(query.ate);
  if (from && to && from > to) [from, to] = [to, from];

  const order: ListOrder = query.ordem === "asc" || query.ordem === "nome-asc" || query.ordem === "nome-desc" ||
    query.ordem === "nicho-asc" || query.ordem === "nicho-desc" ? query.ordem : "desc";
  const nameOrder = order === "nome-asc" ? "asc" : order === "nome-desc" ? "desc" : undefined;
  const nicheOrder = order === "nicho-asc" ? "asc" : order === "nicho-desc" ? "desc" : undefined;
  const dateOrder = order === "asc" || order === "desc" ? order : undefined;
  const ascending = order.endsWith("asc");
  const sortDirection = ascending ? "ascending" : "descending";
  const nameTerm = normalizedText(name);
  const nicheTerm = normalizedText(niche);
  const rows = entries
    .filter((entry) => {
      if (status === "" && entry.status === "archived") return false;
      if (status && status !== "todos" && entry.status !== status) return false;
      if (nameTerm && !normalizedText(displayedName(entry.name)).includes(nameTerm)) return false;
      if (withoutVersion && entry.niche !== null) return false;
      if (nicheTerm && (!entry.niche || !normalizedText(entry.niche).includes(nicheTerm))) return false;
      if (!from && !to) return true;
      const day = localDay.format(new Date(entry.updatedAt));
      return (!from || day >= from) && (!to || day <= to);
    })
    .sort((a, b) => {
      let comparison: number;
      if (nameOrder) {
        comparison = names.compare(displayedName(a.name), displayedName(b.name));
      } else if (nicheOrder) {
        if (a.niche === null && b.niche !== null) return 1;
        if (b.niche === null && a.niche !== null) return -1;
        comparison = names.compare(a.niche ?? "", b.niche ?? "");
      } else {
        comparison = Date.parse(a.updatedAt) - Date.parse(b.updatedAt);
      }
      return (ascending ? comparison : -comparison) || a.id.localeCompare(b.id);
    });

  const activeQuery = {
    ordem: order === "desc" ? "" : order,
    nome: name,
    nicho: niche,
    "sem-versao": withoutVersion ? "1" : "",
    estado: status,
    de: from,
    ate: to,
  };
  function listHref(change: Partial<typeof activeQuery>) {
    const filters = new URLSearchParams(Object.entries({ ...activeQuery, ...change }).filter(([, value]) => value));
    return filters.size ? href + "?" + filters : href;
  }
  function preserved(...excluded: (keyof typeof activeQuery)[]) {
    return Object.fromEntries(Object.entries(activeQuery).filter(([key, value]) => value && !excluded.some((excludedKey) => excludedKey === key)));
  }
  function orderOptions(options: [ListOrder, string][]) {
    return options.map(([value, label]) => ({
      label, href: listHref({ ordem: value === "desc" ? "" : value }), active: order === value,
    }));
  }
  const nicheValue = withoutVersion ? noVersionLabel : niche;
  const statusValue = status === "todos" ? "Todos os estados" : status ? statusLabel[status] : "";
  const dateValue = from && to ? formattedDay(from) + " a " + formattedDay(to)
    : from ? "Desde " + formattedDay(from) : to ? "Até " + formattedDay(to) : "";
  const criteria: ListCriterion[] = [
    { column: "nome", label: "Nome", value: name, href: listHref({ nome: "" }) },
    { column: "nicho", label: "Nicho histórico", value: nicheValue, href: listHref({ nicho: "", "sem-versao": "" }) },
    { column: "estado", label: "Estado", value: statusValue, href: listHref({ estado: "" }) },
    { column: "data", label: "Última atualização", value: dateValue, href: listHref({ de: "", ate: "" }) },
  ];
  const nicheControl = {
    column: "nicho",
    label: "Nicho histórico",
    activeValue: nicheValue,
    action: href,
    preserved: preserved("nicho", "sem-versao"),
    filter: {
      kind: "text",
      name: "nicho",
      label: "Buscar pelo nicho",
      value: niche,
      extra: entries.some((entry) => entry.niche === null) ? {
        label: noVersionLabel,
        href: listHref({ nicho: "", "sem-versao": withoutVersion ? "" : "1" }),
        active: withoutVersion,
      } : undefined,
    },
    direction: nicheOrder,
    orders: orderOptions([["nicho-asc", "A–Z"], ["nicho-desc", "Z–A"]]),
  } as const;

  return (
    <ManagementSection>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 id="landing-pages-heading" tabIndex={-1} className="text-xl font-semibold text-foreground sm:text-2xl">Landing Pages</h1>
        <div className="flex items-center gap-1">
          {entries.length > 0 && <div className="sm:hidden"><LandingPageColumnControl {...nicheControl} isMobileColumns /></div>}
          <CreateLandingPage account={account} landingPageId={randomUUID()} entry={creationEntry} />
        </div>
      </div>

      <LandingPageCriteria items={criteria.filter((criterion) => criterion.value)} resultCount={rows.length} clearHref={listHref({ nome: "", nicho: "", "sem-versao": "", estado: "", de: "", ate: "" })} />

      {entries.length === 0 ? <EmptyState title="Nenhuma Landing Page ainda" /> : (
        <>
          <div className="rounded-md border border-border">
            <table className="w-full table-fixed border-collapse text-left text-[13px] leading-[1.125rem] sm:text-sm sm:leading-5">
              <caption className="sr-only">Landing Pages da conta</caption>
              <thead className="bg-muted text-foreground">
                <tr>
                  <th scope="col" aria-sort={nameOrder ? sortDirection : undefined} className="w-[40%] px-2 font-medium sm:w-1/4 sm:px-3">
                    <LandingPageColumnControl column="nome" label="Nome" activeValue={name} action={href} preserved={preserved("nome")}
                      filter={{ kind: "text", name: "nome", label: "Buscar pelo nome", value: name }}
                      direction={nameOrder} orders={orderOptions([["nome-asc", "A–Z"], ["nome-desc", "Z–A"]])} />
                  </th>
                  <th scope="col" aria-sort={nicheOrder ? sortDirection : undefined} className="hidden w-[27%] px-3 font-medium sm:table-cell">
                    <LandingPageColumnControl {...nicheControl} />
                  </th>
                  <th scope="col" className="w-[31%] px-2 font-medium sm:w-[18%] sm:px-3">
                    <LandingPageColumnControl column="estado" label="Estado" activeValue={statusValue} action={href} preserved={{}}
                      filter={{ kind: "choices", choices: [
                        { label: "Em operação", href: listHref({ estado: "" }), active: !status },
                        { label: "Todos os estados", href: listHref({ estado: "todos" }), active: status === "todos" },
                        ...states.map((value) => ({ label: statusLabel[value], href: listHref({ estado: value }), active: status === value })),
                      ] }} />
                  </th>
                  <th scope="col" aria-sort={dateOrder ? sortDirection : undefined} className="px-2 font-medium sm:px-3">
                    <LandingPageColumnControl column="data" label="Última atualização" mobileLabel="Data" activeValue={dateValue} action={href}
                      preserved={preserved("de", "ate")} filter={{ kind: "dates", from, to }}
                      direction={dateOrder} orders={orderOptions([["desc", "Mais recentes"], ["asc", "Mais antigas"]])} />
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-border align-middle">
                    <th scope="row" className="px-2 py-1 text-foreground [overflow-wrap:anywhere] sm:px-3">
                      <Link href={href + "/" + row.id} className={linkClass + " min-w-11 max-w-full !px-0 underline"}>
                        <span>{displayedName(row.name)}</span>
                      </Link>
                      <span className="block text-xs font-normal text-muted-foreground sm:hidden">
                        <span className="sr-only">Nicho histórico: </span>{row.niche ?? noVersionLabel}
                      </span>
                    </th>
                    <td className="hidden px-3 py-1 text-foreground [overflow-wrap:anywhere] sm:table-cell">{row.niche ?? noVersionLabel}</td>
                    <td className="px-2 py-1 [overflow-wrap:anywhere] sm:px-3"><LandingPageStatus status={row.status} /></td>
                    <td className="px-2 py-1 text-xs text-muted-foreground sm:px-3 sm:text-sm"><LandingPageDate timestamp={row.updatedAt} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length === 0 && <EmptyState title="Nenhuma Landing Page encontrada"
            action={!status && entries.some((entry) => entry.status === "archived") && (
              <Link className={linkClass} href={listHref({ estado: "archived", nome: "", nicho: "", "sem-versao": "", de: "", ate: "" })}>
                Ver arquivadas
              </Link>
            )} />}
        </>
      )}
    </ManagementSection>
  );
}

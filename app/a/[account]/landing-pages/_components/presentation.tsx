import type { ReactNode } from "react";
import { notFound } from "next/navigation";

const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});

export const linkClass = "inline-flex min-h-11 items-center gap-1 rounded-md px-2 font-medium text-brand-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-primary";
export const statusLabel = { draft: "Rascunho", archived: "Arquivada" };

export async function readAuthorized<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof Error && error.message === "landing_page_access_denied") notFound();
    throw error;
  }
}

export function ManagementSection({ children }: { children: ReactNode }) {
  return <main className="mx-auto max-w-6xl space-y-4 px-3 py-5 sm:px-4">{children}</main>;
}

export function LandingPageStatus({ status }: { status: keyof typeof statusLabel }) {
  return <span className="inline-block rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-foreground">{statusLabel[status]}</span>;
}

export function LandingPageDate({ timestamp }: { timestamp: string }) {
  return <time dateTime={timestamp}>{dateFormat.format(new Date(timestamp))}</time>;
}

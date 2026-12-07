import { createHash } from "node:crypto";

export type GoogleFontReference = { url: string; path: string };

export function googleFontReference(value: string): GoogleFontReference | undefined {
  if (value.length > 2048 || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.origin !== "https://fonts.googleapis.com" || url.username || url.password || url.hash ||
      !["/css2", "/css"].includes(url.pathname) ||
      [...url.searchParams.keys()].some((key) => key !== "family" && key !== "display")) return;
  url.searchParams.sort();
  const canonical = url.href;
  return { url: canonical, path: "fonts/google/" + createHash("sha256").update(canonical).digest("hex") + ".css" };
}

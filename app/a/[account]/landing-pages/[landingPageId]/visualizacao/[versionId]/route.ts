import { readLandingPagePreviewPackage } from "../../../../../../../lib/landing-pages/persistence";
import { previewLimits, renderIsolatedLandingPagePreview } from "../../../../../../../lib/landing-pages/preview-document";

const headers = {
  "Cache-Control": "private, no-store",
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": [
    "default-src 'none'",
    "sandbox allow-scripts",
    "script-src 'unsafe-inline' data:",
    "style-src 'unsafe-inline' data:",
    "img-src data:",
    "media-src data:",
    "font-src data:",
    "connect-src 'none'",
    "webrtc 'block'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
  ].join("; "),
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-DNS-Prefetch-Control": "off",
  "X-Frame-Options": "SAMEORIGIN",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

function unavailable(status: 404 | 503) {
  const message = status === 404
    ? "Visualização indisponível."
    : "Não foi possível carregar a visualização. Atualize a página para tentar novamente.";
  return new Response(
    `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Visualização privada</title><body style="font:16px system-ui;padding:12px"><p>${message}</p></body></html>`,
    { status, headers },
  );
}

export async function GET(request: Request, { params }: {
  params: Promise<{ account: string; landingPageId: string; versionId: string }>;
}) {
  if (request.headers.get("sec-fetch-dest") !== "iframe" || request.headers.get("sec-fetch-site") !== "same-origin") {
    return unavailable(404);
  }
  try {
    const { account, landingPageId, versionId } = await params;
    const delivery = await readLandingPagePreviewPackage(account, landingPageId, versionId, previewLimits);
    if (!delivery) return unavailable(404);
    const html = await renderIsolatedLandingPagePreview(delivery.entryFile, delivery.files);
    return new Response(html, { headers });
  } catch (error) {
    if (error instanceof Error && error.message === "landing_page_access_denied") return unavailable(404);
    console.warn(JSON.stringify({ scope: "landing_pages", event: "private_preview_unavailable" }));
    return unavailable(503);
  }
}

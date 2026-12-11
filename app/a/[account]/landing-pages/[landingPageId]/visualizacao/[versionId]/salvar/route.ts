import { manualLandingPageEditEnabled } from "../../../../../../../../lib/landing-pages/manual-edit-environment";
import { manualEditSaveLimit, manualEditSaveSchema } from "../../../../../../../../lib/landing-pages/manual-edit-protocol";
import { saveManualEdit } from "../../../../../../../../lib/landing-pages/save-manual-edit";

export const maxDuration = 300;

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

async function readBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode()) as unknown;
      size += value.byteLength;
      if (size > manualEditSaveLimit.bytes) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request, { params }: {
  params: Promise<{ account: string; landingPageId: string; versionId: string }>;
}) {
  if (!manualLandingPageEditEnabled() || request.headers.get("sec-fetch-site") !== "same-origin" ||
      request.headers.get("origin") !== new URL(request.url).origin) return new Response(null, { status: 404, headers });
  if (request.headers.get("content-type") !== "application/json") return new Response(null, { status: 415, headers });
  const input = manualEditSaveSchema.safeParse(await readBody(request));
  if (!input.success) return new Response(null, { status: 422, headers });
  try {
    const { account, landingPageId, versionId } = await params;
    const result = await saveManualEdit(account, landingPageId, versionId, input.data.requestId, input.data.changes);
    return Response.json(result, { headers });
  } catch (error) {
    const code = error instanceof Error ? error.message : "landing_page_save_failed";
    if (code === "landing_page_archived") return new Response(null, { status: 409, headers });
    if (["landing_page_not_found", "landing_page_access_denied", "landing_page_invalid_id"].includes(code)) {
      return new Response(null, { status: 404, headers });
    }
    if (["landing_page_manual_not_reproducible", "landing_page_invalid_delivery", "landing_page_version_conflict"].includes(code)) {
      return new Response(null, { status: 422, headers });
    }
    console.warn(JSON.stringify({ scope: "landing_pages", event: "manual_edit_save_failed" }));
    return new Response(null, { status: 503, headers });
  }
}

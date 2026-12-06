import { after } from "next/server";
import { completeCreativeBackground } from "../../../../lib/landing-pages/creative-background";
import { completeCreativeAgents } from "../../../../lib/landing-pages/creative-agents";
import { creativeWebhookKey, readCreativeWebhook } from "../../../../lib/landing-pages/creative-webhook";
import { resolveOpenAiWorkloadEnvironment } from "../../../../lib/openai-workloads";
import { createServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  const key = creativeWebhookKey();
  if (!key) return new Response(null, { status: 503 });
  const event = readCreativeWebhook(Buffer.from(await request.arrayBuffer()), request.headers, key);
  if (!event) return new Response(null, { status: 400 });
  const sessionId = "sessionId" in event ? event.sessionId : undefined;
  if (!event.responseId && !sessionId) return new Response(null, { status: 204 });

  const environment = resolveOpenAiWorkloadEnvironment();
  if (sessionId && environment !== "production") return new Response(null, { status: 204 });
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (environment === "unknown" || !apiKey) return new Response(null, { status: 503 });
  const client = createServiceClient();
  const completion = (sessionId
    ? completeCreativeAgents(client, apiKey, sessionId)
    : completeCreativeBackground(client, apiKey, environment, event.responseId!)).catch(() => {
    console.warn(JSON.stringify({ event: "landing_page_creative_background", outcome: "webhook_retry" }));
    return false;
  });
  // Keep the same Vercel invocation running if the sender can't wait for upload.
  // A 503 preserves redelivery even if this invocation later stops.
  after(async () => { await completion; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const acknowledged = await Promise.race([
    completion,
    new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), 2_000); }),
  ]);
  clearTimeout(timer);
  return new Response(null, { status: acknowledged ? 204 : 503 });
}

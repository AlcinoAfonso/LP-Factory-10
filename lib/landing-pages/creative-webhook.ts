import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const creativeResponseId = z.string().regex(/^resp_[A-Za-z0-9_-]+$/);
export const creativeAgentSessionId = z.string().regex(/^sess_[A-Za-z0-9_-]+$/).max(128);

const eventSchema = z.object({ type: z.string(), data: z.unknown() });
const responseEventSchema = z.object({ id: creativeResponseId });
const terminalEvents = new Set([
  "response.completed", "response.failed", "response.incomplete", "response.cancelled",
]);
const sessionEvents = new Set(["agent.session.created", "agent.session.action_required", "agent.session.idle", "agent.session.failed"]);

export function creativeWebhookKey(secret = process.env.OPENAI_D23_WEBHOOK_SECRET) {
  const match = /^whsec_([A-Za-z0-9+/]+={0,2})$/.exec(secret?.trim() ?? "");
  if (!match) return null;
  const key = Buffer.from(match[1], "base64");
  return key.length >= 16 ? key : null;
}

export function readCreativeWebhook(body: Buffer, headers: Headers, key: Buffer, now = Date.now()) {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  if (!id || !timestamp || !signatures || !/^\d+$/.test(timestamp) ||
      Math.abs(now - Number(timestamp) * 1000) > 300_000) return null;

  const expected = createHmac("sha256", key).update(id + "." + timestamp + ".").update(body).digest();
  const verified = signatures.split(/\s+/).some((signature) => {
    const match = /^v1,([A-Za-z0-9+/]+={0,2})$/.exec(signature);
    if (!match) return false;
    const bytes = Buffer.from(match[1], "base64");
    return bytes.length === expected.length && timingSafeEqual(bytes, expected);
  });
  if (!verified) return null;

  try {
    const { type, data } = eventSchema.parse(JSON.parse(body.toString("utf8")));
    if (sessionEvents.has(type)) {
      return { sessionId: z.object({ id: creativeAgentSessionId }).parse(data).id, responseId: null };
    }
    return { responseId: terminalEvents.has(type) ? responseEventSchema.parse(data).id : null };
  } catch {
    return null;
  }
}

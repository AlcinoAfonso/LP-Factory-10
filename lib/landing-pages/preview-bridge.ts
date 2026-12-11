import { previewFrameConnect, type PreviewRequest } from "./preview-protocol";
import { manualEditQuery } from "./manual-edit-protocol";

type FileMessage = { type: "file"; id: number; request: PreviewRequest };
// Bound simultaneous downloads while allowing the whole manifest to be traversed.
const concurrentReads = 6;

function isFileMessage(message: Partial<FileMessage>): message is FileMessage {
  if (message?.type !== "file" || !Number.isSafeInteger(message.id) || !message.request) return false;
  const { request } = message;
  return request.kind === "entry" || (typeof request.path === "string" && request.path.length > 0 &&
    ["asset", "style", "script", "module"].includes(request.kind));
}

export function connectLandingPagePreview(frame: Window, previewPath: string, onFailure: () => void, editPort?: MessagePort) {
  const channel = new MessageChannel();
  const abort = new AbortController();
  const queue: FileMessage[] = [];
  let inFlight = 0;

  function close() {
    abort.abort();
    queue.length = 0;
    channel.port1.close();
  }

  async function read({ id, request }: FileMessage) {
    try {
      const url = new URL(previewPath + "/arquivo", window.location.origin);
      url.searchParams.set("kind", request.kind);
      if (editPort && request.kind === "entry") url.searchParams.set(manualEditQuery, "1");
      if (request.kind !== "entry") url.searchParams.set("path", request.path);
      const response = await fetch(url, {
        signal: abort.signal, credentials: "same-origin", cache: "no-store", redirect: "error",
      });
      const erasedImage = request.kind === "asset" && response.status === 410
        && response.headers.get("X-Landing-Page-Asset-Erased") === "1";
      if (!response.ok && !erasedImage) throw new Error("preview_file_unavailable");
      if (request.kind === "asset" || request.kind === "script") {
        const bytes = await response.arrayBuffer();
        const contentType = response.headers.get("X-Landing-Page-Content-Type");
        channel.port1.postMessage({ id, bytes, contentType }, [bytes]);
      } else {
        channel.port1.postMessage({ id, template: await response.json() });
      }
    } catch {
      if (!abort.signal.aborted) channel.port1.postMessage({ id, failed: true });
    } finally {
      inFlight--;
      advance();
    }
  }

  function advance() {
    while (!abort.signal.aborted && inFlight < concurrentReads && queue.length) {
      inFlight++;
      void read(queue.shift()!);
    }
  }

  channel.port1.onmessage = ({ data }) => {
    if (data?.type === "ready" || data?.type === "failed") {
      close();
      if (data.type === "failed") onFailure();
    } else if (isFileMessage(data)) {
      queue.push(data);
      advance();
    }
  };

  // An opaque origin needs "*". The target is this exact iframe window and receives only a port.
  frame.postMessage(previewFrameConnect, "*", editPort ? [channel.port2, editPort] : [channel.port2]);
  return close;
}

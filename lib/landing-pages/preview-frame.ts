import { previewFrameConnect } from "./preview-protocol";
import { installManualEdit } from "./manual-edit-frame";

// Runs in the opaque child before any authored code. Only the dedicated port carries files.
const loadPreview = (editing: boolean) => String.raw`
${editing ? installManualEdit : ""}  const connect = ${JSON.stringify(previewFrameConnect)};
  addEventListener("message", async function start(event) {
    if (event.source !== parent || event.data !== connect || !event.ports[0]${editing ? " || !event.ports[1]" : ""}) return;
    removeEventListener("message", start);
    const port = event.ports[0];
    const requests = new Map();
    const urls = new Map();
    const createdUrls = new Set();
    const imports = new Map();
    let sequence = 0;

    port.onmessage = ({data: message}) => {
      const pending = requests.get(message.id);
      if (!pending) return;
      requests.delete(message.id);
      if (message.failed) pending.reject(new Error("preview_file_unavailable"));
      else pending.resolve(message);
    };

    function read(request) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        requests.set(id, {resolve, reject});
        port.postMessage({type: "file", id, request});
      });
    }

    function register(template) {
      for (const item of template.imports) if (!imports.has(item.specifier)) imports.set(item.specifier, item.path);
      return template;
    }

    async function replaceReferences(template, ancestors = []) {
      const replacements = new Map();
      const references = template.references;
      async function replace(reference) {
        replacements.set(reference.marker, await resourceUrl(reference, ancestors));
      }
      async function replaceStyles() {
        // Keep one CSS ancestry at a time so a cycle cannot wait on a sibling's in-flight URL.
        for (const reference of references) if (reference.kind === "style") await replace(reference);
      }
      await Promise.all([replaceStyles(), ...references.filter(ref => ref.kind !== "style").map(replace)]);
      return template.text.replace(/__D23_[0-9a-f]{32}_[0-9]+__/g, marker => replacements.get(marker) ?? marker);
    }

    function resourceUrl(request, ancestors = []) {
      const key = request.kind + ":" + request.path;
      if (ancestors.includes(key)) throw new Error("preview_cyclic_stylesheet");
      if (!urls.has(key)) urls.set(key, buildResourceUrl(request, [...ancestors, key]));
      return urls.get(key);
    }

    async function buildResourceUrl(request, ancestors) {
      const result = await read(request);
      let parts = [result.bytes];
      let type = request.kind === "script" ? "text/javascript" : result.contentType;
      if (request.kind === "style") {
        parts = [await replaceReferences(result.template, ancestors)];
        type = "text/css";
      } else if (request.kind === "module") {
        parts = [register(result.template).text];
        type = "text/javascript";
      }
      const url = URL.createObjectURL(new Blob(parts, {type}));
      createdUrls.add(url);
      return url;
    }

    function releaseUrls() {
      for (const url of createdUrls) URL.revokeObjectURL(url);
      createdUrls.clear();
    }

    try {
      const entry = register((await read({kind: "entry"})).template);
      const markup = await replaceReferences(entry);
      const resolvedImports = new Map();
      // Iteration includes imports added by modules and terminates on module cycles.
      for (const [specifier, path] of imports) {
        resolvedImports.set(specifier, await resourceUrl({kind: "module", path}));
      }
      const importMap = JSON.stringify({imports: Object.fromEntries(resolvedImports)});
      const documentHtml = markup.replace(entry.importMapMarker, () => importMap);
      port.postMessage({type: "ready"});
      port.close();
      document.open();
${editing ? "      const editReady = installManualEdit(event.ports[1], documentHtml);\n" : ""}      document.write(documentHtml);
      document.close();
${editing ? "      editReady();\n" : ""}      addEventListener("pagehide", releaseUrls, {once: true});
    } catch {
      releaseUrls();
      const status = document.querySelector("p");
      if (status) status.textContent = "Não foi possível carregar a visualização.";
      port.postMessage({type: "failed"});
      port.close();
    }
  });
`;

export function renderPreviewFrame(editing = false) {
  const child = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="font:16px system-ui;padding:12px"><p role="status">Carregando visualização…</p><script>${loadPreview(editing)}</script></body></html>`
    .replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  // frame-src on this containing document blocks the child's self-navigation to the network.
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Visualização privada</title><style>html,body,iframe{display:block;width:100%;height:100%;margin:0;border:0;overflow:hidden}</style></head><body><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="Landing Page" srcdoc="${child}"></iframe><script>
const connect = ${JSON.stringify(previewFrameConnect)};
addEventListener("message", function connectFrame(event) {
  if (event.source !== parent || event.data !== connect || !event.ports[0]${editing ? " || !event.ports[1]" : ""}) return;
  removeEventListener("message", connectFrame);
  document.querySelector("iframe").contentWindow.postMessage(connect, "*", [event.ports[0]${editing ? ", event.ports[1]" : ""}]);
});
</script></body></html>`;
}

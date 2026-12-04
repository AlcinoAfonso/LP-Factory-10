import preflight from "../lib/landing-pages/agents-preview-preflight.js";

const { checkD23aPreview, d23aPreviewEnabled } = preflight;

if (d23aPreviewEnabled()) {
  console.info("[D23A Preview] OpenAI preflight:", await checkD23aPreview());
}

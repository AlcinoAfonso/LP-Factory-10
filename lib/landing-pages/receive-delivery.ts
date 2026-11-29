import "server-only";

import { saveLandingPageVersion, type VersionDelivery } from "./persistence";
import { renderIsolatedLandingPagePreview } from "./preview-document";

export async function receiveLandingPageDelivery(
  accountSubdomain: string,
  landingPageId: string,
  delivery: VersionDelivery,
) {
  if (!delivery.tasks || typeof delivery.tasks !== "object" || Array.isArray(delivery.tasks) ||
      !delivery.contextSnapshot || typeof delivery.contextSnapshot !== "object" || Array.isArray(delivery.contextSnapshot) ||
      !["ai_generation", "ai_adjustment", "manual_edit", "recovery"].includes(delivery.origin)) {
    throw new Error("landing_page_invalid_delivery");
  }

  // Validate the reproducible document before keeping the original delivery as a new version.
  await renderIsolatedLandingPagePreview(delivery.entryFile, delivery.files);
  return saveLandingPageVersion(accountSubdomain, landingPageId, delivery);
}

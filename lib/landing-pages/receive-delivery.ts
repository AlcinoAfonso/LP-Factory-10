import "server-only";

import { saveLandingPageVersion, type VersionDelivery } from "./persistence";
import { validatePreviewReferences } from "./preview-document";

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

  await validatePreviewReferences(delivery.entryFile, delivery.files);
  return saveLandingPageVersion(accountSubdomain, landingPageId, delivery);
}

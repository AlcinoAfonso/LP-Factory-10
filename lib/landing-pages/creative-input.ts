import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { COMMUNICATION_CATEGORIES } from "../communication-base/catalog";
import { CREDENTIAL_PATTERN } from "../communication-base/ai-core";
import { readCommunicationBase } from "../communication-base/adapters/communicationBaseAdapter";
import { readCommunicationDefinitions } from "../communication-base/adapters/communicationCatalogAdapter";
import { COMMUNICATION_MATERIAL_BUCKET, imageExtension, ownsMaterialPath, parseCommunicationMaterials } from "../communication-base/materials";
import type { createServiceClient } from "../supabase/service";
import type { CreativePage } from "./creative-responses";
import { creationBriefSchema } from "./task-definition";

type Client = ReturnType<typeof createServiceClient>;
const imageSource = z.object({
  itemId: z.uuid(), path: z.string(), originalPath: z.string(),
  contentType: z.enum(["image/png", "image/jpeg", "image/webp"]), digest: z.hash("sha256"),
});
export const creativeInputSnapshot = z.object({
  brief: creationBriefSchema,
  base: z.object({
    version: z.number().int().positive(),
    sections: z.array(z.object({
      category: z.enum(COMMUNICATION_CATEGORIES), key: z.string(), label: z.string(), value: z.json(),
      facts: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
      origin: z.string(),
    })),
  }).nullable(),
  images: z.array(imageSource),
});
export type CreativeInputSnapshot = z.infer<typeof creativeInputSnapshot>;
type ImageSource = z.infer<typeof imageSource>;
type Brief = z.infer<typeof creationBriefSchema>;

// The pre-commercial sharing approval is narrower than eligibility to edit Landing Pages.
export function creativeBaseSharingAllowed(accountId: string) {
  return (process.env.D23_CREATIVE_BASE_SHARING_ACCOUNTS ?? "").split(",")
    .some((id) => id.trim() === accountId);
}

async function readImage(client: Client, accountId: string, itemId: string, path: string, mime: string) {
  if (!ownsMaterialPath(accountId, itemId, path)) throw new Error("landing_page_base_material_scope_invalid");
  const { data, error } = await client.storage.from(COMMUNICATION_MATERIAL_BUCKET).download(path);
  if (!data || error) throw new Error("landing_page_base_material_unavailable");
  const bytes = Buffer.from(await data.arrayBuffer());
  const extension = imageExtension(bytes, mime);
  if (!extension) throw new Error("landing_page_base_material_invalid");
  return { bytes, extension, digest: createHash("sha256").update(bytes).digest("hex") };
}

export async function prepareCreativeInput(client: Client, accountId: string, brief: Brief) {
  if (!creativeBaseSharingAllowed(accountId)) throw new Error("landing_page_base_sharing_unavailable");
  const definitions = await readCommunicationDefinitions();
  if (!definitions.ok) throw new Error("landing_page_base_context_unavailable");
  const base = await readCommunicationBase(accountId, definitions.value);
  if (!base.ok || (base.value && base.value.accountId !== accountId)) throw new Error("landing_page_base_context_unavailable");

  const sections: NonNullable<CreativeInputSnapshot["base"]>["sections"] = [];
  const images: ImageSource[] = [];
  const media: { path: string; url: string }[] = [];
  for (const definition of definitions.value) {
    const section = base.value?.sections[definition.key];
    if (!section) continue;
    const category = definition.stage === 1 ? "business" : definition.stage === 3 ? "materials" : "intelligence";
    const descriptor = { category, key: definition.key, label: definition.label, origin: section.origin } as const;
    if (section.format !== "material_items") {
      sections.push({ ...descriptor, value: z.json().parse(section.value),
        ...(section.facts && { facts: section.facts.map((fact) => ({ ...fact })) }),
      });
      continue;
    }
    if (section.origin !== "user_confirmed") continue;
    const items = parseCommunicationMaterials(section.value);
    if (!items) throw new Error("landing_page_base_material_invalid");
    const values = [];
    for (const item of items) {
      const { source, ...metadata } = item;
      if (source.type === "private") {
        const contentType = imageSource.shape.contentType.parse(source.mime);
        const image = await readImage(client, accountId, item.id, source.path, contentType);
        const path = "assets/base/" + item.id + "." + image.extension;
        const existing = images.find((entry) => entry.path === path);
        if (existing && (existing.originalPath !== source.path || existing.digest !== image.digest)) {
          throw new Error("landing_page_base_material_conflict");
        }
        if (!existing) {
          images.push({ itemId: item.id, path, originalPath: source.path, contentType, digest: image.digest });
          media.push({ path, url: "data:" + contentType + ";base64," + image.bytes.toString("base64") });
        }
        values.push({ ...metadata, arquivo: path });
      } else {
        values.push({ ...metadata, ...(source.type === "link" ? { url: source.url } : { texto: source.text }) });
      }
    }
    sections.push({ ...descriptor, value: values });
  }

  const snapshot = creativeInputSnapshot.parse({ brief, base: base.value && { version: base.value.version, sections }, images });
  if (CREDENTIAL_PATTERN.test(JSON.stringify(snapshot))) throw new Error("landing_page_base_context_ineligible");
  const input = [
    { type: "input_text" as const, text: JSON.stringify({
      nicho: snapshot.brief.officialNiche.description, tarefas: snapshot.brief.tasks, baseDeComunicacao: snapshot.base,
    }) },
    ...media.flatMap(({ path, url }) => [
      { type: "input_text" as const, text: JSON.stringify({ arquivo: path }) },
      { type: "input_image" as const, image_url: url, detail: "auto" as const },
    ]),
  ];
  return { snapshot, input };
}

export function selectCreativeImages(page: CreativePage, snapshot: CreativeInputSnapshot) {
  const sources = new Map(snapshot.images.map((source) => [source.path, source]));
  const paths = page.baseImagePaths ?? [];
  if (new Set(paths).size !== paths.length || page.files.some(({ path }) => sources.has(path))) {
    throw new Error("landing_page_invalid_delivery");
  }
  return paths.map((path) => {
    const source = sources.get(path);
    if (!source) throw new Error("landing_page_invalid_delivery");
    return source;
  });
}

export async function materializeCreativeImages(client: Client, accountId: string, page: CreativePage, images: readonly ImageSource[]) {
  const files = [...page.files];
  for (const image of images) {
    const original = await readImage(client, accountId, image.itemId, image.originalPath, image.contentType);
    if (original.digest !== image.digest) throw new Error("landing_page_base_material_changed");
    files.push({ path: image.path, contentType: image.contentType, data: original.bytes });
  }
  return { ...page, files };
}

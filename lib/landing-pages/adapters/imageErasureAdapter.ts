import "server-only";
import { COMMUNICATION_MATERIAL_BUCKET, ownsMaterialPath, parseCommunicationMaterials } from "../../communication-base/materials";
import type { createServiceClient } from "../../supabase/service";
import {
  approvedImageDigest, erasedDigestKey, erasedVersionImageKey,
  imageDigestsInFile, imageErasureAccount, landingPageFilesBucket,
} from "../image-erasure";
import { exactStorageObject, withImageWriteGate } from "./imageErasureStorage";

type Client = Pick<ReturnType<typeof createServiceClient>, "from" | "storage">;
type Bucket = ReturnType<Client["storage"]["from"]>;
type Target = Readonly<{ key: string; marker?: string }>;
type ImageRequest = Readonly<{ accountId: string; digest: string; caseId: string; apply: boolean; unversionedBucketsVerified?: boolean }>;
type BaseRow = { sections_json: Record<string, unknown>; version: number };
const pageSize = 100;

async function* imageObjects(bucket: Bucket, prefix: string, lowerDirsAreVersions: boolean): AsyncGenerator<string> {
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await bucket.list(prefix, { limit: pageSize, offset, sortBy: { column: "name", order: "asc" } });
    if (error || !data) throw new Error("image_erasure_inventory_failed");
    for (const object of data) {
      if (!object.name || /[/\\]/.test(object.name) || object.name === "." || object.name === "..") {
        throw new Error("image_erasure_inventory_failed");
      }
      const key = `${prefix}/${object.name}`;
      if (object.id === null) {
        if (!lowerDirsAreVersions || imageErasureAccount.test(object.name)) {
          yield* imageObjects(bucket, key, lowerDirsAreVersions && prefix.split("/").length < 2);
        }
      } else {
        yield key;
      }
    }
    if (data.length < pageSize) return;
  }
}

async function matchingObjects(bucket: Bucket, request: ImageRequest, versions: boolean) {
  const targets: Target[] = [];
  for await (const key of imageObjects(bucket, request.accountId, versions)) {
    const { data, error } = await bucket.download(key);
    if (error || !data) throw new Error("image_erasure_inventory_failed");
    const [fileDigest, ...embeddedDigests] = imageDigestsInFile(new Uint8Array(await data.arrayBuffer()));
    if (fileDigest !== request.digest) {
      if (versions && embeddedDigests.includes(request.digest)) {
        throw new Error("image_erasure_embedded_copy");
      }
      continue;
    }
    if (!versions) {
      targets.push({ key });
      continue;
    }
    const [, landingPageId, versionId, ...path] = key.split("/");
    if (!imageErasureAccount.test(landingPageId) || !imageErasureAccount.test(versionId) || !path.length) {
      throw new Error("image_erasure_inventory_failed");
    }
    targets.push({ key, marker: erasedVersionImageKey(request.accountId, versionId, path.join("/")) });
  }
  return targets;
}

async function readBase(client: Client, accountId: string) {
  const { data, error } = await client.from("account_communication_bases").select("sections_json,version")
    .eq("account_id", accountId).maybeSingle<BaseRow>();
  if (error) throw new Error("image_erasure_base_read_failed");
  return data;
}

function removeBaseReferences(row: BaseRow | null, accountId: string, originals: readonly Target[]) {
  const paths = new Set(originals.map(original => original.key));
  const sections = { ...row?.sections_json };
  let count = 0;
  for (const [key, section] of Object.entries(sections)) {
    if (!section || typeof section !== "object" || !("format" in section) || section.format !== "material_items") continue;
    if (!("value" in section) || !Array.isArray(section.value)) throw new Error("image_erasure_base_invalid");
    const items = parseCommunicationMaterials(section.value);
    if (!items) throw new Error("image_erasure_base_invalid");
    if (items.some(item => item.source.type === "private" && !ownsMaterialPath(accountId, item.id, item.source.path))) {
      throw new Error("image_erasure_base_invalid");
    }
    const matches = new Set(items.flatMap(item => item.source.type === "private" && paths.has(item.source.path) ? [item.id] : []));
    if (!matches.size) continue;
    // Keep untouched entries as stored, including metadata from older versions of the format.
    const stored = section.value as Array<{ id: string }>;
    sections[key] = { ...section, value: stored.filter(item => !matches.has(item.id)) };
    count += matches.size;
  }
  return { sections, count };
}

async function detachFromBase(client: Client, accountId: string, originals: readonly Target[]) {
  if (!originals.length) return 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await readBase(client, accountId);
    if (!row) return 0;
    const { sections, count } = removeBaseReferences(row, accountId, originals);
    // Fence any upload that read this Base revision but has not yet attached its file.
    const { data, error } = await client.from("account_communication_bases")
      .update({ sections_json: sections, version: row.version + 1, updated_at: new Date().toISOString() })
      .eq("account_id", accountId).eq("version", row.version).maxAffected(1).select("account_id").maybeSingle();
    if (error) throw new Error("image_erasure_base_write_failed");
    if (data) return count;
  }
  throw new Error("image_erasure_base_changed");
}

async function ensureMarker(bucket: Bucket, key: string, caseId: string) {
  if (await exactStorageObject(bucket, key)) return;
  const { error } = await bucket.upload(key, JSON.stringify({ caseId }), { contentType: "application/json", upsert: false });
  if (error && !await exactStorageObject(bucket, key)) throw new Error("image_erasure_marker_failed");
}

async function eraseObjects(bucket: Bucket, targets: readonly Target[]) {
  for (let index = 0; index < targets.length; index += pageSize) {
    const keys = targets.slice(index, index + pageSize).map(target => target.key);
    const { error } = await bucket.remove(keys);
    if (error) throw new Error("image_erasure_delete_failed");
    for (const key of keys) {
      if (await exactStorageObject(bucket, key)) throw new Error("image_erasure_delete_unverified");
    }
  }
}

export async function eraseLandingPageImage(client: Client, request: ImageRequest) {
  const { accountId, digest, caseId, apply } = request;
  if (!imageErasureAccount.test(accountId) || !approvedImageDigest.test(digest) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/.test(caseId)) {
    throw new Error("image_erasure_invalid_request");
  }
  const { data: account, error } = await client.from("accounts").select("id").eq("id", accountId).maybeSingle();
  if (error || !account) throw new Error("image_erasure_account_unavailable");
  const statuses = await Promise.all([COMMUNICATION_MATERIAL_BUCKET, landingPageFilesBucket].map(async name => {
    const { data, error: bucketError } = await client.storage.getBucket(name);
    if (bucketError || !data || data.public !== false) throw new Error("image_erasure_bucket_unavailable");
    return "versioning_status" in data ? data.versioning_status
      : "versioningStatus" in data ? data.versioningStatus : undefined;
  }));
  const versioning = statuses.some(status => status !== undefined && status !== "DISABLED") ? "versioned"
    : statuses.every(status => status === "DISABLED") ? "disabled" : "unconfirmed";
  if (apply && (versioning === "versioned" || (versioning === "unconfirmed" && !request.unversionedBucketsVerified))) {
    throw new Error("image_erasure_bucket_versioning_unverified");
  }
  if (!apply) {
    const [originals, copies] = await Promise.all([
      matchingObjects(client.storage.from(COMMUNICATION_MATERIAL_BUCKET), request, false),
      matchingObjects(client.storage.from(landingPageFilesBucket), request, true),
    ]);
    const base = await readBase(client, accountId);
    return { state: "preview", baseReferences: removeBaseReferences(base, accountId, originals).count,
      baseFiles: originals.length, versionFiles: copies.length, versioning,
      previouslyMarked: await exactStorageObject(client.storage.from(landingPageFilesBucket), erasedDigestKey(accountId, digest)) } as const;
  }
  return withImageWriteGate(client, accountId, "erase", () => eraseInventory(client, request));
}

async function eraseInventory(client: Client, request: ImageRequest) {
  const { accountId, digest, caseId } = request;
  const baseBucket = client.storage.from(COMMUNICATION_MATERIAL_BUCKET);
  const pageBucket = client.storage.from(landingPageFilesBucket);
  const digestKey = erasedDigestKey(accountId, digest);
  let baseReferences = 0;
  let baseFiles = 0;
  let versionFiles = 0;
  for (let pass = 0; pass < 3; pass++) {
    const [originals, copies] = await Promise.all([
      matchingObjects(baseBucket, request, false), matchingObjects(pageBucket, request, true),
    ]);
    if (!originals.length && !copies.length) {
      if (!await exactStorageObject(pageBucket, digestKey)) throw new Error("image_erasure_no_matching_file");
      return { state: "verified", baseReferences, baseFiles, versionFiles } as const;
    }
    await ensureMarker(pageBucket, digestKey, caseId);
    for (const { marker } of copies) {
      if (marker) await ensureMarker(pageBucket, marker, caseId);
    }
    baseReferences += await detachFromBase(client, accountId, originals);
    await eraseObjects(baseBucket, originals);
    await eraseObjects(pageBucket, copies);
    baseFiles += originals.length;
    versionFiles += copies.length;
  }
  throw new Error("image_erasure_repeat_required");
}

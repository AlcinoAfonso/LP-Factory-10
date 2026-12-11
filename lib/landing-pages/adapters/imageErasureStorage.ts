import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { erasedDigestKey, erasedImageDigestPrefix, erasedImagePrefix, landingPageFilesBucket } from "../image-erasure";

type StorageBucket = ReturnType<SupabaseClient["storage"]["from"]>;

export async function exactStorageObject(bucket: StorageBucket, key: string) {
  const separator = key.lastIndexOf("/");
  const name = key.slice(separator + 1);
  const { data, error } = await bucket.list(key.slice(0, separator), { search: name });
  if (error || !data) throw new Error("image_erasure_storage_unavailable");
  return data.some(object => object.id !== null && object.name === name);
}

export async function isErasedImage(client: Pick<SupabaseClient, "storage">, accountId: string, digest: string) {
  return exactStorageObject(client.storage.from(landingPageFilesBucket), erasedDigestKey(accountId, digest));
}

export async function assertNoErasedFile(client: Pick<SupabaseClient, "storage">, accountId: string, digests: ReadonlySet<string>) {
  const bucket = client.storage.from(landingPageFilesBucket);
  const prefix = erasedImageDigestPrefix(accountId);
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const { data, error } = await bucket.list(prefix, { limit, offset, sortBy: { column: "name", order: "asc" } });
    if (error || !data) throw new Error("image_erasure_storage_unavailable");
    if (data.some(object => object.id !== null && digests.has(object.name))) throw new Error("landing_page_image_erased");
    if (data.length < limit) return;
  }
}

// Writers register before checking the exclusive marker. Erasure takes that marker before
// checking the writers, so a write already in flight cannot outlive a verified erasure.
export async function withImageWriteGate<T>(client: Pick<SupabaseClient, "storage">, accountId: string,
  mode: "write" | "erase", operation: () => Promise<T>): Promise<T> {
  const bucket = client.storage.from(landingPageFilesBucket);
  const prefix = erasedImagePrefix(accountId);
  const exclusive = `${prefix}/erasing`;
  const writers = `${prefix}/writers`;
  const key = mode === "erase" ? exclusive : `${writers}/${randomUUID()}`;
  const { error } = await bucket.upload(key, "{}", { contentType: "application/json", upsert: false });
  if (error) throw new Error(mode === "erase" && await exactStorageObject(bucket, exclusive) ? "image_erasure_busy" : "image_erasure_gate_failed");
  try {
    if (mode === "write") {
      if (await exactStorageObject(bucket, exclusive)) throw new Error("image_erasure_busy");
    } else {
      const active = await bucket.list(writers, { limit: 1 });
      if (active.error || !active.data) throw new Error("image_erasure_gate_failed");
      if (active.data.length) throw new Error("image_erasure_busy");
    }
    return await operation();
  } finally {
    const release = await bucket.remove([key]);
    if (release.error || await exactStorageObject(bucket, key)) throw new Error("image_erasure_gate_release_failed");
  }
}

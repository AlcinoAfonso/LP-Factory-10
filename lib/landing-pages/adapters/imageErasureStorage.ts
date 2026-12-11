import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { erasedDigestKey, landingPageFilesBucket } from "../image-erasure";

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

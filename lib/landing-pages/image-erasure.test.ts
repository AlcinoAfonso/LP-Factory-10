import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";
import { COMMUNICATION_MATERIAL_BUCKET } from "../communication-base/materials";
import {
  erasedDigestKey, erasedImageBytes, erasedVersionImageKey, imageDigest, landingPageFilesBucket,
} from "./image-erasure";
import type { VersionDelivery } from "./persistence";

const uuid = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const account = uuid(1);
const anotherAccount = uuid(2);
const page = uuid(3);
const anotherPage = uuid(4);
const oldVersion = uuid(5);
const laterVersion = uuid(6);
const otherPageVersion = uuid(7);
const restoredVersion = uuid(8);
const item = uuid(9);
const actor = uuid(10);
const photo = Buffer.from("test photo with (distinct) 'quoted' contents");
const digest = imageDigest(photo);
const png = "image/png";
const html = "text/html";
const oldPath = `manual-edits/${digest}.png`;
const generatedPath = `assets/base/${item}.png`;
const original = `${account}/${item}/${uuid(11)}.png`;
const manualKey = `${account}/${page}/${oldVersion}/${oldPath}`;
const asset = (path: string, data: Uint8Array, contentType: string) => ({ path, data, contentType });
const entry = (path: string) => asset("index.html", Buffer.from(`<main>Texto que permanece<img src="${path}"></main>`), html);

function fixture() {
  const files = new Map<string, { data: Uint8Array; type: string }>();
  function put(bucket: string, key: string, data: Uint8Array | string, type: string) {
    files.set(`${bucket}/${key}`, { data: typeof data === "string" ? Buffer.from(data) : data, type });
  }
  const originalMaterial = { id: item, kind: "image", name: "Foto", context: "", author: "", authorization: "",
    source: { type: "private", bucket: COMMUNICATION_MATERIAL_BUCKET, path: original, mime: png } };
  const untouched = { ...originalMaterial, id: uuid(12), name: "Outro material",
    source: { type: "link", url: "https://example.com/other.png" } };
  let versioning = "DISABLED";
  let failDeletion = false;
  let leaveErasureGate = false;
  let onUpload: ((key: string) => Promise<void>) | undefined;
  let appendCount = 0;
  let base = { version: 1, sections_json: { photos: { format: "material_items", origin: "user_confirmed",
    value: [originalMaterial, untouched] } } };
  const records = new Map<string, { id: string; entry_file: string; files: string[]; created_by: string }>();
  function seed(tenant: string, landing: string, version: string, path: string) {
    const file = entry(path);
    put(landingPageFilesBucket, `${tenant}/${landing}/${version}/${file.path}`, file.data, file.contentType);
    put(landingPageFilesBucket, `${tenant}/${landing}/${version}/${path}`, photo, png);
    records.set(version, { id: version, entry_file: file.path, files: [file.path, path], created_by: actor });
  }
  put(COMMUNICATION_MATERIAL_BUCKET, original, photo, png);
  seed(account, page, oldVersion, oldPath);
  seed(account, page, laterVersion, oldPath);
  seed(account, anotherPage, otherPageVersion, generatedPath);
  seed(anotherAccount, uuid(13), uuid(14), oldPath);
  const client = {
    from(table: string) {
      let identity = false;
      let scopedAccount = "";
      let selectedId = "";
      let expectedVersion: number | undefined;
      let update: typeof base | undefined;
      const query = {
        select: () => query, not: () => query, maxAffected: () => query,
        eq: (column: string, value: string | number) => {
          if (column === "account_id") scopedAccount = String(value);
          if (column === "identity_id") identity = true;
          if (column === "id") selectedId = String(value);
          if (column === "version") expectedVersion = Number(value);
          return query;
        },
        update: (value: typeof base) => { update = value; return query; },
        maybeSingle: async () => {
          if (table === "accounts") return { data: selectedId === account ? { id: account } : null, error: null };
          assert.equal(scopedAccount, account);
          if (table === "account_landing_page_records") {
            return { data: identity ? { id: page } : records.get(selectedId) ?? null, error: null };
          }
          if (update && expectedVersion !== base.version) return { data: null, error: null };
          if (update) base = update;
          return { data: base, error: null };
        },
      };
      return query;
    },
    rpc: async (_name: string, payload: { p_version_id: string; p_files: string[] }) => {
      appendCount++;
      records.set(payload.p_version_id, { id: payload.p_version_id, entry_file: "index.html", files: payload.p_files, created_by: actor });
      return { data: 3, error: null };
    },
    storage: {
      getBucket: async () => ({ data: { public: false, versioning_status: versioning }, error: null }),
      from(bucket: string) {
        const full = (key: string) => `${bucket}/${key}`;
        return {
          list: async (prefix: string, options: { limit?: number; offset?: number; search?: string }) => {
            const entries = new Map<string, { id: string | null; name: string; metadata?: { mimetype: string } }>();
            for (const [stored, value] of files) {
              const root = full(prefix) + "/";
              if (!stored.startsWith(root)) continue;
              const rest = stored.slice(root.length);
              const name = rest.split("/")[0];
              if (options.search && !name.includes(options.search)) continue;
              entries.set(name, rest.includes("/") ? { id: null, name } : { id: stored, name, metadata: { mimetype: value.type } });
            }
            const offset = options.offset ?? 0;
            const list = [...entries.values()].sort((left, right) => left.name.localeCompare(right.name));
            return { data: list.slice(offset, offset + (options.limit ?? 100)), error: null };
          },
          download(key: string) {
            const value = files.get(full(key));
            const data = value ? new Blob([new Uint8Array(value.data)], { type: value.type }) : null;
            const result = { data, error: data ? null : { status: 404 } };
            return Object.assign(Promise.resolve(result), {
              asStream: async () => ({ data: data?.stream() ?? null, error: result.error }),
            });
          },
          info: async (key: string) => ({ data: { contentType: files.get(full(key))?.type }, error: null }),
          upload: async (key: string, data: Uint8Array | string, options: { contentType: string }) => {
            assert.ok(!files.has(full(key)), key);
            put(bucket, key, data, options.contentType);
            await onUpload?.(key);
            return { error: null };
          },
          remove: async (keys: string[]) => {
            if (failDeletion && keys.includes(manualKey)) return { error: true };
            keys.filter(key => !leaveErasureGate || !key.endsWith("/erasing")).forEach(key => files.delete(full(key)));
            return { error: null };
          },
        };
      },
    },
  };
  return { client, files, put, records, untouched, base: () => base,
    setVersioning: (next: string) => { versioning = next; },
    setDeletionFailure: (value: boolean) => { failDeletion = value; },
    setLeaveErasureGate: (value: boolean) => { leaveErasureGate = value; },
    setUploadHook: (hook: (key: string) => Promise<void>) => { onUpload = hook; },
    appends: () => appendCount };
}

test("DC-12 inventories across pages, denies recovery of erased bytes and saves the old version without the photo", async () => {
  const f = fixture();
  const loader = Module as unknown as { _load: (name: string, parent: unknown, isMain: boolean) => unknown };
  const realLoad = loader._load;
  loader._load = function (name, parent, isMain) {
    if (name === "server-only") return {};
    if (name === "@/lib/supabase/service") return { createServiceClient: () => f.client };
    if (name === "@/lib/access/guards") return { requireAuthenticatedAccountMemberUser: async () => ({ allowed: true, context: { actorUserId: actor } }) };
    if (name === "@/lib/access/getAccessContext") return { getAccessContext: async () => ({ account: { id: account, status: "active" }, member: { role: "owner", status: "active" } }) };
    if (name === "../commercial-entitlements") return { readCommercialEntitlementSignal: async () => ({ ok: true, signal: { isCommerciallyEligible: true } }) };
    return realLoad.call(this, name, parent, isMain);
  };
  const { eraseLandingPageImage } = await import("./adapters/imageErasureAdapter");
  const [{ readLandingPageVersionFiles, readLandingPageFile, readLandingPageDeliveryFiles, saveLandingPageVersion }, { GET }] =
    await Promise.all([
      import("./persistence"),
      import("../../app/a/[account]/landing-pages/[landingPageId]/visualizacao/[versionId]/arquivo/route"),
    ]).finally(() => { loader._load = realLoad; });
  const client = f.client as unknown as Parameters<typeof eraseLandingPageImage>[0];
  const writer = { accountId: account, actorId: actor, client } as Parameters<typeof readLandingPageVersionFiles>[0];
  const request = { accountId: account, caseId: "DC12-QA", digest };
  const originalEntry = entry(oldPath);
  const record = f.records.get(oldVersion)! as Parameters<typeof readLandingPageVersionFiles>[2];
  const version = `${account}/${page}/${oldVersion}`;
  const storageKey = (path: string) => `${landingPageFilesBucket}/${path}`;
  const delivery = (files: VersionDelivery["files"]): VersionDelivery => ({
    versionId: restoredVersion, suggestedName: "QA", nicheDescription: "QA", tasks: {},
    contextSnapshot: {}, origin: "manual_edit", entryFile: "index.html", files,
  });
  assert.equal(imageDigest((await readLandingPageVersionFiles(writer, page, record))![1].data), digest);

  const embedded = `${version}/inline.css`;
  f.put(landingPageFilesBucket, embedded, `a{background:url(data:image/png;base64,${photo.toString("base64")})}`, "text/css");
  await assert.rejects(eraseLandingPageImage(client, { ...request, apply: true }), /image_erasure_embedded_copy/);
  assert.equal(f.files.has(storageKey(erasedDigestKey(account, digest))), false);
  f.files.delete(storageKey(embedded));
  const encodedPhoto = Array.from(photo, byte => "%" + byte.toString(16).padStart(2, "0")).join("");
  f.put(landingPageFilesBucket, embedded, `a{background:url(data:image/png,${encodedPhoto})}`, "text/css");
  await assert.rejects(eraseLandingPageImage(client, { ...request, apply: true }), /image_erasure_embedded_copy/);
  f.files.delete(storageKey(embedded));
  const quoted = `${version}/inline.html`;
  f.put(landingPageFilesBucket, quoted, `<img src="data:image/png,${encodedPhoto.replaceAll("%29", ")").replaceAll("%27", "'")}">`, html);
  await assert.rejects(eraseLandingPageImage(client, { ...request, apply: true }), /image_erasure_embedded_copy/);
  f.files.delete(storageKey(quoted));
  f.put(landingPageFilesBucket, quoted, `<img src='data&#58;image/png,${encodedPhoto.replaceAll("%27", "&#39;")}'>`, html);
  await assert.rejects(eraseLandingPageImage(client, { ...request, apply: true }), /image_erasure_embedded_copy/);
  f.files.delete(storageKey(quoted));
  const opaqueCopy = `${account}/${anotherPage}/${otherPageVersion}/assets/copy.dat`;
  f.put(landingPageFilesBucket, opaqueCopy, photo, "application/octet-stream");

  f.setVersioning("SUSPENDED");
  await assert.rejects(eraseLandingPageImage(client, { ...request, apply: true, unversionedBucketsVerified: true }),
    /image_erasure_bucket_versioning_unverified/);
  f.setVersioning("DISABLED");
  assert.deepEqual(await eraseLandingPageImage(client, { ...request, apply: false }),
    { state: "preview", baseReferences: 1, baseFiles: 1, versionFiles: 4, versioning: "disabled", previouslyMarked: false });

  f.setDeletionFailure(true);
  await assert.rejects(eraseLandingPageImage(client, { ...request, apply: true }), /image_erasure_delete_failed/);
  assert.equal(f.files.has(storageKey(manualKey)), true);
  assert.deepEqual(await readLandingPageFile("qa", page, oldVersion, { kind: "asset", path: oldPath }), { erased: true });
  const oldUrl = new URL("https://preview.example.com/arquivo");
  oldUrl.searchParams.set("kind", "asset");
  oldUrl.searchParams.set("path", oldPath);
  const response = await GET(new Request(oldUrl, { headers: { "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty" } }), {
    params: Promise.resolve({ account: "qa", landingPageId: page, versionId: oldVersion }),
  });
  assert.equal(response.status, 410);
  assert.equal(response.headers.get("X-Landing-Page-Asset-Erased"), "1");
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), erasedImageBytes);
  assert.deepEqual(f.base().sections_json.photos.value, [f.untouched]);
  f.setDeletionFailure(false);
  assert.deepEqual(await eraseLandingPageImage(client, { ...request, apply: true }),
    { state: "verified", baseReferences: 0, baseFiles: 0, versionFiles: 4 });
  assert.equal(f.files.get(storageKey(manualKey)), undefined);
  assert.equal(f.files.get(storageKey(opaqueCopy)), undefined);
  assert.equal(f.files.get(`${COMMUNICATION_MATERIAL_BUCKET}/${original}`), undefined);
  assert.ok(f.files.has(storageKey(erasedVersionImageKey(account, oldVersion, oldPath))));
  assert.ok(f.files.has(storageKey(`${anotherAccount}/${uuid(13)}/${uuid(14)}/${oldPath}`)));

  const restored = await readLandingPageVersionFiles(writer, page, record);
  assert.deepEqual(restored?.[0].data, new Uint8Array(originalEntry.data));
  assert.deepEqual(restored?.[1].data, erasedImageBytes);
  const otherPageRecord = f.records.get(otherPageVersion)! as Parameters<typeof readLandingPageVersionFiles>[2];
  assert.deepEqual((await readLandingPageVersionFiles(writer, anotherPage, otherPageRecord))?.[1].data, erasedImageBytes);
  assert.equal(await readLandingPageDeliveryFiles(writer, page, oldVersion, [asset(oldPath, photo, png)]), null);
  await assert.rejects(saveLandingPageVersion(writer, page, delivery([originalEntry, asset(oldPath, photo, png)])), /landing_page_image_erased/);
  await assert.rejects(saveLandingPageVersion(writer, page, delivery([
    asset("index.html", Buffer.from(`<img src="data:image/png;base64,${photo.toString("base64")}">`), html),
  ])), /landing_page_image_erased/);
  await assert.rejects(saveLandingPageVersion(writer, page, delivery([
    originalEntry, asset("photo.dat", photo, "application/octet-stream"),
  ])), /landing_page_image_erased/);
  assert.deepEqual(await saveLandingPageVersion(writer, page, delivery(restored!)), { id: restoredVersion, versionNumber: 3 });
  const stored = f.files.get(storageKey(`${account}/${page}/${restoredVersion}/${oldPath}`));
  assert.deepEqual(stored?.data, erasedImageBytes);
  assert.equal(f.appends(), 1);

  const concurrentPhoto = Buffer.from("different photo that is erased while saving");
  const concurrentPath = "assets/concurrent.png";
  const concurrentId = uuid(15);
  const concurrentRequest = { ...request, digest: imageDigest(concurrentPhoto), apply: true };
  f.setUploadHook(async key => {
    if (key.endsWith(concurrentPath)) {
      await assert.rejects(eraseLandingPageImage(client, concurrentRequest), /image_erasure_busy/);
    }
  });
  await saveLandingPageVersion(writer, page, {
    ...delivery([entry(concurrentPath), asset(concurrentPath, concurrentPhoto, png)]), versionId: concurrentId,
  });
  assert.deepEqual(await eraseLandingPageImage(client, concurrentRequest),
    { state: "verified", baseReferences: 0, baseFiles: 0, versionFiles: 1 });
  assert.equal(f.files.has(storageKey(`${account}/${page}/${concurrentId}/${concurrentPath}`)), false);
  assert.equal(f.appends(), 2);
  f.setLeaveErasureGate(true);
  await assert.rejects(eraseLandingPageImage(client, concurrentRequest), /image_erasure_gate_release_failed/);
});

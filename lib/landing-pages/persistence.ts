import "server-only";

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { getAccessContext } from "@/lib/access/getAccessContext";
import { requireAuthenticatedAccountMemberUser } from "@/lib/access/guards";
import { createServiceClient } from "@/lib/supabase/service";
import { readCommercialEntitlementSignal } from "../commercial-entitlements";
import { readAccountOfficialNiche } from "../onboarding/niche-resolution/adapters/accountOfficialNicheAdapter";
import type { PreviewRequest } from "./preview-protocol";
import { creationBriefSchema, type LandingPageTasks } from "./task-definition";

const TABLE = "account_landing_page_records";
const BUCKET = "landing-page-version-files";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const UNSAFE_FILE_PATH = /(?:^\/|\/$|\/\/|(?:^|\/)\.{1,2}(?:\/|$)|[\p{Cc}%?#\\])/u;

type VersionOrigin = "ai_generation" | "ai_adjustment" | "manual_edit" | "recovery";
type Snapshot = Record<string, unknown>;

type LandingPageFile = Readonly<{
  path: string;
  contentType: string;
  data: Uint8Array;
}>;

export type VersionDelivery = Readonly<{
  versionId: string;
  suggestedName: string;
  nicheDescription: string;
  tasks: Snapshot;
  contextSnapshot: Snapshot;
  origin: VersionOrigin;
  entryFile: string;
  files: readonly LandingPageFile[];
}>;

type Identity = {
  id: string;
  name: string | null;
  status: "draft" | "archived";
  created_by: string;
  created_at: string;
};

type Version = {
  id: string;
  version_number: number;
  suggested_name: string;
  niche_description: string;
  tasks: Snapshot;
  context_snapshot: Snapshot;
  version_origin: VersionOrigin;
  entry_file: string;
  files: string[];
  created_by: string;
  created_at: string;
  recovered_from_version_id?: string | null;
};

type VersionSummary = Pick<Version, "id" | "version_number" | "created_by" | "created_at">;
type IdentityReadRow =
  ((Identity & { version_number: null }) | (VersionSummary & { name: null; status: null })) &
  { manual_save_leases?: Record<string, string> | null };

function normalizeId(id: string) {
  if (!UUID.test(id)) throw new Error("landing_page_invalid_id");
  return id.toLowerCase();
}

function versionFileKey(accountId: string, landingPageId: string, versionId: string, path: string) {
  return [accountId, landingPageId, versionId, path].join("/");
}

export async function requireAccess(accountSubdomain: string, write: boolean) {
  const actor = await requireAuthenticatedAccountMemberUser();
  if (!actor.allowed) throw new Error("landing_page_access_denied");
  const actorId = actor.context.actorUserId;
  const access = await getAccessContext({
    params: { account: accountSubdomain },
    userId: actorId,
    throwOnReadError: true,
  });
  const account = access?.account;
  const member = access?.member;
  if (!access || access.blocked || account?.status !== "active" || member?.status !== "active"
      || !member.role || (write && member.role === "viewer")) {
    throw new Error("landing_page_access_denied");
  }

  const entitlement = await readCommercialEntitlementSignal({ accountId: account.id });
  if (!entitlement.ok) throw new Error("landing_page_entitlement_unavailable");
  if (!entitlement.signal.isCommerciallyEligible) throw new Error("landing_page_access_denied");

  return { accountId: account.id, accountName: account.name, actorId, role: member.role, client: createServiceClient() };
}

type LandingPageWriteAuthority = Pick<Awaited<ReturnType<typeof requireAccess>>, "accountId" | "actorId" | "client">;
type LandingPageStorage = ReturnType<LandingPageWriteAuthority["client"]["storage"]["from"]>;

async function storedContentType(
  storage: LandingPageStorage, key: string, failure = "landing_page_file_read_failed",
) {
  const info = await storage.info(key);
  if (info.error) throw new Error(failure);
  const contentType: unknown = info.data.contentType ?? info.data.metadata?.mimetype;
  return typeof contentType === "string" ? contentType : undefined;
}

// Only for the owner of an already reserved server-side operation. No session is minted.
export async function authorizeReservedLandingPageWrite(
  accountId: string, actorId: string, client: LandingPageWriteAuthority["client"],
): Promise<LandingPageWriteAuthority> {
  const [account, member, entitlement] = await Promise.all([
    client.from("accounts").select("id").eq("id", accountId).eq("status", "active").maybeSingle(),
    client.from("account_users").select("user_id").eq("account_id", accountId).eq("user_id", actorId)
      .eq("status", "active").in("role", ["owner", "admin", "editor"]).maybeSingle(),
    client.from("v_account_commercial_entitlement_effective").select("is_commercially_eligible")
      .eq("account_id", accountId).maybeSingle(),
  ]);
  if (account.error || member.error || entitlement.error) throw new Error("landing_page_entitlement_unavailable");
  if (!account.data || !member.data || entitlement.data?.is_commercially_eligible !== true) {
    throw new Error("landing_page_access_denied");
  }
  return { accountId, actorId, client };
}

export async function createLandingPageIdentity(accountSubdomain: string, landingPageId: string) {
  const id = normalizeId(landingPageId);
  const { accountId, actorId, client } = await requireAccess(accountSubdomain, true);
  const { data, error } = await client.rpc("create_account_landing_page_identity_v1", {
    p_account_id: accountId,
    p_landing_page_id: id,
    p_actor_id: actorId,
  });
  if (error || data !== id) throw new Error("landing_page_create_failed");
  return id;
}

export async function readLandingPageIdentity(accountSubdomain: string, landingPageId: string) {
  const { accountId, client } = await requireAccess(accountSubdomain, false);
  return loadIdentity(client, accountId, normalizeId(landingPageId));
}

function briefColumnUnavailable(error: { code: string } | null) {
  return error?.code === "42703" || error?.code === "PGRST204";
}

export async function readLandingPageCreationEntry(accountSubdomain: string) {
  const { accountId, accountName, role, client } = await requireAccess(accountSubdomain, false);
  if (role === "viewer") return { state: "viewer" } as const;
  const [brief, niche] = await Promise.all([
    client.from(TABLE).select("creation_brief").eq("account_id", accountId).limit(0),
    readAccountOfficialNiche(accountId),
  ]);
  if (brief.error || !niche.ok) return { state: "unavailable" } as const;
  if (!niche.niche?.confirmed) return { state: "niche_required" } as const;
  return { state: "ready", businessName: accountName?.trim() || "" } as const;
}

export async function defineLandingPageBrief(accountId: string, tasks: LandingPageTasks) {
  const current = await readAccountOfficialNiche(accountId);
  if (!current.ok) throw new Error("landing_page_niche_unavailable");
  if (!current.niche?.confirmed) throw new Error("landing_page_niche_required");
  return { tasks, officialNiche: { description: current.niche.name, revision: current.niche.revision } };
}

export async function createLandingPageBrief(
  { accountId, actorId, client }: LandingPageWriteAuthority, landingPageId: string, name: string,
  brief: Awaited<ReturnType<typeof defineLandingPageBrief>>,
) {
  const id = normalizeId(landingPageId);
  const { data, error } = await client.rpc("create_account_landing_page_brief_v1", {
    p_account_id: accountId,
    p_landing_page_id: id,
    p_actor_id: actorId,
    p_name: name,
    p_brief: brief,
  });
  if (error || data !== id) throw new Error("landing_page_brief_save_failed");
  return id;
}

export async function renameLandingPage(accountSubdomain: string, landingPageId: string, name: string) {
  const id = normalizeId(landingPageId);
  const { accountId, actorId, client } = await requireAccess(accountSubdomain, true);
  const { data, error } = await client.rpc("rename_account_landing_page_v1", {
    p_account_id: accountId, p_landing_page_id: id, p_actor_id: actorId, p_name: name,
  });
  if (error || typeof data !== "string") throw new Error("landing_page_rename_failed");
  return data;
}

export async function setLandingPageArchived(account: string, landingPageId: string, archived: boolean) {
  const { accountId, actorId, client } = await requireAccess(account, true);
  const { data, error } = await client.rpc("set_account_landing_page_archived_v1", {
    p_account_id: accountId, p_landing_page_id: normalizeId(landingPageId), p_actor_id: actorId, p_archived: archived,
  });
  if (error?.message === "landing_page_busy") throw new Error(error.message);
  if (error || data !== (archived ? "archived" : "draft")) {
    console.warn(JSON.stringify({ scope: "landing_pages", event: "archive_transition_failed" }));
    throw new Error("landing_page_archive_failed");
  }
}

async function loadIdentity(client: ReturnType<typeof createServiceClient>, accountId: string, id: string) {
  const select = (columns: string) => client.from(TABLE)
    .select<string, IdentityReadRow>(columns)
    .eq("account_id", accountId)
    .eq("landing_page_id", id)
    .order("version_number", { ascending: false, nullsFirst: true })
    .limit(2);
  const columns = "id, name, status, version_number, created_by, created_at";
  let { data, error } = await select(columns + ", manual_save_leases");
  if (briefColumnUnavailable(error)) ({ data, error } = await select(columns));
  if (error || !data) throw new Error("landing_page_read_failed");
  const [identity, latest] = data;
  if (!identity || identity.version_number !== null) return null;

  const latestVersion = latest && latest.version_number !== null
    ? { id: latest.id, version_number: latest.version_number, created_by: latest.created_by, created_at: latest.created_at }
    : null;
  return { id, name: identity.name, status: identity.status,
    created_by: identity.created_by, created_at: identity.created_at, latestVersion,
    historyAvailable: "manual_save_leases" in identity,
    manualSavePending: Object.values(identity.manual_save_leases ?? {}).some((expiry) => Date.parse(expiry) > Date.now()),
  };
}

export async function readLandingPageCreationBrief(
  client: ReturnType<typeof createServiceClient>, accountId: string, landingPageId: string, authorId: string,
) {
  const { data, error } = await client.from(TABLE).select("creation_brief")
    .eq("account_id", accountId).eq("identity_id", normalizeId(landingPageId)).eq("created_by", authorId)
    .maybeSingle();
  if (briefColumnUnavailable(error)) return null;
  if (error) throw new Error("landing_page_read_failed");
  return data?.creation_brief ? creationBriefSchema.parse(data.creation_brief) : null;
}

type ManagementListRow = Pick<Identity, "id" | "name" | "status" | "created_at"> & {
  landing_page_id: string;
  version_number: number | null;
  niche_description: string | null;
};

const READ_BATCH_SIZE = 200;

export async function readLandingPageManagementList(accountSubdomain: string) {
  const { accountId, client } = await requireAccess(accountSubdomain, false);
  const identities: ManagementListRow[] = [];
  const latest = new Map<string, ManagementListRow>();
  const columns = "id, landing_page_id, name, status, created_at, version_number, niche_description";
  let after: string | undefined;

  while (true) {
    let query = client.from(TABLE).select<typeof columns, ManagementListRow>(columns)
      .eq("account_id", accountId).order("id").limit(READ_BATCH_SIZE);
    if (after) query = query.gt("id", after);
    const { data, error } = await query;
    if (error) throw new Error("landing_page_read_failed");

    for (const row of data) {
      if (row.version_number === null) {
        identities.push(row);
      } else if (row.version_number > (latest.get(row.landing_page_id)?.version_number ?? 0)) {
        latest.set(row.landing_page_id, row);
      }
    }
    if (data.length < READ_BATCH_SIZE) break;
    after = data[data.length - 1].id;
  }

  return identities.map((identity) => {
    const version = latest.get(identity.id);
    return {
      id: identity.id,
      name: identity.name,
      status: identity.status,
      niche: version?.niche_description ?? null,
      updatedAt: version?.created_at ?? identity.created_at,
    };
  });
}

export async function readLandingPageManagementDetail(accountSubdomain: string, landingPageId: string, selected?: string) {
  if (!UUID.test(landingPageId) || (selected !== undefined && !UUID.test(selected))) return null;
  const id = normalizeId(landingPageId);
  const { accountId, actorId, role, client } = await requireAccess(accountSubdomain, false);
  const [identity, brief] = await Promise.all([
    loadIdentity(client, accountId, id),
    client.from(TABLE).select("creation_brief").eq("account_id", accountId).eq("identity_id", id).maybeSingle(),
  ]);
  if (!identity) return null;
  // Preview and Production can serve existing pages before the additive migration is applied.
  const briefAvailable = !briefColumnUnavailable(brief.error);
  if (briefAvailable && brief.error) throw new Error("landing_page_read_failed");
  const creationBrief = brief.data?.creation_brief ? creationBriefSchema.parse(brief.data.creation_brief) : null;
  const canEditVersion = role !== "viewer" && identity.status !== "archived";
  const canRename = briefAvailable && canEditVersion;
  const management = { identity, creationBrief, canEditVersion, canRename, canStartBrief: canRename && actorId === identity.created_by,
    canManageHistory: role !== "viewer" && identity.historyAvailable };
  const versionId = selected ? normalizeId(selected) : identity.latestVersion?.id;
  if (!versionId) return { ...management, versions: [], version: null };

  const versions: Pick<Version, "id" | "version_number">[] = [];
  const columns = "id, version_number";
  let before = identity.latestVersion?.version_number;
  if (!before) return null;

  while (true) {
    const { data, error } = await client.from(TABLE)
      .select<typeof columns, Pick<Version, "id" | "version_number">>(columns)
      .eq("account_id", accountId).eq("landing_page_id", id)
      .lte("version_number", before).order("version_number", { ascending: false }).limit(READ_BATCH_SIZE);
    if (error) throw new Error("landing_page_read_failed");
    versions.push(...data);
    if (data.length < READ_BATCH_SIZE) break;
    before = data[data.length - 1].version_number - 1;
  }

  if (!versions.some((version) => version.id === versionId)) return null;
  const version = await loadVersion(client, accountId, id, versionId, identity.historyAvailable);
  return version ? { ...management, versions, version } : null;
}

async function loadVersion(
  client: ReturnType<typeof createServiceClient>, accountId: string, landingPageId: string, versionId: string, includeHistory = false,
) {
  const columns = "id, version_number, suggested_name, niche_description, tasks, context_snapshot, version_origin, entry_file, files, created_by, created_at";
  const { data, error } = await client.from(TABLE)
    .select(includeHistory ? columns + ", recovered_from_version_id" : columns)
    .eq("account_id", accountId)
    .eq("landing_page_id", landingPageId)
    .eq("id", versionId)
    .not("version_number", "is", null)
    .maybeSingle<Version>();
  if (error) throw new Error("landing_page_read_failed");
  return data;
}

export async function readLandingPageVersion(
  writer: string | LandingPageWriteAuthority, landingPageId: string, versionId: string, requireEditor = false,
) {
  const { accountId, client } = typeof writer === "string" ? await requireAccess(writer, requireEditor) : writer;
  const id = normalizeId(landingPageId);
  if (requireEditor && (await loadIdentity(client, accountId, id))?.status === "archived") return null;
  return loadVersion(client, accountId, id, normalizeId(versionId));
}

export async function withLandingPageSaveLease<T>(
  writer: LandingPageWriteAuthority, landingPageId: string, save: () => Promise<T>, readConfirmed: () => Promise<T | null>,
) {
  const args = {
    p_account_id: writer.accountId, p_landing_page_id: normalizeId(landingPageId), p_actor_id: writer.actorId,
    p_lease_id: randomUUID(),
  };
  const { data, error } = await writer.client.rpc("set_landing_page_manual_save_lease_v1", { ...args, p_active: true });
  // The pre-migration schema only supports drafts. Existing manual saves keep working during rollout.
  if (error?.code === "PGRST202" || error?.code === "42883") return save();
  if (error?.message === "landing_page_archived") {
    // A concurrent request can commit and release its lease before this request acquires one.
    const confirmed = await readConfirmed();
    if (confirmed !== null) return confirmed;
    throw new Error(error.message);
  }
  if (error || data !== true) throw new Error("landing_page_save_failed");
  try {
    return await save();
  } finally {
    try {
      const release = await writer.client.rpc("set_landing_page_manual_save_lease_v1", { ...args, p_active: false });
      if (release.error || release.data !== true) throw new Error("landing_page_save_lease_release_failed");
    } catch {
      console.warn(JSON.stringify({ scope: "landing_pages", event: "save_lease_release_failed" }));
    }
  }
}

export async function recoverLandingPageVersion(account: string, landingPageId: string, sourceId: string, versionId: string) {
  const writer = await requireAccess(account, true);
  const id = normalizeId(landingPageId);
  const sourceVersionId = normalizeId(sourceId);
  const identity = await loadIdentity(writer.client, writer.accountId, id);
  if (!identity || !identity.historyAvailable) throw new Error("landing_page_history_unavailable");

  async function readConfirmed() {
    const existing = await loadVersion(writer.client, writer.accountId, id, normalizeId(versionId), true);
    if (!existing) return null;
    if (existing.created_by !== writer.actorId || existing.version_origin !== "recovery" ||
        existing.recovered_from_version_id !== sourceVersionId) {
      throw new Error("landing_page_version_conflict");
    }
    return { id: existing.id, versionNumber: existing.version_number };
  }

  const confirmed = await readConfirmed();
  if (confirmed) return confirmed;
  if (identity.latestVersion?.id === sourceVersionId) throw new Error("landing_page_source_is_latest");
  const source = await loadVersion(writer.client, writer.accountId, id, sourceVersionId);
  if (!source) throw new Error("landing_page_not_found");

  return withLandingPageSaveLease(writer, id, async () => {
    const files = await readLandingPageVersionFiles(writer, id, source);
    if (!files) throw new Error("landing_page_files_missing");
    // Copy the saved bytes unchanged, including files accepted by older versions of the viewer.
    return saveLandingPageVersion(writer, id, {
      versionId, suggestedName: source.suggested_name, nicheDescription: source.niche_description,
      tasks: source.tasks, contextSnapshot: source.context_snapshot, origin: "recovery", entryFile: source.entry_file, files,
    }, source.id);
  }, readConfirmed);
}

export async function readLandingPageVersionFiles(writer: LandingPageWriteAuthority, landingPageId: string, version: Version) {
  const manifest = version.files.map(path => ({ path }));
  return readStoredLandingPageFiles(writer, landingPageId, version.id, manifest);
}

export async function hasReservedLandingPageVersion(
  client: LandingPageWriteAuthority["client"], accountId: string, landingPageId: string, versionId: string, actorId: string,
) {
  const version = await loadVersion(client, accountId, normalizeId(landingPageId), normalizeId(versionId));
  return version?.created_by === actorId;
}

// Only recovery of a server-recorded delivery can request originals before a version is visible.
export async function readLandingPageDeliveryFiles(
  writer: string | LandingPageWriteAuthority, landingPageId: string, versionId: string,
  manifest: readonly Pick<LandingPageFile, "path" | "contentType">[],
): Promise<readonly LandingPageFile[] | null> {
  return readStoredLandingPageFiles(writer, landingPageId, versionId, manifest);
}

async function readStoredLandingPageFiles(
  writer: string | LandingPageWriteAuthority, landingPageId: string, versionId: string,
  manifest: readonly { path: string; contentType?: string }[],
): Promise<readonly LandingPageFile[] | null> {
  const id = normalizeId(landingPageId);
  const version = normalizeId(versionId);
  const { accountId, client } = typeof writer === "string" ? await requireAccess(writer, true) : writer;
  const storage = client.storage.from(BUCKET);
  const files: LandingPageFile[] = [];
  for (const { path, contentType } of manifest) {
    if (!path || UNSAFE_FILE_PATH.test(path) || Buffer.byteLength(path) > 913) {
      throw new Error("landing_page_invalid_delivery");
    }
    const key = versionFileKey(accountId, id, version, path);
    const { data, error } = await storage.download(key);
    if (error && (("status" in error && error.status === 404) || ("statusCode" in error && error.statusCode === "404"))) return null;
    if (error || !data) throw new Error("landing_page_file_read_failed");
    const storedType = (await storedContentType(storage, key))?.trim().toLowerCase();
    if (!storedType || (contentType !== undefined && storedType !== contentType.trim().toLowerCase())) {
      throw new Error("landing_page_file_read_failed");
    }
    files.push({ path, contentType: contentType ?? storedType, data: new Uint8Array(await data.arrayBuffer()) });
  }
  return files;
}

export async function readLandingPageFile(
  accountSubdomain: string, landingPageId: string, versionId: string, request: PreviewRequest, requireEditor = false,
) {
  if (!UUID.test(landingPageId) || !UUID.test(versionId)) return null;
  const { accountId, client } = await requireAccess(accountSubdomain, requireEditor);
  const id = normalizeId(landingPageId);
  if (requireEditor && (await loadIdentity(client, accountId, id))?.status === "archived") return null;
  const { data: version, error: versionError } = await client.from(TABLE)
    .select("id, entry_file, files")
    .eq("account_id", accountId)
    .eq("landing_page_id", id)
    .eq("id", normalizeId(versionId))
    .not("version_number", "is", null)
    .maybeSingle<Pick<Version, "id" | "entry_file" | "files">>();
  if (versionError) throw new Error("landing_page_read_failed");
  if (!version) return null;
  const path = request.kind === "entry" ? version.entry_file : request.path;
  if (!path || UNSAFE_FILE_PATH.test(path) || !version.files.includes(path)) return null;

  const storage = client.storage.from(BUCKET);
  const key = versionFileKey(accountId, id, version.id, path);
  // The SDK exposes the body as a stream and the MIME type via object metadata.
  const contentType = request.kind === "asset" ? await storedContentType(storage, key) : undefined;
  const { data, error } = await storage.download(key).asStream();
  if (error || !data) throw new Error("landing_page_file_read_failed");
  return { path, stream: data, contentType };
}

export async function saveLandingPageVersion(
  writer: string | LandingPageWriteAuthority, landingPageId: string, delivery: VersionDelivery, recoverySourceId?: string,
) {
  const id = normalizeId(landingPageId);
  const versionId = normalizeId(delivery.versionId);
  const paths = delivery.files.map((file) => file.path).sort();
  if (!delivery.suggestedName.trim() || !delivery.nicheDescription.trim() || versionId === id
      || !/\.html?$/i.test(delivery.entryFile) || !paths.includes(delivery.entryFile)
      || new Set(paths).size !== paths.length
      || delivery.files.some((file) => !file.path || UNSAFE_FILE_PATH.test(file.path)
        || Buffer.byteLength(file.path) > 913 || !file.contentType.trim()
        || (file.path === delivery.entryFile && file.data.byteLength === 0))) {
    throw new Error("landing_page_invalid_delivery");
  }

  const { accountId, actorId, client } = typeof writer === "string" ? await requireAccess(writer, true) : writer;
  const { data: identity, error: identityError } = await client.from(TABLE)
    .select("status")
    .eq("account_id", accountId)
    .eq("identity_id", id)
    .maybeSingle();
  if (identityError) throw new Error("landing_page_read_failed");
  if (!identity) throw new Error("landing_page_not_found");

  const existing = await loadVersion(client, accountId, id, versionId);
  if (!existing && identity.status === "archived") throw new Error("landing_page_archived");
  if (existing && (existing.created_by !== actorId || existing.files.length !== paths.length
      || paths.some((path, index) => path !== existing.files[index]))) {
    throw new Error("landing_page_version_conflict");
  }

  const storage = client.storage.from(BUCKET);
  for (const file of delivery.files) {
    const key = versionFileKey(accountId, id, versionId, file.path);
    const expectedType = file.contentType.trim().toLowerCase();
    if (!existing) {
      const { error } = await storage.upload(key, file.data, {
        contentType: expectedType,
        upsert: false,
      });
      if (!error) continue;
    }

    // Use the stored MIME because the download response can add transport parameters.
    const { data, error } = await storage.download(key);
    if (error || !data || (await storedContentType(storage, key, "landing_page_file_write_failed"))?.trim().toLowerCase() !== expectedType
        || Buffer.compare(Buffer.from(await data.arrayBuffer()), file.data) !== 0) {
      throw new Error("landing_page_file_write_failed");
    }
  }

  const { data, error } = recoverySourceId
    ? await client.rpc("recover_account_landing_page_version_v1", {
      p_account_id: accountId, p_landing_page_id: id, p_actor_id: actorId,
      p_source_id: normalizeId(recoverySourceId), p_version_id: versionId,
    })
    : await client.rpc("append_account_landing_page_version_v1", {
      p_account_id: accountId,
      p_landing_page_id: id,
      p_version_id: versionId,
      p_actor_id: actorId,
      p_name: delivery.suggestedName,
      p_niche_description: delivery.nicheDescription,
      p_tasks: delivery.tasks,
      p_context_snapshot: delivery.contextSnapshot,
      p_origin: delivery.origin,
      p_entry_file: delivery.entryFile,
      p_files: paths,
    });
  if (error?.message === "landing_page_archived" || error?.message === "landing_page_files_missing") {
    throw new Error(error.message);
  }
  if (error?.code === "42501" && error.message === "landing_page_access_denied") {
    throw new Error("landing_page_access_denied");
  }
  if (error || typeof data !== "number") throw new Error("landing_page_save_failed");
  return { id: versionId, versionNumber: data };
}

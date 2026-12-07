import "server-only";

import { createServiceClient } from "@/lib/supabase/service";
import {
  ADMIN_PAGE_SIZE,
  cleanAdminSearch,
  getAdminTaxonsByIds,
  isAdminAccountStatus,
  mapAdminAccount,
} from "./adminReadOnlyHelpers";
import { getAdminNicheResolutionDetail } from "./adminNicheResolutionsAdapter";
import type { AdminAccountDetail, AdminAccountListItem, AdminFilters, AdminListResult } from "./adminReadOnlyTypes";

type AdminAccountNicheFields = {
  official_niche: { description: string } | null;
  primary_taxonomy: Array<{ taxon: { name: string } | null }>;
  operational_niche: { user_rewrite_input: string | null } | null;
  profile: { niche: string | null } | null;
};

const NICHE_FILTER_BATCH_SIZE = 250;

export async function listAdminAccounts(
  filters: AdminFilters & { niche?: string } = {},
): Promise<AdminListResult<AdminAccountListItem & { niche: string | null }>> {
  const supabase = createServiceClient();
  const search = cleanAdminSearch(filters.search);
  const nicheSearch = filters.niche?.trim().toLocaleLowerCase("pt-BR");
  const pageSize = nicheSearch ? NICHE_FILTER_BATCH_SIZE : ADMIN_PAGE_SIZE;

  function readPage(offset: number) {
    let query = supabase.from("accounts").select(`
      id,name,subdomain,domain,status,created_at,setup_completed_at,
      official_niche:account_official_niches(description),
      primary_taxonomy:account_taxonomy(taxon:business_taxons(name)),
      operational_niche:account_niche_resolutions(user_rewrite_input),
      profile:account_profiles(niche)
    `, offset === 0 ? { count: "exact" } : undefined)
      .eq("primary_taxonomy.is_primary", true)
      .eq("primary_taxonomy.status", "active")
      .eq("primary_taxonomy.taxon.is_active", true)
      .eq("operational_niche.user_resolution_status", "confirmed")
      .is("operational_niche.user_selected_taxon_id", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (isAdminAccountStatus(filters.status)) query = query.eq("status", filters.status);
    if (search) query = query.or(`name.ilike.%${search}%,subdomain.ilike.%${search}%,domain.ilike.%${search}%`);
    return query.overrideTypes<AdminAccountNicheFields[], { merge: false }>();
  }

  const items: Array<AdminAccountListItem & { niche: string | null }> = [];
  let total = 0;
  let available = 0;
  let offset = 0;

  do {
    const { data, error, count } = await readPage(offset);
    if (error) {
      console.error("listAdminAccounts failed:", { code: error.code, message: error.message });
      return { items: [], total: 0, error: "failed_to_list_accounts" };
    }

    const rows = data ?? [];
    if (offset === 0) available = count ?? rows.length;

    for (const row of rows) {
      const niche = row.official_niche?.description
        || row.primary_taxonomy[0]?.taxon?.name
        || row.operational_niche?.user_rewrite_input?.replace(/\s+/g, " ").trim()
        || row.profile?.niche?.trim()
        || null;

      if (nicheSearch && !niche?.toLocaleLowerCase("pt-BR").includes(nicheSearch)) continue;
      total++;
      if (items.length < ADMIN_PAGE_SIZE) items.push({ ...mapAdminAccount(row), niche });
    }
    if (!rows.length) break;
    offset += rows.length;
  } while (nicheSearch && offset < available);

  return { items, total: nicheSearch ? total : available, error: null };
}

export async function getAdminAccountDetail(accountId: string): Promise<AdminAccountDetail | null> {
  const supabase = createServiceClient();
  const { data: accountRow, error: accountError } = await supabase
    .from("accounts")
    .select("id,name,subdomain,domain,status,owner_user_id,created_at,setup_completed_at")
    .eq("id", accountId)
    .maybeSingle();

  if (accountError || !accountRow) return null;

  const [{ data: profileRow }, { data: memberRows }, { data: taxonomyRows }, nicheResolution] = await Promise.all([
    supabase.from("account_profiles").select("niche,preferred_channel,whatsapp,site_url").eq("account_id", accountId).maybeSingle(),
    supabase.from("account_users").select("id,user_id,role,status,created_at").eq("account_id", accountId).order("created_at", { ascending: true }).limit(100),
    supabase.from("account_taxonomy").select("taxon_id,is_primary,status,source_type").eq("account_id", accountId).order("is_primary", { ascending: false }),
    getAdminNicheResolutionDetail(accountId),
  ]);

  const taxonIds = ((taxonomyRows as any[]) ?? []).map((row) => row.taxon_id).filter(Boolean);
  const ownerUserId = (accountRow as any).owner_user_id ?? null;
  const [taxons, memberEmails] = await Promise.all([
    getAdminTaxonsByIds(taxonIds),
    getMemberEmails([ownerUserId, ...((memberRows as any[]) ?? []).map((row) => row.user_id)].filter(Boolean)),
  ]);

  return {
    ...mapAdminAccount(accountRow),
    ownerUserId,
    ownerEmail: ownerUserId ? memberEmails.get(ownerUserId) ?? null : null,
    profile: profileRow
      ? {
          niche: (profileRow as any).niche ?? null,
          preferredChannel: (profileRow as any).preferred_channel ?? null,
          whatsapp: (profileRow as any).whatsapp ?? null,
          siteUrl: (profileRow as any).site_url ?? null,
        }
      : null,
    members: ((memberRows as any[]) ?? []).map((row) => ({
      id: row.id,
      userId: row.user_id ?? null,
      email: row.user_id ? memberEmails.get(row.user_id) ?? null : null,
      role: row.role ?? null,
      status: row.status ?? null,
      createdAt: row.created_at ?? null,
    })),
    taxonomy: ((taxonomyRows as any[]) ?? []).map((row) => {
      const taxon = taxons.get(row.taxon_id);
      return {
        taxonId: row.taxon_id,
        name: taxon?.name ?? "Taxon nao encontrado",
        slug: taxon?.slug ?? "",
        level: taxon?.level ?? "niche",
        isPrimary: Boolean(row.is_primary),
        status: row.status ?? "active",
        sourceType: row.source_type ?? "manual",
      };
    }),
    nicheResolution,
  };
}

async function getMemberEmails(userIds: string[]) {
  const supabase = createServiceClient();
  const emails = new Map<string, string>();

  await Promise.all(
    Array.from(new Set(userIds)).map(async (userId) => {
      const { data, error } = await supabase.auth.admin.getUserById(userId);
      if (!error && data.user?.email) emails.set(userId, data.user.email);
    }),
  );

  return emails;
}

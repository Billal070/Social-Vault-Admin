import type {
  AdminDataRepository,
  CryptoDepositReviewInput,
  DisputeResolutionInput,
  FulfillmentSweepResult,
  TicketMessageItem,
  VaultBatchImportInput,
} from '@/lib/services/repository';
import type {
  Announcement,
  AuditLog,
  Category,
  Coupon,
  CryptoDepositRequest,
  Customer,
  CustomerStanding,
  DashboardOverviewSummary,
  Dispute,
  InventorySyncSource,
  MutationOutcome,
  Order,
  PaginatedResult,
  PlatformSettings,
  Product,
  SupportTicket,
  TicketStatus,
  VaultItemSummary,
  VaultSecretPayload,
  WalletTransaction,
} from '@/lib/types/admin';
import { DEFAULT_UNCONFIGURED_SETTINGS } from '@/lib/services/unconfigured-adapter';

function toQueryString(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val && val !== 'all') {
      qs.set(key, val);
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

async function apiGet<T>(url: string, fallback: T): Promise<T> {
  const response = await fetch(url, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403 || response.status === 503) {
      return fallback;
    }
    throw new Error(`Request failed (${response.status})`);
  }
  return (await response.json()) as T;
}

async function apiMutate<T>(
  url: string,
  method: 'POST' | 'PUT' | 'PATCH',
  payload?: unknown
): Promise<MutationOutcome<T>> {
  try {
    const response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: payload !== undefined ? JSON.stringify(payload) : undefined,
      cache: 'no-store',
    });

    const json = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      data?: T;
      error?: string;
      message?: string;
    };

    if (!response.ok) {
      const code =
        response.status === 503
          ? 'BACKEND_NOT_CONNECTED'
          : response.status === 401 || response.status === 403
            ? 'UNAUTHORIZED'
            : 'VALIDATION_ERROR';
      return {
        ok: false,
        code,
        message: json.message ?? `Request failed with status ${response.status}.`,
      };
    }

    return { ok: true, data: (json.data ?? json) as T };
  } catch (err) {
    return {
      ok: false,
      code: 'BACKEND_NOT_CONNECTED',
      message: err instanceof Error ? err.message : 'Unable to reach Admin API server.',
    };
  }
}

function emptyFallback<T>(): PaginatedResult<T> {
  return {
    items: [],
    totalCount: 0,
    meta: { backendStatus: 'unconfigured', fetchedAt: new Date().toISOString() },
  };
}

/**
 * Live Next.js Server API implementation backed by authenticated /api/admin/* Route Handlers.
 */
export const serverApiAdminRepository: AdminDataRepository = {
  async getOverview(): Promise<DashboardOverviewSummary> {
    return apiGet<DashboardOverviewSummary>('/api/admin/overview', {
      grossRevenueUsdCents: null,
      pendingCryptoDepositsCount: null,
      availableVaultUnitsCount: null,
      openDisputesAndTicketsCount: null,
      pendingDeposits: [],
      openDisputes: [],
      lowStockProducts: [],
      recentAuditLogs: [],
      meta: { backendStatus: 'unconfigured', fetchedAt: new Date().toISOString() },
    });
  },

  async listProducts(filters) {
    return apiGet<PaginatedResult<Product>>(
      `/api/admin/products${toQueryString({ search: filters.search, status: filters.status })}`,
      emptyFallback()
    );
  },

  async createProduct(input) {
    return apiMutate<Product>('/api/admin/products', 'POST', input);
  },

  async listCategories(filters) {
    return apiGet<PaginatedResult<Category>>(
      `/api/admin/categories${toQueryString({ search: filters.search, platform: filters.platform })}`,
      emptyFallback()
    );
  },

  async createCategory(input) {
    return apiMutate<Category>('/api/admin/categories', 'POST', input);
  },

  async listVaultItems(filters) {
    return apiGet<PaginatedResult<VaultItemSummary>>(
      `/api/admin/vault${toQueryString({
        search: filters.search,
        status: filters.status,
        sourceType: filters.sourceType,
      })}`,
      emptyFallback()
    );
  },

  async importVaultBatch(input: VaultBatchImportInput) {
    return apiMutate<{ batchCode: string; importedCount: number }>(
      '/api/admin/vault/import',
      'POST',
      input
    );
  },

  async revealVaultSecret(vaultItemId: string, reason: string) {
    return apiMutate<VaultSecretPayload>(
      `/api/admin/vault/${encodeURIComponent(vaultItemId)}/reveal`,
      'POST',
      { reason }
    );
  },

  async rotateVaultKeys() {
    return apiMutate<{
      activeKeyVersion: number;
      rotatedCount: number;
      remainingOldVersionCount: number;
    }>('/api/admin/vault/rotate-keys', 'POST');
  },

  async listInventorySyncSources() {
    return apiGet<PaginatedResult<InventorySyncSource>>(
      '/api/admin/vault/sync-sheets',
      emptyFallback()
    );
  },

  async triggerGoogleSheetSync(syncSourceId: string) {
    return apiMutate<{
      runId: string;
      scanned: number;
      imported: number;
      skipped: number;
      failed: number;
    }>('/api/admin/vault/sync-sheets', 'POST', { syncSourceId });
  },

  async listOrders(filters) {
    return apiGet<PaginatedResult<Order>>(
      `/api/admin/orders${toQueryString({ search: filters.search, status: filters.status })}`,
      emptyFallback()
    );
  },

  async runFulfillmentSweep(orderId?: string) {
    return apiMutate<FulfillmentSweepResult>(
      '/api/admin/orders',
      'POST',
      orderId ? { orderId } : {}
    );
  },

  async requestOrderDeliveryUrl(orderId: string) {
    return apiMutate<{ signedUrl: string; fileName: string; expiresInSeconds: number }>(
      `/api/admin/orders/${encodeURIComponent(orderId)}/delivery-url`,
      'POST'
    );
  },

  async listDisputes(filters) {
    return apiGet<PaginatedResult<Dispute>>(
      `/api/admin/disputes${toQueryString({ search: filters.search, status: filters.status })}`,
      emptyFallback()
    );
  },

  async resolveDispute(input: DisputeResolutionInput) {
    return apiMutate<unknown>(
      `/api/admin/disputes/${encodeURIComponent(input.disputeId)}/resolve`,
      'POST',
      {
        action: input.action,
        resolutionNote: input.resolutionNote,
        refundUsd: input.refundUsd,
      }
    );
  },

  async listCustomers(filters) {
    return apiGet<PaginatedResult<Customer>>(
      `/api/admin/customers${toQueryString({ search: filters.search, standing: filters.standing })}`,
      emptyFallback()
    );
  },

  async updateCustomerStanding(customerId: string, standing: CustomerStanding) {
    return apiMutate<{ id: string; standing: CustomerStanding }>(
      `/api/admin/customers/${encodeURIComponent(customerId)}/standing`,
      'PATCH',
      { standing }
    );
  },

  async listCryptoDeposits(filters) {
    return apiGet<PaginatedResult<CryptoDepositRequest>>(
      `/api/admin/wallets/deposits${toQueryString({
        search: filters.search,
        status: filters.status,
      })}`,
      emptyFallback()
    );
  },

  async reviewCryptoDeposit(input: CryptoDepositReviewInput) {
    return apiMutate<unknown>(
      `/api/admin/wallets/deposits/${encodeURIComponent(input.depositId)}/review`,
      'POST',
      {
        action: input.action,
        approvedUsd: input.approvedUsd,
        ownerNote: input.ownerNote,
      }
    );
  },

  async listWalletTransactions(filters) {
    return apiGet<PaginatedResult<WalletTransaction>>(
      `/api/admin/wallets/transactions${toQueryString({
        search: filters.search,
        type: filters.type,
      })}`,
      emptyFallback()
    );
  },

  async submitWalletAdjustment(input) {
    return apiMutate<WalletTransaction>('/api/admin/wallets/transactions', 'POST', input);
  },

  async listSupportTickets(filters) {
    return apiGet<PaginatedResult<SupportTicket>>(
      `/api/admin/support${toQueryString({
        search: filters.search,
        status: filters.status,
        priority: filters.priority,
      })}`,
      emptyFallback()
    );
  },

  async listTicketMessages(ticketId: string) {
    const res = await apiGet<{ items: TicketMessageItem[] }>(
      `/api/admin/support/${encodeURIComponent(ticketId)}/messages`,
      { items: [] }
    );
    return res.items;
  },

  async sendTicketReply(ticketId: string, body: string, nextStatus?: TicketStatus) {
    return apiMutate<unknown>(
      `/api/admin/support/${encodeURIComponent(ticketId)}/messages`,
      'POST',
      { body, nextStatus }
    );
  },

  async listCoupons() {
    return apiGet<PaginatedResult<Coupon>>('/api/admin/promotions/coupons', emptyFallback());
  },

  async createCoupon(input) {
    return apiMutate<Coupon>('/api/admin/promotions/coupons', 'POST', input);
  },

  async listAnnouncements() {
    return apiGet<PaginatedResult<Announcement>>(
      '/api/admin/promotions/announcements',
      emptyFallback()
    );
  },

  async createAnnouncement(input) {
    return apiMutate<Announcement>('/api/admin/promotions/announcements', 'POST', input);
  },

  async listAuditLogs(filters) {
    return apiGet<PaginatedResult<AuditLog>>(
      `/api/admin/audit${toQueryString({ search: filters.search, category: filters.category })}`,
      emptyFallback()
    );
  },

  async getPlatformSettings() {
    return apiGet<{ settings: PlatformSettings; backendStatus: 'unconfigured' | 'connected' }>(
      '/api/admin/settings',
      { settings: DEFAULT_UNCONFIGURED_SETTINGS, backendStatus: 'unconfigured' }
    );
  },

  async savePlatformSettings(input) {
    return apiMutate<PlatformSettings>('/api/admin/settings', 'PUT', input);
  },
};

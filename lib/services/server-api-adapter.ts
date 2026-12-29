import type {
  AdminDataRepository,
  CryptoDepositReviewInput,
  DisputeResolutionInput,
  FulfillmentSweepResult,
  TicketMessageItem,
} from '@/lib/services/repository';
import type {
  AnalyticsRangeParams,
  Announcement,
  AuditLog,
  Category,
  Coupon,
  CouponStatus,
  CoinRateRefreshSummary,
  CryptoDepositRequest,
  CryptoDepositsResult,
  Customer,
  CustomerStanding,
  DashboardOverviewSummary,
  DeliverySheetTab,
  DepositPaymentMethod,
  DepositSettings,
  FulfillmentOutboxSummary,
  DeliveryType,
  Dispute,
  InventorySyncSource,
  MutationOutcome,
  Order,
  OrderRefundOptions,
  OrderRefundResult,
  PaginatedResult,
  PlatformSettings,
  Product,
  ProductDeleteBlocker,
  ProductDeleteEligibility,
  StockAdjustment,
  SupportTicket,
  TicketPriority,
  TicketStatus,
  WalletTransaction,
} from '@/lib/types/admin';
import { DEFAULT_UNCONFIGURED_SETTINGS } from '@/lib/services/unconfigured-adapter';
import type {
  CleanupOperation,
  CleanupPreview,
} from '@/lib/types/clear-data';

export class AdminUnauthorizedError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'AdminUnauthorizedError';
    this.status = status;
  }
}

export function toQueryString(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val && val !== 'all') {
      qs.set(key, val);
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

function redirectToLoginOnAuthFailure(status: number): void {
  if (typeof window === 'undefined') return;
  if (window.location.pathname === '/login') return;
  const reason = status === 403 ? 'forbidden' : 'session_expired';
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.assign(`/login?error=${reason}&next=${next}`);
}

export async function apiGet<T>(
  url: string,
  fallback: T,
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  const response = await fetchImpl(url, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
  });

  if (!response.ok) {
    if (response.status === 503) {
      return fallback;
    }
    if (response.status === 401 || response.status === 403) {
      redirectToLoginOnAuthFailure(response.status);
      throw new AdminUnauthorizedError(
        response.status,
        response.status === 403
          ? 'Owner authorization required.'
          : 'Your Owner session has expired. Please sign in again.'
      );
    }
    const json = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(json.message ?? `Request failed (${response.status})`);
  }

  return (await response.json()) as T;
}

export async function apiMutate<T>(
  url: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  payload?: unknown,
  fetchImpl: typeof fetch = fetch
): Promise<MutationOutcome<T>> {
  try {
    const isFormData =
      typeof FormData !== 'undefined' && payload instanceof FormData;
    const response = await fetchImpl(url, {
      method,
      credentials: 'same-origin',
      headers: isFormData ? undefined : { 'Content-Type': 'application/json' },
      body: isFormData
        ? payload
        : payload !== undefined
          ? JSON.stringify(payload)
          : undefined,
      cache: 'no-store',
    });

    const json = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      data?: T;
      error?: string;
      message?: string;
    };

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        redirectToLoginOnAuthFailure(response.status);
      }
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
  async getOverview(range?: AnalyticsRangeParams): Promise<DashboardOverviewSummary> {
    return apiGet<DashboardOverviewSummary>(
      `/api/admin/overview${toQueryString({
        from: range?.from,
        to: range?.to,
        tz: range?.timezone,
      })}`,
      {
        grossRevenueUsdCents: null,
        pendingCryptoDepositsCount: null,
        availableVaultUnitsCount: null,
        openDisputesAndTicketsCount: null,
        pendingFulfillmentJobsCount: null,
        pendingDeposits: [],
        openDisputes: [],
        lowStockProducts: [],
        recentAuditLogs: [],
        analytics: null,
        meta: { backendStatus: 'unconfigured', fetchedAt: new Date().toISOString() },
      }
    );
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

  async updateProduct(productId, input) {
    return apiMutate<Product>(`/api/admin/products/${encodeURIComponent(productId)}`, 'PATCH', input);
  },

  async getProductDeleteEligibility(productId) {
    const fallback: ProductDeleteEligibility = {
      canPermanentlyDelete: false,
      blockers: [],
      orderItemCount: 0,
      vaultItemCount: 0,
      syncSourceCount: 0,
      activeJobCount: 0,
      stockAdjustmentCount: 0,
    };
    const raw = await apiGet<
      ProductDeleteEligibility | { ok?: boolean; data?: Partial<ProductDeleteEligibility> | null }
    >(`/api/admin/products/${encodeURIComponent(productId)}/delete`, fallback);

    // The route responds with { ok, data } while apiGet returns the raw JSON
    // body. Unwrap defensively so a wrapped or malformed payload can never
    // reach the dialog as an object without `blockers` (which crashed the page).
    const payload: Partial<ProductDeleteEligibility> | null | undefined =
      raw && typeof raw === 'object' && 'data' in raw
        ? (raw as { data?: Partial<ProductDeleteEligibility> | null }).data
        : (raw as Partial<ProductDeleteEligibility> | null | undefined);

    if (!payload || typeof payload !== 'object') return fallback;

    const blockers: ProductDeleteBlocker[] = Array.isArray(payload.blockers)
      ? payload.blockers.filter(
          (blocker): blocker is ProductDeleteBlocker =>
            Boolean(blocker) &&
            typeof blocker === 'object' &&
            typeof (blocker as ProductDeleteBlocker).code === 'string' &&
            typeof (blocker as ProductDeleteBlocker).message === 'string'
        )
      : [];

    const toCount = (value: unknown): number => {
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    };

    return {
      canPermanentlyDelete: payload.canPermanentlyDelete === true,
      blockers,
      orderItemCount: toCount(payload.orderItemCount),
      vaultItemCount: toCount(payload.vaultItemCount),
      syncSourceCount: toCount(payload.syncSourceCount),
      activeJobCount: toCount(payload.activeJobCount),
      stockAdjustmentCount: toCount(payload.stockAdjustmentCount),
    };
  },

  async deleteProduct(productId, input) {
    return apiMutate<{ removedImagePaths: string[] }>(
      `/api/admin/products/${encodeURIComponent(productId)}/delete`,
      'DELETE',
      input
    );
  },

  async archiveProduct(productId) {
    return apiMutate<{ alreadyArchived: boolean }>(
      `/api/admin/products/${encodeURIComponent(productId)}/archive`,
      'POST'
    );
  },

  async adjustProductStock(productId, input) {
    return apiMutate<{ stockQuantity: number; status: Product['status'] }>(
      `/api/admin/products/${encodeURIComponent(productId)}/stock`,
      'POST',
      input
    );
  },

  async listStockAdjustments(productId) {
    const res = await apiGet<{ items: StockAdjustment[] }>(
      `/api/admin/products/${encodeURIComponent(productId)}/stock`,
      { items: [] }
    );
    return res.items ?? [];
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

  async updateCategory(categoryId, input) {
    return apiMutate<Category>(
      `/api/admin/categories/${encodeURIComponent(categoryId)}`,
      'PATCH',
      input
    );
  },

  async listInventorySyncSources() {
    return apiGet<PaginatedResult<InventorySyncSource>>(
      '/api/admin/google-sheets/sync',
      emptyFallback()
    );
  },

  async createInventorySyncSource(input) {
    return apiMutate<InventorySyncSource>('/api/admin/google-sheets/sources', 'POST', input);
  },

  async toggleInventorySyncSource(syncSourceId: string, isEnabled: boolean) {
    return apiMutate<{ id: string; isEnabled: boolean }>(
      `/api/admin/google-sheets/sources/${encodeURIComponent(syncSourceId)}`,
      'PATCH',
      { isEnabled }
    );
  },

  async updateInventorySyncSourceMapping(syncSourceId, input) {
    return apiMutate<{ id: string; isEnabled: boolean; columnMapping: Record<string, string> }>(
      `/api/admin/google-sheets/sources/${encodeURIComponent(syncSourceId)}`,
      'PATCH',
      input
    );
  },

  async triggerGoogleSheetSync(syncSourceId: string) {
    return apiMutate<{
      runId: string;
      scanned: number;
      imported: number;
      skipped: number;
      failed: number;
    }>('/api/admin/google-sheets/sync', 'POST', { syncSourceId });
  },

  async listDeliveryTypes() {
    return apiGet<PaginatedResult<DeliveryType>>('/api/admin/delivery-types', emptyFallback());
  },

  async createDeliveryType(input) {
    return apiMutate<DeliveryType>('/api/admin/delivery-types', 'POST', input);
  },

  async updateDeliveryType(deliveryTypeId, input) {
    return apiMutate<DeliveryType>(
      `/api/admin/delivery-types/${encodeURIComponent(deliveryTypeId)}`,
      'PATCH',
      input
    );
  },

  async setDeliveryTypeEnabled(deliveryTypeId, isEnabled) {
    return apiMutate<{ id: string; isEnabled: boolean }>(
      `/api/admin/delivery-types/${encodeURIComponent(deliveryTypeId)}`,
      'PATCH',
      { isEnabled }
    );
  },

  async deleteDeliveryType(deliveryTypeId) {
    return apiMutate<{ id: string }>(
      `/api/admin/delivery-types/${encodeURIComponent(deliveryTypeId)}`,
      'DELETE'
    );
  },

  async listDeliveryTypeSheetTabs(spreadsheetId: string) {
    const res = await apiGet<{ items: DeliverySheetTab[] }>(
      `/api/admin/delivery-types/sheets${toQueryString({ spreadsheetId })}`,
      { items: [] }
    );
    return res.items ?? [];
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

  async getFulfillmentOutbox() {
    return apiGet<FulfillmentOutboxSummary>('/api/admin/fulfillment/jobs', {
      counts: { pending: 0, processing: 0, completed: 0, failed: 0 },
      items: [],
    });
  },

  async getOrderRefundOptions(orderId: string) {
    return apiGet<OrderRefundOptions>(
      `/api/admin/orders/${encodeURIComponent(orderId)}/refund`,
      {
        orderId,
        orderReference: '',
        publicOrderReference: '',
        buyerEmail: '',
        totalUsdCents: 0,
        alreadyRefundedUsdCents: 0,
        items: [],
      }
    );
  },

  async refundOrderItem(orderId, input) {
    return apiMutate<OrderRefundResult>(
      `/api/admin/orders/${encodeURIComponent(orderId)}/refund`,
      'POST',
      input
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
    return apiGet<CryptoDepositsResult>(
      `/api/admin/wallets/deposits${toQueryString({
        search: filters.search,
        status: filters.status,
      })}`,
      {
        ...emptyFallback(),
        summary: null,
      }
    );
  },

  async getCryptoDeposit(depositId) {
    return apiGet<CryptoDepositRequest | null>(
      `/api/admin/wallets/deposits/${encodeURIComponent(depositId)}`,
      null
    );
  },

  async listDepositPaymentMethods() {
    const res = await apiGet<{ items: DepositPaymentMethod[] }>(
      '/api/admin/deposit-methods',
      { items: [] }
    );
    return res.items ?? [];
  },

  async createDepositPaymentMethod(input) {
    return apiMutate<DepositPaymentMethod>(
      '/api/admin/deposit-methods',
      'POST',
      input
    );
  },

  async updateDepositPaymentMethod(methodId, input) {
    return apiMutate<DepositPaymentMethod>(
      `/api/admin/deposit-methods/${encodeURIComponent(methodId)}`,
      'PATCH',
      input
    );
  },

  async getDepositSettings() {
    const res = await apiGet<{ settings: DepositSettings }>(
      '/api/admin/deposit-settings',
      {
        settings: {
          rateUsdtUsd: 1,
          quoteDurationSeconds: 600,
          liveRateMaxStalenessSeconds: 900,
          updatedAt: null,
        },
      }
    );
    return res.settings;
  },

  async saveDepositSettings(input) {
    return apiMutate<DepositSettings>(
      '/api/admin/deposit-settings',
      'PATCH',
      input
    );
  },

  async refreshCoinRates() {
    return apiMutate<CoinRateRefreshSummary>(
      '/api/admin/coin-rates/refresh',
      'POST',
      {}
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

  async sendTicketReply(
    ticketId: string,
    body: string,
    nextStatus?: TicketStatus,
    files?: File[],
    requestId?: string
  ) {
    const url = `/api/admin/support/${encodeURIComponent(ticketId)}/messages`;

    if (files && files.length > 0) {
      const form = new FormData();
      form.set('body', body);
      if (nextStatus) form.set('nextStatus', nextStatus);
      if (requestId) form.set('requestId', requestId);
      for (const file of files) form.append('files', file);
      return apiMutate<unknown>(url, 'POST', form);
    }

    return apiMutate<unknown>(url, 'POST', { body, nextStatus, requestId });
  },

  async updateSupportTicket(ticketId, input) {
    return apiMutate<{ id: string; status: TicketStatus; priority: TicketPriority }>(
      `/api/admin/support/${encodeURIComponent(ticketId)}`,
      'PATCH',
      input
    );
  },

  async listCoupons() {
    return apiGet<PaginatedResult<Coupon>>('/api/admin/promotions/coupons', emptyFallback());
  },

  async createCoupon(input) {
    return apiMutate<Coupon>('/api/admin/promotions/coupons', 'POST', input);
  },

  async updateCouponStatus(couponId: string, status: CouponStatus) {
    return apiMutate<{ id: string; status: CouponStatus }>(
      `/api/admin/promotions/coupons/${encodeURIComponent(couponId)}`,
      'PATCH',
      { status }
    );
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

  async updateAnnouncementPublished(announcementId: string, isPublished: boolean) {
    return apiMutate<{ id: string; isPublished: boolean }>(
      `/api/admin/promotions/announcements/${encodeURIComponent(announcementId)}`,
      'PATCH',
      { isPublished }
    );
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

  async previewDataCleanup(categories) {
    return apiMutate<CleanupPreview>('/api/admin/data-management/preview', 'POST', {
      categories,
    });
  },

  async listDataCleanupHistory() {
    const raw = await apiGet<
      CleanupOperation[] | { ok?: boolean; data?: CleanupOperation[] }
    >('/api/admin/data-management/history', []);
    if (Array.isArray(raw)) return raw;
    if (raw && Array.isArray(raw.data)) return raw.data;
    return [];
  },

  async executeDataCleanup(input) {
    return apiMutate<CleanupOperation>('/api/admin/data-management/execute', 'POST', input);
  },

  async retryDataCleanup(operationId) {
    return apiMutate<CleanupOperation>('/api/admin/data-management/retry', 'POST', {
      operationId,
    });
  },
};

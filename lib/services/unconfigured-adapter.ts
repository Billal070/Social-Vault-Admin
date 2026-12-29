import type { AdminDataRepository } from '@/lib/services/repository';
import type {
  BackendResponseMeta,
  MutationOutcome,
  PaginatedResult,
  PlatformSettings,
} from '@/lib/types/admin';
import { isSupabasePublicConfigured } from '@/lib/supabase/config';
import { serverApiAdminRepository } from '@/lib/services/server-api-adapter';

function unconfiguredMeta(): BackendResponseMeta {
  return {
    backendStatus: 'unconfigured',
    fetchedAt: new Date().toISOString(),
  };
}

function emptyPage<T>(): PaginatedResult<T> {
  return {
    items: [],
    totalCount: 0,
    meta: unconfiguredMeta(),
  };
}

function notConnectedMutation<T = void>(actionLabel: string): MutationOutcome<T> {
  return {
    ok: false,
    code: 'BACKEND_NOT_CONNECTED',
    message: `Validation passed for ${actionLabel}, but Supabase backend persistence is not connected yet.`,
  };
}

export const DEFAULT_UNCONFIGURED_SETTINGS: PlatformSettings = {
  marketplaceName: 'Social Vault',
  supportEmail: 'support@socialvault.example',
  timezone: 'UTC',
  currency: 'USD',
  acceptedCryptoAssets: 'USDT (TRC20), USDT (ERC20), BTC, ETH, LTC',
  minCryptoDepositUsd: 10,
  maxCryptoDepositUsd: 5000,
  defaultCredentialDelimiter: '|',
  defaultWarrantyHours: 24,
  privateFileRetentionDays: 30,
  googleSheetsSyncEnabled: false,
  ownerDisplayName: 'Marketplace Owner',
  ownerEmail: 'owner@socialvault.example',
  sessionTimeoutMinutes: 60,
  optionalTwoFactorEnabled: false,
  maintenanceMode: false,
  maintenanceHeading: 'Website Under Maintenance',
  maintenanceMessage:
    'We are currently performing scheduled maintenance to improve your experience. We apologize for the inconvenience. Please check back soon.',
  maintenanceReopensAt: '',
};

/**
 * Honest unconfigured fallback repository.
 * Returns structured empty collections and non-mutating responses whenever
 * NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY are absent.
 */
export const unconfiguredAdminRepository: AdminDataRepository = {
  async getOverview() {
    return {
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
      meta: unconfiguredMeta(),
    };
  },

  async listProducts() {
    return emptyPage();
  },

  async createProduct() {
    return notConnectedMutation('product creation');
  },

  async updateProduct() {
    return notConnectedMutation('product update');
  },

  async getProductDeleteEligibility() {
    return {
      canPermanentlyDelete: false,
      blockers: [],
      orderItemCount: 0,
      vaultItemCount: 0,
      syncSourceCount: 0,
      activeJobCount: 0,
      stockAdjustmentCount: 0,
    };
  },

  async deleteProduct() {
    return notConnectedMutation<{ removedImagePaths: string[] }>('product deletion');
  },

  async archiveProduct() {
    return notConnectedMutation<{ alreadyArchived: boolean }>('product archiving');
  },

  async adjustProductStock() {
    return notConnectedMutation('stock adjustment');
  },

  async listStockAdjustments() {
    return [];
  },

  async listCategories() {
    return emptyPage();
  },

  async createCategory() {
    return notConnectedMutation('category creation');
  },

  async updateCategory() {
    return notConnectedMutation('category update');
  },

  async listInventorySyncSources() {
    return emptyPage();
  },

  async createInventorySyncSource() {
    return notConnectedMutation('Google Sheets sync source setup');
  },

  async toggleInventorySyncSource() {
    return notConnectedMutation('Google Sheets sync source update');
  },

  async updateInventorySyncSourceMapping() {
    return notConnectedMutation('Google Sheets sync source mapping update');
  },

  async triggerGoogleSheetSync() {
    return notConnectedMutation('Google Sheets inventory sync');
  },

  async listDeliveryTypes() {
    return emptyPage();
  },

  async createDeliveryType() {
    return notConnectedMutation('Delivery Type creation');
  },

  async updateDeliveryType() {
    return notConnectedMutation('Delivery Type update');
  },

  async setDeliveryTypeEnabled() {
    return notConnectedMutation('Delivery Type activation');
  },

  async deleteDeliveryType() {
    return notConnectedMutation('Delivery Type deletion');
  },

  async listDeliveryTypeSheetTabs() {
    return [];
  },

  async listOrders() {
    return emptyPage();
  },

  async runFulfillmentSweep() {
    return notConnectedMutation('fulfillment outbox sweep');
  },

  async getFulfillmentOutbox() {
    return { counts: { pending: 0, processing: 0, completed: 0, failed: 0 }, items: [] };
  },

  async getOrderRefundOptions(orderId) {
    return {
      orderId,
      orderReference: '',
      publicOrderReference: '',
      buyerEmail: '',
      totalUsdCents: 0,
      alreadyRefundedUsdCents: 0,
      items: [],
    };
  },

  async refundOrderItem() {
    return notConnectedMutation('order refund');
  },

  async requestOrderDeliveryUrl() {
    return notConnectedMutation('private delivery file download');
  },

  async listDisputes() {
    return emptyPage();
  },

  async resolveDispute() {
    return notConnectedMutation('dispute resolution');
  },

  async listCustomers() {
    return emptyPage();
  },

  async updateCustomerStanding() {
    return notConnectedMutation('customer standing update');
  },

  async listCryptoDeposits() {
    return {
      ...emptyPage(),
      summary: null,
    };
  },

  async getCryptoDeposit() {
    return null;
  },

  async reviewCryptoDeposit() {
    return notConnectedMutation('crypto deposit review');
  },

  async listDepositPaymentMethods() {
    return [];
  },

  async updateDepositPaymentMethod() {
    return notConnectedMutation('deposit payment method update');
  },

  async createDepositPaymentMethod() {
    return notConnectedMutation('deposit payment method creation');
  },

  async getDepositSettings() {
    return {
      rateUsdtUsd: 1,
      quoteDurationSeconds: 600,
      liveRateMaxStalenessSeconds: 900,
      updatedAt: null,
    };
  },

  async saveDepositSettings() {
    return notConnectedMutation('deposit settings update');
  },

  async refreshCoinRates() {
    return notConnectedMutation('coin rate refresh');
  },

  async listWalletTransactions() {
    return emptyPage();
  },

  async submitWalletAdjustment() {
    return notConnectedMutation('USD wallet adjustment');
  },

  async listSupportTickets() {
    return emptyPage();
  },

  async listTicketMessages() {
    return [];
  },

  async sendTicketReply() {
    return notConnectedMutation('support ticket reply');
  },

  async updateSupportTicket() {
    return notConnectedMutation('support ticket update');
  },

  async listCoupons() {
    return emptyPage();
  },

  async createCoupon() {
    return notConnectedMutation('coupon creation');
  },

  async updateCouponStatus() {
    return notConnectedMutation('coupon status update');
  },

  async listAnnouncements() {
    return emptyPage();
  },

  async createAnnouncement() {
    return notConnectedMutation('storefront announcement');
  },

  async updateAnnouncementPublished() {
    return notConnectedMutation('announcement publication update');
  },

  async listAuditLogs() {
    return emptyPage();
  },

  async getPlatformSettings() {
    return {
      settings: DEFAULT_UNCONFIGURED_SETTINGS,
      backendStatus: 'unconfigured',
    };
  },

  async savePlatformSettings() {
    return notConnectedMutation('platform settings');
  },

  async previewDataCleanup() {
    return notConnectedMutation('data cleanup dry run');
  },

  async listDataCleanupHistory() {
    return [];
  },

  async executeDataCleanup() {
    return notConnectedMutation('data cleanup');
  },

  async retryDataCleanup() {
    return notConnectedMutation('data cleanup retry');
  },
};

let overrideRepository: AdminDataRepository | null = null;

export function getAdminRepository(): AdminDataRepository {
  if (overrideRepository) {
    return overrideRepository;
  }
  return isSupabasePublicConfigured() ? serverApiAdminRepository : unconfiguredAdminRepository;
}

export function setAdminRepository(adapter: AdminDataRepository | null): void {
  overrideRepository = adapter;
}

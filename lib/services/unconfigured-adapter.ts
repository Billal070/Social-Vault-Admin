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

  async listCategories() {
    return emptyPage();
  },

  async createCategory() {
    return notConnectedMutation('category creation');
  },

  async updateCategory() {
    return notConnectedMutation('category update');
  },

  async listVaultItems() {
    return emptyPage();
  },

  async importVaultBatch() {
    return notConnectedMutation('encrypted credential batch import');
  },

  async revealVaultSecret() {
    return notConnectedMutation('protected credential reveal');
  },

  async exportVaultItems() {
    return notConnectedMutation('audited credential export');
  },

  async updateVaultItemStatus() {
    return notConnectedMutation('vault item quarantine/restore');
  },

  async rotateVaultKeys() {
    return notConnectedMutation('vault encryption key rotation');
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

  async triggerGoogleSheetSync() {
    return notConnectedMutation('Google Sheets inventory sync');
  },

  async listOrders() {
    return emptyPage();
  },

  async runFulfillmentSweep() {
    return notConnectedMutation('fulfillment outbox sweep');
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

  async reviewCryptoDeposit() {
    return notConnectedMutation('crypto deposit review');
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

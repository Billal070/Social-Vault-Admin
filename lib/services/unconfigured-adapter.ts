import type { AdminDataRepository } from '@/lib/services/repository';
import type {
  BackendResponseMeta,
  MutationOutcome,
  PaginatedResult,
  PlatformSettings,
} from '@/lib/types/admin';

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
 * Honest frontend-only repository implementation.
 * Returns structured empty collections and non-mutating responses until
 * real Supabase PostgreSQL and server-side API routes are connected.
 */
export const unconfiguredAdminRepository: AdminDataRepository = {
  async getOverview() {
    return {
      grossRevenueUsdCents: null,
      pendingCryptoDepositsCount: null,
      availableVaultUnitsCount: null,
      openDisputesAndTicketsCount: null,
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

  async listCategories() {
    return emptyPage();
  },

  async createCategory() {
    return notConnectedMutation('category creation');
  },

  async listVaultItems() {
    return emptyPage();
  },

  async listInventorySyncSources() {
    return emptyPage();
  },

  async listOrders() {
    return emptyPage();
  },

  async listDisputes() {
    return emptyPage();
  },

  async listCustomers() {
    return emptyPage();
  },

  async listCryptoDeposits() {
    return emptyPage();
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

  async listCoupons() {
    return emptyPage();
  },

  async createCoupon() {
    return notConnectedMutation('coupon creation');
  },

  async listAnnouncements() {
    return emptyPage();
  },

  async createAnnouncement() {
    return notConnectedMutation('storefront announcement');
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

let activeRepository: AdminDataRepository = unconfiguredAdminRepository;

export function getAdminRepository(): AdminDataRepository {
  return activeRepository;
}

export function setAdminRepository(adapter: AdminDataRepository): void {
  activeRepository = adapter;
}

import type {
  Announcement,
  AuditEventCategory,
  AuditLog,
  Category,
  Coupon,
  CryptoDepositRequest,
  CryptoDepositStatus,
  Customer,
  CustomerStanding,
  DashboardOverviewSummary,
  Dispute,
  DisputeStatus,
  InventorySyncSource,
  MutationOutcome,
  Order,
  OrderFulfillmentStatus,
  PaginatedResult,
  PlatformSettings,
  Product,
  ProductStatus,
  SupportTicket,
  TicketPriority,
  TicketStatus,
  VaultItemStatus,
  VaultItemSummary,
  WalletTransaction,
  WalletTransactionType,
} from '@/lib/types/admin';
import type {
  AnnouncementFormValues,
  CategoryFormValues,
  CouponFormValues,
  PlatformSettingsFormValues,
  ProductFormValues,
  WalletAdjustmentFormValues,
} from '@/lib/schemas/admin';

export interface ProductFilterParams {
  search?: string;
  status?: ProductStatus | 'all';
  platform?: string;
}

export interface CategoryFilterParams {
  search?: string;
  platform?: string;
}

export interface VaultFilterParams {
  search?: string;
  status?: VaultItemStatus | 'all';
  sourceType?: 'all' | 'manual_batch' | 'google_sheets';
}

export interface OrderFilterParams {
  search?: string;
  status?: OrderFulfillmentStatus | 'all';
}

export interface DisputeFilterParams {
  search?: string;
  status?: DisputeStatus | 'all';
}

export interface CustomerFilterParams {
  search?: string;
  standing?: CustomerStanding | 'all';
}

export interface CryptoDepositFilterParams {
  search?: string;
  status?: CryptoDepositStatus | 'all';
}

export interface WalletTxFilterParams {
  search?: string;
  type?: WalletTransactionType | 'all';
}

export interface TicketFilterParams {
  search?: string;
  status?: TicketStatus | 'all';
  priority?: TicketPriority | 'all';
}

export interface AuditFilterParams {
  search?: string;
  category?: AuditEventCategory | 'all';
}

/**
 * Decoupled data repository interface for Social Vault Admin.
 * Swap UnconfiguredBackendAdapter with a Supabase PostgreSQL / Next.js API adapter
 * without modifying any frontend pages, tables, or forms.
 */
export interface AdminDataRepository {
  getOverview(): Promise<DashboardOverviewSummary>;
  listProducts(filters: ProductFilterParams): Promise<PaginatedResult<Product>>;
  createProduct(input: ProductFormValues): Promise<MutationOutcome<Product>>;
  listCategories(filters: CategoryFilterParams): Promise<PaginatedResult<Category>>;
  createCategory(input: CategoryFormValues): Promise<MutationOutcome<Category>>;
  listVaultItems(filters: VaultFilterParams): Promise<PaginatedResult<VaultItemSummary>>;
  listInventorySyncSources(): Promise<PaginatedResult<InventorySyncSource>>;
  listOrders(filters: OrderFilterParams): Promise<PaginatedResult<Order>>;
  listDisputes(filters: DisputeFilterParams): Promise<PaginatedResult<Dispute>>;
  listCustomers(filters: CustomerFilterParams): Promise<PaginatedResult<Customer>>;
  listCryptoDeposits(
    filters: CryptoDepositFilterParams
  ): Promise<PaginatedResult<CryptoDepositRequest>>;
  listWalletTransactions(
    filters: WalletTxFilterParams
  ): Promise<PaginatedResult<WalletTransaction>>;
  submitWalletAdjustment(
    input: WalletAdjustmentFormValues
  ): Promise<MutationOutcome<WalletTransaction>>;
  listSupportTickets(filters: TicketFilterParams): Promise<PaginatedResult<SupportTicket>>;
  listCoupons(): Promise<PaginatedResult<Coupon>>;
  createCoupon(input: CouponFormValues): Promise<MutationOutcome<Coupon>>;
  listAnnouncements(): Promise<PaginatedResult<Announcement>>;
  createAnnouncement(input: AnnouncementFormValues): Promise<MutationOutcome<Announcement>>;
  listAuditLogs(filters: AuditFilterParams): Promise<PaginatedResult<AuditLog>>;
  getPlatformSettings(): Promise<{
    settings: PlatformSettings;
    backendStatus: 'unconfigured' | 'connected';
  }>;
  savePlatformSettings(
    input: PlatformSettingsFormValues
  ): Promise<MutationOutcome<PlatformSettings>>;
}

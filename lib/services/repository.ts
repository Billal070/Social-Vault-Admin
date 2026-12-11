import type {
  Announcement,
  AuditEventCategory,
  AuditLog,
  Category,
  Coupon,
  CouponStatus,
  CryptoDepositStatus,
  CryptoDepositsResult,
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
  VaultExportPayload,
  VaultItemStatus,
  VaultItemSummary,
  VaultSecretPayload,
  WalletTransaction,
  WalletTransactionType,
} from '@/lib/types/admin';
import type {
  AnnouncementFormValues,
  CategoryFormValues,
  CouponFormValues,
  InventorySyncSourceFormValues,
  PlatformSettingsFormValues,
  ProductFormValues,
  SupportTicketUpdateValues,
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

export interface VaultBatchImportInput {
  productId: string;
  templateId: 'fb-standard-4' | 'fb-2fa-5' | 'fb-full-6';
  batchCode?: string;
  rawLines: string;
}

export interface CryptoDepositReviewInput {
  depositId: string;
  action: 'approve' | 'reject' | 'flag';
  approvedUsd?: string;
  ownerNote: string;
}

export interface DisputeResolutionInput {
  disputeId: string;
  action: 'replace' | 'refund' | 'close' | 'under_review';
  resolutionNote: string;
  refundUsd?: string;
}

export interface TicketMessageItem {
  id: string;
  senderRole: 'buyer' | 'owner';
  senderEmail: string;
  senderName: string;
  body: string;
  createdAt: string;
}

export interface FulfillmentSweepResult {
  claimed: number;
  completed: number;
  failed: number;
  prunedNonces?: number;
  message?: string;
}

/**
 * Decoupled data repository interface for Social Vault Admin.
 * Automatically delegates to ServerApiAdminRepository when Supabase env vars are configured,
 * or UnconfiguredBackendAdapter during unconfigured local UI preview.
 */
export interface AdminDataRepository {
  getOverview(): Promise<DashboardOverviewSummary>;
  listProducts(filters: ProductFilterParams): Promise<PaginatedResult<Product>>;
  createProduct(input: ProductFormValues): Promise<MutationOutcome<Product>>;
  updateProduct(productId: string, input: ProductFormValues): Promise<MutationOutcome<Product>>;
  listCategories(filters: CategoryFilterParams): Promise<PaginatedResult<Category>>;
  createCategory(input: CategoryFormValues): Promise<MutationOutcome<Category>>;
  updateCategory(categoryId: string, input: CategoryFormValues): Promise<MutationOutcome<Category>>;
  listVaultItems(filters: VaultFilterParams): Promise<PaginatedResult<VaultItemSummary>>;
  importVaultBatch(
    input: VaultBatchImportInput
  ): Promise<MutationOutcome<{ batchCode: string; importedCount: number }>>;
  revealVaultSecret(
    vaultItemId: string,
    reason: string
  ): Promise<MutationOutcome<VaultSecretPayload>>;
  exportVaultItems(
    vaultItemIds: string[],
    reason: string
  ): Promise<MutationOutcome<VaultExportPayload>>;
  updateVaultItemStatus(
    vaultItemId: string,
    status: 'available' | 'quarantined'
  ): Promise<MutationOutcome<{ id: string; status: 'available' | 'quarantined' }>>;
  rotateVaultKeys(): Promise<
    MutationOutcome<{ activeKeyVersion: number; rotatedCount: number; remainingOldVersionCount: number }>
  >;
  listInventorySyncSources(): Promise<PaginatedResult<InventorySyncSource>>;
  createInventorySyncSource(
    input: InventorySyncSourceFormValues
  ): Promise<MutationOutcome<InventorySyncSource>>;
  toggleInventorySyncSource(
    syncSourceId: string,
    isEnabled: boolean
  ): Promise<MutationOutcome<{ id: string; isEnabled: boolean }>>;
  triggerGoogleSheetSync(
    syncSourceId: string
  ): Promise<MutationOutcome<{ runId: string; scanned: number; imported: number; skipped: number; failed: number }>>;
  listOrders(filters: OrderFilterParams): Promise<PaginatedResult<Order>>;
  runFulfillmentSweep(orderId?: string): Promise<MutationOutcome<FulfillmentSweepResult>>;
  requestOrderDeliveryUrl(
    orderId: string
  ): Promise<MutationOutcome<{ signedUrl: string; fileName: string; expiresInSeconds: number }>>;
  listDisputes(filters: DisputeFilterParams): Promise<PaginatedResult<Dispute>>;
  resolveDispute(input: DisputeResolutionInput): Promise<MutationOutcome<unknown>>;
  listCustomers(filters: CustomerFilterParams): Promise<PaginatedResult<Customer>>;
  updateCustomerStanding(
    customerId: string,
    standing: CustomerStanding
  ): Promise<MutationOutcome<{ id: string; standing: CustomerStanding }>>;
  listCryptoDeposits(
    filters: CryptoDepositFilterParams
  ): Promise<CryptoDepositsResult>;
  reviewCryptoDeposit(input: CryptoDepositReviewInput): Promise<MutationOutcome<unknown>>;
  listWalletTransactions(
    filters: WalletTxFilterParams
  ): Promise<PaginatedResult<WalletTransaction>>;
  submitWalletAdjustment(
    input: WalletAdjustmentFormValues
  ): Promise<MutationOutcome<WalletTransaction>>;
  listSupportTickets(filters: TicketFilterParams): Promise<PaginatedResult<SupportTicket>>;
  listTicketMessages(ticketId: string): Promise<TicketMessageItem[]>;
  sendTicketReply(
    ticketId: string,
    body: string,
    nextStatus?: TicketStatus
  ): Promise<MutationOutcome<unknown>>;
  updateSupportTicket(
    ticketId: string,
    input: SupportTicketUpdateValues
  ): Promise<MutationOutcome<{ id: string; status: TicketStatus; priority: TicketPriority }>>;
  listCoupons(): Promise<PaginatedResult<Coupon>>;
  createCoupon(input: CouponFormValues): Promise<MutationOutcome<Coupon>>;
  updateCouponStatus(
    couponId: string,
    status: CouponStatus
  ): Promise<MutationOutcome<{ id: string; status: CouponStatus }>>;
  listAnnouncements(): Promise<PaginatedResult<Announcement>>;
  createAnnouncement(input: AnnouncementFormValues): Promise<MutationOutcome<Announcement>>;
  updateAnnouncementPublished(
    announcementId: string,
    isPublished: boolean
  ): Promise<MutationOutcome<{ id: string; isPublished: boolean }>>;
  listAuditLogs(filters: AuditFilterParams): Promise<PaginatedResult<AuditLog>>;
  getPlatformSettings(): Promise<{
    settings: PlatformSettings;
    backendStatus: 'unconfigured' | 'connected';
  }>;
  savePlatformSettings(
    input: PlatformSettingsFormValues
  ): Promise<MutationOutcome<PlatformSettings>>;
}

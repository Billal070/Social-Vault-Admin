import type {
  CleanupCategoryKey,
  CleanupExecuteInput,
  CleanupOperation,
  CleanupPreview,
} from '@/lib/types/clear-data';
import type {
  AnalyticsRangeParams,
  Announcement,
  AuditEventCategory,
  AuditLog,
  Category,
  Coupon,
  CouponStatus,
  CoinRateRefreshSummary,
  CryptoDepositRequest,
  CryptoDepositStatus,
  CryptoDepositsResult,
  Customer,
  CustomerStanding,
  DashboardOverviewSummary,
  DepositPaymentMethod,
  DepositSettings,
  DeliverySheetTab,
  DeliveryType,
  Dispute,
  DisputeStatus,
  FulfillmentOutboxSummary,
  InventorySyncSource,
  MutationOutcome,
  Order,
  OrderFulfillmentStatus,
  OrderRefundOptions,
  OrderRefundResult,
  PaginatedResult,
  PlatformSettings,
  Product,
  ProductDeleteEligibility,
  ProductStatus,
  StockAdjustment,
  SupportTicket,
  TicketPriority,
  TicketStatus,
  WalletTransaction,
  WalletTransactionType,
} from '@/lib/types/admin';
import type {
  AnnouncementFormValues,
  CategoryFormValues,
  CouponFormValues,
  DeliveryTypeFormValues,
  DepositPaymentMethodCreateValues,
  DepositPaymentMethodUpdateValues,
  DepositSettingsValues,
  InventorySyncSourceFormValues,
  InventorySyncSourceMappingValues,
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

export interface TicketAttachmentItem {
  id: string;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  createdAt: string;
  deletedAt?: string | null;
}

export interface TicketMessageItem {
  id: string;
  senderRole: 'buyer' | 'owner';
  senderEmail: string;
  senderName: string;
  body: string;
  createdAt: string;
  attachments?: TicketAttachmentItem[];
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
  getOverview(range?: AnalyticsRangeParams): Promise<DashboardOverviewSummary>;
  listProducts(filters: ProductFilterParams): Promise<PaginatedResult<Product>>;
  createProduct(input: ProductFormValues): Promise<MutationOutcome<Product>>;
  updateProduct(productId: string, input: ProductFormValues): Promise<MutationOutcome<Product>>;
  getProductDeleteEligibility(productId: string): Promise<ProductDeleteEligibility>;
  deleteProduct(
    productId: string,
    input: { confirmTitle: string }
  ): Promise<MutationOutcome<{ removedImagePaths: string[] }>>;
  archiveProduct(
    productId: string
  ): Promise<MutationOutcome<{ alreadyArchived: boolean }>>;
  adjustProductStock(
    productId: string,
    input: { delta: number; reason: string }
  ): Promise<MutationOutcome<{ stockQuantity: number; status: ProductStatus }>>;
  listStockAdjustments(productId: string): Promise<StockAdjustment[]>;
  listCategories(filters: CategoryFilterParams): Promise<PaginatedResult<Category>>;
  createCategory(input: CategoryFormValues): Promise<MutationOutcome<Category>>;
  updateCategory(categoryId: string, input: CategoryFormValues): Promise<MutationOutcome<Category>>;
  listInventorySyncSources(): Promise<PaginatedResult<InventorySyncSource>>;
  createInventorySyncSource(
    input: InventorySyncSourceFormValues
  ): Promise<MutationOutcome<InventorySyncSource>>;
  toggleInventorySyncSource(
    syncSourceId: string,
    isEnabled: boolean
  ): Promise<MutationOutcome<{ id: string; isEnabled: boolean }>>;
  updateInventorySyncSourceMapping(
    syncSourceId: string,
    input: InventorySyncSourceMappingValues
  ): Promise<
    MutationOutcome<{ id: string; isEnabled: boolean; columnMapping: Record<string, string> }>
  >;
  triggerGoogleSheetSync(
    syncSourceId: string
  ): Promise<MutationOutcome<{ runId: string; scanned: number; imported: number; skipped: number; failed: number }>>;
  listDeliveryTypes(): Promise<PaginatedResult<DeliveryType>>;
  createDeliveryType(input: DeliveryTypeFormValues): Promise<MutationOutcome<DeliveryType>>;
  updateDeliveryType(
    deliveryTypeId: string,
    input: DeliveryTypeFormValues
  ): Promise<MutationOutcome<DeliveryType>>;
  setDeliveryTypeEnabled(
    deliveryTypeId: string,
    isEnabled: boolean
  ): Promise<MutationOutcome<{ id: string; isEnabled: boolean }>>;
  deleteDeliveryType(deliveryTypeId: string): Promise<MutationOutcome<{ id: string }>>;
  listDeliveryTypeSheetTabs(spreadsheetId: string): Promise<DeliverySheetTab[]>;
  listOrders(filters: OrderFilterParams): Promise<PaginatedResult<Order>>;
  runFulfillmentSweep(orderId?: string): Promise<MutationOutcome<FulfillmentSweepResult>>;
  getFulfillmentOutbox(): Promise<FulfillmentOutboxSummary>;
  getOrderRefundOptions(orderId: string): Promise<OrderRefundOptions>;
  refundOrderItem(
    orderId: string,
    input: { orderItemId: string; reason: string; idempotencyKey?: string }
  ): Promise<MutationOutcome<OrderRefundResult>>;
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
  getCryptoDeposit(depositId: string): Promise<CryptoDepositRequest | null>;
  listDepositPaymentMethods(): Promise<DepositPaymentMethod[]>;
  createDepositPaymentMethod(
    input: DepositPaymentMethodCreateValues
  ): Promise<MutationOutcome<DepositPaymentMethod>>;
  updateDepositPaymentMethod(
    methodId: string,
    input: DepositPaymentMethodUpdateValues
  ): Promise<MutationOutcome<DepositPaymentMethod>>;
  getDepositSettings(): Promise<DepositSettings>;
  saveDepositSettings(
    input: DepositSettingsValues
  ): Promise<MutationOutcome<DepositSettings>>;
  refreshCoinRates(): Promise<MutationOutcome<CoinRateRefreshSummary>>;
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
    nextStatus?: TicketStatus,
    files?: File[],
    requestId?: string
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
  previewDataCleanup(
    categories: CleanupCategoryKey[]
  ): Promise<MutationOutcome<CleanupPreview>>;
  listDataCleanupHistory(): Promise<CleanupOperation[]>;
  executeDataCleanup(
    input: CleanupExecuteInput
  ): Promise<MutationOutcome<CleanupOperation>>;
  retryDataCleanup(operationId: string): Promise<MutationOutcome<CleanupOperation>>;
}

export type BackendConnectionStatus = 'unconfigured' | 'connected';

export interface BackendResponseMeta {
  backendStatus: BackendConnectionStatus;
  fetchedAt: string;
}

export interface PaginatedResult<T> {
  items: T[];
  totalCount: number;
  meta: BackendResponseMeta;
}

export type MutationOutcome<T = void> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      code: 'BACKEND_NOT_CONNECTED' | 'VALIDATION_ERROR' | 'UNAUTHORIZED';
      message: string;
    };

export type ProductStatus = 'active' | 'draft' | 'out_of_stock' | 'archived';
export type FulfillmentAssetMode = 'credential_vault' | 'private_file' | 'combined';

export type DeliveryPlatform = 'facebook' | 'instagram' | 'twitter' | 'gmail';

export interface DeliverySheetTab {
  sheetId: number;
  title: string;
  index: number;
}

export interface DeliveryType {
  id: string;
  platform: DeliveryPlatform;
  label: string;
  sourceSpreadsheetId: string;
  sourceSheetGid: number;
  sourceSheetTitle: string | null;
  templateSpreadsheetId: string | null;
  templateSheetGid: number | null;
  templateSheetTitle: string | null;
  columnMapping: Record<string, string>;
  isEnabled: boolean;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  platformName: string;
  description: string;
  defaultCredentialTemplate: string;
  sortOrder: number;
  isVisible: boolean;
  productCount: number;
  createdAt: string;
  icon: string | null;
  imagePath: string | null;
  imageUrl: string | null;
}

export interface Product {
  id: string;
  title: string;
  slug: string;
  categoryId: string;
  categoryName: string;
  platformName: string;
  priceUsdCents: number;
  fulfillmentMode: FulfillmentAssetMode;
  warrantyHours: number;
  availableStockCount: number;
  stockQuantity: number;
  lowStockThreshold: number;
  status: ProductStatus;
  buyerSummary: string;
  internalFulfillmentNote: string;
  updatedAt: string;
  deliveryEnabled?: boolean;
  deliveryTypeId?: string | null;
  deliveryTypeLabel?: string | null;
  deliveryPlatform?: DeliveryPlatform | null;
  deliveryTypeEnabled?: boolean | null;
  deliverySourceSheetGid?: number | null;
  deliverySourceSheetTitle?: string | null;
  deliveryTemplateSheetGid?: number | null;
  deliveryTemplateSheetTitle?: string | null;
}

/** One reason a product cannot be permanently deleted. */
export interface ProductDeleteBlocker {
  code: 'ORDER_HISTORY' | 'LEGACY_INVENTORY' | 'SYNC_SOURCE' | 'ACTIVE_OPERATION';
  message: string;
}

/**
 * Server-computed permanent-delete eligibility for one product. The database
 * RPC re-checks every dependency inside the delete transaction, so this
 * report is advisory UI data only.
 */
export interface ProductDeleteEligibility {
  canPermanentlyDelete: boolean;
  blockers: ProductDeleteBlocker[];
  orderItemCount: number;
  vaultItemCount: number;
  syncSourceCount: number;
  activeJobCount: number;
  stockAdjustmentCount: number;
}

/** Storefront media for a product. Display-only; never used by checkout or delivery. */
export interface ProductImage {
  id: string;
  productId: string;
  storagePath: string;
  altText: string;
  sortOrder: number;
  isPrimary: boolean;
  url: string | null;
  createdAt: string;
}

export interface ProductSpec {
  id: string;
  productId: string;
  label: string;
  value: string;
  sortOrder: number;
}

export type StockAdjustmentSource = 'initial' | 'manual' | 'checkout' | 'refund' | 'restore';

export interface StockAdjustment {
  id: string;
  productId: string;
  delta: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: string;
  source: StockAdjustmentSource;
  orderId: string | null;
  createdAt: string;
}

export interface InventorySyncSource {
  id: string;
  label: string;
  spreadsheetRef: string;
  sheetTabName: string;
  targetProductId: string;
  targetProductTitle: string;
  targetCategoryName: string;
  deliveryTypeId?: string | null;
  columnMapping?: Record<string, string>;
  isEnabled: boolean;
  lastError: string | null;
  lastSyncedAt: string | null;
  status: 'unconfigured' | 'idle' | 'syncing' | 'error';
}

export type OrderFulfillmentStatus =
  | 'pending'
  | 'delivered'
  | 'replaced'
  | 'refunded'
  | 'flagged';

export interface Order {
  id: string;
  reference: string;
  publicOrderReference?: string;
  isMultiProduct?: boolean;
  platformReferences?: string[];
  buyerEmail: string;
  productTitle: string;
  quantity: number;
  totalUsdCents: number;
  fulfillmentStatus: OrderFulfillmentStatus;
  hasPrivateDeliveryFile: boolean;
  createdAt: string;
}

export type DisputeStatus =
  | 'open'
  | 'under_review'
  | 'resolved_replaced'
  | 'resolved_refunded'
  | 'closed';

export interface Dispute {
  id: string;
  orderReference: string;
  buyerEmail: string;
  reason: string;
  amountUsdCents: number;
  status: DisputeStatus;
  openedAt: string;
}

export type CustomerStanding = 'active' | 'restricted' | 'suspended';

export interface Customer {
  id: string;
  email: string;
  displayName: string;
  standing: CustomerStanding;
  walletBalanceUsdCents: number;
  orderCount: number;
  lifetimeSpendUsdCents: number;
  createdAt: string;
}

export type CryptoDepositStatus =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'flagged'
  | 'cancelled';

export interface CryptoDepositWalletTransaction {
  id: string;
  publicReference: string | null;
  reference: string;
  amountUsdCents: number;
  balanceAfterUsdCents: number;
  createdAt: string;
}

export interface CryptoDepositRequest {
  id: string;
  buyerEmail: string;
  cryptoAsset: string;
  network: string;
  txHash: string;
  destinationAddress: string;
  expectedUsdCents: number;
  approvedUsdCents?: number | null;
  status: CryptoDepositStatus;
  submittedAt: string;
  ownerReviewNote: string | null;
  publicDepositReference?: string | null;
  expectedUsdtAmount?: number | null;
  quotedUsdCents?: number | null;
  quotedUsdtAmount?: number | null;
  feeUsdCents?: number | null;
  totalUsdCents?: number | null;
  rateUsdtUsd?: number | null;
  rateSource?: string | null;
  quoteCreatedAt?: string | null;
  quoteExpiresAt?: string | null;
  paymentAddressSnapshot?: string | null;
  paymentInstructionsSnapshot?: string | null;
  paymentMethodSnapshot?: Record<string, unknown> | null;
  normalizedTxId?: string | null;
  proofStoragePath?: string | null;
  reviewedAt?: string | null;
  duplicateTxid?: boolean;
  /** A submitted request, or a cancelled unpaid quote merged from deposit_cancellations. */
  recordKind?: 'request' | 'cancellation';
  cancelledAt?: string | null;
  /** Linked wallet ledger entry, present only on the single-deposit detail. */
  walletTransaction?: CryptoDepositWalletTransaction | null;
}

export interface CryptoDepositSummaryMetrics {
  pendingCount: number;
  pendingVolumeUsdCents: number;
  approvedCount: number;
  approvedVolumeUsdCents: number;
}

export interface CryptoDepositsResult extends PaginatedResult<CryptoDepositRequest> {
  summary: CryptoDepositSummaryMetrics | null;
}

export type WalletTransactionType =
  | 'crypto_deposit'
  | 'order_purchase'
  | 'dispute_refund'
  | 'owner_adjustment';

export interface WalletTransaction {
  id: string;
  publicReference?: string;
  buyerEmail: string;
  type: WalletTransactionType;
  amountUsdCents: number;
  balanceAfterUsdCents: number;
  reference: string;
  note: string;
  createdAt: string;
}

export type TicketStatus =
  | 'open'
  | 'in_progress'
  | 'awaiting_buyer'
  | 'waiting_for_support'
  | 'resolved'
  | 'closed';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface SupportTicket {
  id: string;
  subject: string;
  buyerEmail: string;
  orderReference: string | null;
  status: TicketStatus;
  priority: TicketPriority;
  messageCount: number;
  updatedAt: string;
}

export type CouponDiscountType = 'percentage' | 'fixed_usd';
export type CouponStatus = 'active' | 'scheduled' | 'expired' | 'disabled';

export interface Coupon {
  id: string;
  code: string;
  discountType: CouponDiscountType;
  discountValue: number;
  minSpendUsdCents: number;
  redemptionCount: number;
  maxRedemptions: number | null;
  status: CouponStatus;
  expiresAt: string | null;
}

export type AnnouncementTone = 'info' | 'notice' | 'maintenance';

export interface Announcement {
  id: string;
  title: string;
  message: string;
  tone: AnnouncementTone;
  isPublished: boolean;
  updatedAt: string;
}

export type AuditEventCategory =
  | 'auth'
  | 'vault_access'
  | 'crypto_finance'
  | 'orders'
  | 'catalog'
  | 'settings';

export type AuditSensitivity = 'standard' | 'elevated' | 'critical';

export interface AuditLog {
  id: string;
  category: AuditEventCategory;
  action: string;
  targetEntity: string;
  sensitivity: AuditSensitivity;
  ipAddress: string | null;
  createdAt: string;
}

export interface PlatformSettings {
  marketplaceName: string;
  supportEmail: string;
  timezone: string;
  currency: 'USD';
  acceptedCryptoAssets: string;
  minCryptoDepositUsd: number;
  maxCryptoDepositUsd: number;
  defaultCredentialDelimiter: string;
  defaultWarrantyHours: number;
  privateFileRetentionDays: number;
  googleSheetsSyncEnabled: boolean;
  ownerDisplayName: string;
  ownerEmail: string;
  sessionTimeoutMinutes: number;
  optionalTwoFactorEnabled: boolean;
  maintenanceMode: boolean;
  maintenanceHeading: string;
  maintenanceMessage: string;
  /** ISO timestamp, or '' when no reopening time is configured. */
  maintenanceReopensAt: string;
}

export interface AnalyticsRangeParams {
  from: string;
  to: string;
  timezone: string;
}

export interface OwnerAnalyticsRangeMetrics {
  revenueUsdCents: number;
  ordersCount: number;
  paidOrdersCount: number;
  deliveredOrdersCount: number;
  failedDeliveriesCount: number;
}

export interface OwnerAnalyticsSnapshotMetrics {
  totalCustomers: number;
  newCustomersCount: number;
  pendingDepositsCount: number;
  pendingDepositsUsdCents: number;
  pendingOrdersCount: number;
  walletLiabilityUsdCents: number;
  availableStockUnits: number;
  lowStockProductsCount: number;
  outOfStockProductsCount: number;
  failedJobsCount: number;
}

export interface OwnerAnalyticsDailyPoint {
  date: string;
  revenueUsdCents: number;
  ordersCount: number;
}

export interface OwnerAnalyticsProductPerformance {
  productId: string;
  title: string;
  unitsSold: number;
  revenueUsdCents: number;
}

export interface OwnerAnalyticsRecentOrder {
  id: string;
  reference: string;
  buyerEmail: string;
  totalUsdCents: number;
  fulfillmentStatus: string;
  createdAt: string;
}

export interface OwnerAnalyticsRecentActivity {
  id: string;
  type: string;
  amountUsdCents: number;
  note: string;
  buyerEmail: string;
  createdAt: string;
}

export interface OwnerAnalytics {
  range: { from: string; to: string; timezone: string };
  rangeMetrics: OwnerAnalyticsRangeMetrics;
  snapshotMetrics: OwnerAnalyticsSnapshotMetrics;
  dailySeries: OwnerAnalyticsDailyPoint[];
  productPerformance: OwnerAnalyticsProductPerformance[];
  recentOrders: OwnerAnalyticsRecentOrder[];
  recentActivity: OwnerAnalyticsRecentActivity[];
}

export type FulfillmentJobStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface FulfillmentJobSummary {
  id: string;
  orderId: string;
  orderReference: string;
  jobType: string;
  status: FulfillmentJobStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FulfillmentOutboxSummary {
  counts: Record<FulfillmentJobStatus, number>;
  items: FulfillmentJobSummary[];
  fetchedAt?: string;
}

export type DepositMethodType = 'crypto' | 'binance_pay';
export type DepositFeeType = 'none' | 'fixed' | 'percent';

export interface DepositPaymentMethod {
  id: string;
  methodType: DepositMethodType;
  asset: string;
  network: string;
  networkDisplayName: string;
  walletAddress: string | null;
  payIdentifier: string | null;
  payEmail: string | null;
  qrPayload: string | null;
  memo: string | null;
  instructions: string;
  minUsdCents: number;
  maxUsdCents: number;
  avgProcessingMinutes: number | null;
  rateSource: 'manual' | 'live';
  manualRateUsd: number;
  binanceSymbol: string | null;
  liveRateUsd: number | null;
  liveRateFetchedAt: string | null;
  liveRateError: string | null;
  feeType: DepositFeeType;
  feeFixedUsdCents: number;
  feePercent: number;
  feeMinUsdCents: number;
  feeMaxUsdCents: number | null;
  proofRequired: boolean;
  isEnabled: boolean;
  sortOrder: number;
  updatedAt: string;
  qrMode: 'auto' | 'custom';
  qrImagePath: string | null;
  qrImageUpdatedAt: string | null;
  qrDataUrl: string | null;
  logoImagePath: string | null;
  logoUpdatedAt: string | null;
  logoPreviewUrl: string | null;
}

export interface DepositSettings {
  rateUsdtUsd: number;
  quoteDurationSeconds: number;
  liveRateMaxStalenessSeconds: number;
  updatedAt: string | null;
}

/** Owner-facing notification about an event that needs Admin attention. */
export interface AdminNotification {
  id: string;
  eventType: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'critical';
  recordType: string | null;
  recordId: string | null;
  href: string;
  readAt: string | null;
  createdAt: string;
}

export interface AdminNotificationsResult {
  items: AdminNotification[];
  unreadCount: number;
  totalCount: number;
  nextOffset: number | null;
}

export interface CoinRateRefreshResult {
  id: string;
  symbol: string;
  ok: boolean;
  rateUsd?: number;
  error?: string;
}

export interface CoinRateRefreshSummary {
  usdtUsd: number;
  results: CoinRateRefreshResult[];
}

export interface OrderRefundOption {
  orderItemId: string;
  productTitle: string;
  quantity: number;
  unitPriceUsdCents: number;
  paidUsdCents: number;
  alreadyRefundedUsdCents: number;
  refundableUsdCents: number;
  eligible: boolean;
  ineligibleReason: string | null;
  childOrderId: string | null;
  childReference: string | null;
}

export interface OrderRefundOptions {
  orderId: string;
  orderReference: string;
  publicOrderReference: string;
  buyerEmail: string;
  totalUsdCents: number;
  alreadyRefundedUsdCents: number;
  items: OrderRefundOption[];
}

export interface OrderRefundResult {
  refundId: string;
  amountUsdCents: number;
  walletTransactionId: string;
  alreadyRefunded: boolean;
}

export interface DashboardOverviewSummary {
  grossRevenueUsdCents: number | null;
  pendingCryptoDepositsCount: number | null;
  availableVaultUnitsCount: number | null;
  openDisputesAndTicketsCount: number | null;
  pendingFulfillmentJobsCount: number | null;
  pendingDeposits: CryptoDepositRequest[];
  openDisputes: Dispute[];
  lowStockProducts: Product[];
  recentAuditLogs: AuditLog[];
  analytics: OwnerAnalytics | null;
  meta: BackendResponseMeta;
}

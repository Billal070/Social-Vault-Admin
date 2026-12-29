'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getAdminRepository } from '@/lib/services/unconfigured-adapter';
import type {
  AuditFilterParams,
  CategoryFilterParams,
  CryptoDepositFilterParams,
  CryptoDepositReviewInput,
  CustomerFilterParams,
  DisputeFilterParams,
  DisputeResolutionInput,
  OrderFilterParams,
  ProductFilterParams,
  TicketFilterParams,
  WalletTxFilterParams,
} from '@/lib/services/repository';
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
import type { CouponStatus, CustomerStanding, StockAdjustment, TicketStatus, AnalyticsRangeParams } from '@/lib/types/admin';
import type { CleanupCategoryKey, CleanupExecuteInput } from '@/lib/types/clear-data';

export const adminQueryKeys = {
  overview: ['admin', 'overview'] as const,
  products: (filters: ProductFilterParams) => ['admin', 'products', filters] as const,
  productDeleteEligibility: (productId: string) =>
    ['admin', 'product-delete-eligibility', productId] as const,
  stockAdjustments: (productId: string) => ['admin', 'stock-adjustments', productId] as const,
  categories: (filters: CategoryFilterParams) => ['admin', 'categories', filters] as const,
  syncSources: ['admin', 'inventory-sync-sources'] as const,
  deliveryTypes: ['admin', 'delivery-types'] as const,
  deliverySheetTabs: (spreadsheetId: string) =>
    ['admin', 'delivery-sheet-tabs', spreadsheetId] as const,
  orders: (filters: OrderFilterParams) => ['admin', 'orders', filters] as const,
  fulfillmentOutbox: ['admin', 'fulfillment-outbox'] as const,
  orderRefundOptions: (orderId: string) => ['admin', 'order-refund-options', orderId] as const,
  disputes: (filters: DisputeFilterParams) => ['admin', 'disputes', filters] as const,
  customers: (filters: CustomerFilterParams) => ['admin', 'customers', filters] as const,
  cryptoDeposits: (filters: CryptoDepositFilterParams) =>
    ['admin', 'crypto-deposits', filters] as const,
  depositMethods: ['admin', 'deposit-methods'] as const,
  depositSettings: ['admin', 'deposit-settings'] as const,
  walletTransactions: (filters: WalletTxFilterParams) =>
    ['admin', 'wallet-transactions', filters] as const,
  supportTickets: (filters: TicketFilterParams) => ['admin', 'support-tickets', filters] as const,
  ticketMessages: (ticketId: string | null) => ['admin', 'ticket-messages', ticketId] as const,
  coupons: ['admin', 'coupons'] as const,
  announcements: ['admin', 'announcements'] as const,
  auditLogs: (filters: AuditFilterParams) => ['admin', 'audit-logs', filters] as const,
  settings: ['admin', 'platform-settings'] as const,
  dataCleanupHistory: ['admin', 'data-cleanup-history'] as const,
};

export function useOverviewQuery(range: AnalyticsRangeParams) {
  return useQuery({
    queryKey: [...adminQueryKeys.overview, range] as const,
    queryFn: () => getAdminRepository().getOverview(range),
    placeholderData: (previous) => previous,
  });
}

export function useProductsQuery(filters: ProductFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.products(filters),
    queryFn: () => getAdminRepository().listProducts(filters),
  });
}

export function useStockAdjustmentsQuery(productId: string | null) {
  return useQuery({
    queryKey: adminQueryKeys.stockAdjustments(productId ?? 'none'),
    queryFn: () => getAdminRepository().listStockAdjustments(productId as string),
    enabled: Boolean(productId),
  });
}

export function useAdjustProductStockMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      productId,
      delta,
      reason,
    }: {
      productId: string;
      delta: number;
      reason: string;
    }) => getAdminRepository().adjustProductStock(productId, { delta, reason }),
    onSuccess: (res, variables) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.stockAdjustments(variables.productId) });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useCreateProductMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProductFormValues) => getAdminRepository().createProduct(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
        qc.invalidateQueries({ queryKey: ['admin', 'categories'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useUpdateProductMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ productId, input }: { productId: string; input: ProductFormValues }) =>
      getAdminRepository().updateProduct(productId, input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
        qc.invalidateQueries({ queryKey: ['admin', 'categories'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useProductDeleteEligibilityQuery(productId: string | null) {
  return useQuery({
    queryKey: adminQueryKeys.productDeleteEligibility(productId ?? 'none'),
    queryFn: () => getAdminRepository().getProductDeleteEligibility(productId as string),
    enabled: Boolean(productId),
  });
}

export function useDeleteProductMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ productId, confirmTitle }: { productId: string; confirmTitle: string }) =>
      getAdminRepository().deleteProduct(productId, { confirmTitle }),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
        qc.invalidateQueries({ queryKey: ['admin', 'categories'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
        qc.invalidateQueries({ queryKey: ['admin', 'product-delete-eligibility'] });
      }
    },
  });
}

export function useArchiveProductMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ productId }: { productId: string }) =>
      getAdminRepository().archiveProduct(productId),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
        qc.invalidateQueries({ queryKey: ['admin', 'product-delete-eligibility'] });
      }
    },
  });
}

export function useCategoriesQuery(filters: CategoryFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.categories(filters),
    queryFn: () => getAdminRepository().listCategories(filters),
  });
}

export function useCreateCategoryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CategoryFormValues) => getAdminRepository().createCategory(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'categories'] });
      }
    },
  });
}

export function useUpdateCategoryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ categoryId, input }: { categoryId: string; input: CategoryFormValues }) =>
      getAdminRepository().updateCategory(categoryId, input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'categories'] });
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
      }
    },
  });
}

export function useInventorySyncSourcesQuery() {
  return useQuery({
    queryKey: adminQueryKeys.syncSources,
    queryFn: () => getAdminRepository().listInventorySyncSources(),
  });
}

export function useCreateInventorySyncSourceMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: InventorySyncSourceFormValues) =>
      getAdminRepository().createInventorySyncSource(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.syncSources });
      }
    },
  });
}

export function useToggleInventorySyncSourceMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ syncSourceId, isEnabled }: { syncSourceId: string; isEnabled: boolean }) =>
      getAdminRepository().toggleInventorySyncSource(syncSourceId, isEnabled),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.syncSources });
      }
    },
  });
}

export function useUpdateInventorySyncSourceMappingMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      syncSourceId,
      input,
    }: {
      syncSourceId: string;
      input: InventorySyncSourceMappingValues;
    }) => getAdminRepository().updateInventorySyncSourceMapping(syncSourceId, input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.syncSources });
        qc.invalidateQueries({ queryKey: adminQueryKeys.deliveryTypes });
      }
    },
  });
}

export function useTriggerGoogleSheetSyncMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (syncSourceId: string) =>
      getAdminRepository().triggerGoogleSheetSync(syncSourceId),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.syncSources });
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useDeliveryTypesQuery() {
  return useQuery({
    queryKey: adminQueryKeys.deliveryTypes,
    queryFn: () => getAdminRepository().listDeliveryTypes(),
  });
}

export function useDeliveryTypeSheetTabsQuery(spreadsheetId: string) {
  return useQuery({
    queryKey: adminQueryKeys.deliverySheetTabs(spreadsheetId),
    queryFn: () => getAdminRepository().listDeliveryTypeSheetTabs(spreadsheetId),
    enabled: spreadsheetId.trim().length >= 10,
    retry: false,
    staleTime: 60_000,
  });
}

export function useCreateDeliveryTypeMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: DeliveryTypeFormValues) =>
      getAdminRepository().createDeliveryType(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.deliveryTypes });
      }
    },
  });
}

export function useUpdateDeliveryTypeMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      deliveryTypeId,
      input,
    }: {
      deliveryTypeId: string;
      input: DeliveryTypeFormValues;
    }) => getAdminRepository().updateDeliveryType(deliveryTypeId, input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.deliveryTypes });
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
      }
    },
  });
}

export function useSetDeliveryTypeEnabledMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      deliveryTypeId,
      isEnabled,
    }: {
      deliveryTypeId: string;
      isEnabled: boolean;
    }) => getAdminRepository().setDeliveryTypeEnabled(deliveryTypeId, isEnabled),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.deliveryTypes });
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
      }
    },
  });
}

export function useDeleteDeliveryTypeMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (deliveryTypeId: string) =>
      getAdminRepository().deleteDeliveryType(deliveryTypeId),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.deliveryTypes });
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
      }
    },
  });
}

export function useOrdersQuery(filters: OrderFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.orders(filters),
    queryFn: () => getAdminRepository().listOrders(filters),
  });
}

export function useRunFulfillmentSweepMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderId?: string) => getAdminRepository().runFulfillmentSweep(orderId),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'orders'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useFulfillmentOutboxQuery() {
  return useQuery({
    queryKey: adminQueryKeys.fulfillmentOutbox,
    queryFn: () => getAdminRepository().getFulfillmentOutbox(),
    refetchInterval: 30_000,
  });
}

export function useOrderRefundOptionsQuery(orderId: string | null) {
  return useQuery({
    queryKey: adminQueryKeys.orderRefundOptions(orderId ?? 'none'),
    queryFn: () => getAdminRepository().getOrderRefundOptions(orderId as string),
    enabled: Boolean(orderId),
  });
}

export function useRefundOrderItemMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      orderId,
      input,
    }: {
      orderId: string;
      input: { orderItemId: string; reason: string; idempotencyKey?: string };
    }) => getAdminRepository().refundOrderItem(orderId, input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'orders'] });
        qc.invalidateQueries({ queryKey: ['admin', 'order-refund-options'] });
        qc.invalidateQueries({ queryKey: ['admin', 'wallet-transactions'] });
        qc.invalidateQueries({ queryKey: ['admin', 'customers'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.fulfillmentOutbox });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useOrderDeliveryUrlMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => getAdminRepository().requestOrderDeliveryUrl(orderId),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
      }
    },
  });
}

export function useDisputesQuery(filters: DisputeFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.disputes(filters),
    queryFn: () => getAdminRepository().listDisputes(filters),
  });
}

export function useResolveDisputeMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: DisputeResolutionInput) => getAdminRepository().resolveDispute(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'disputes'] });
        qc.invalidateQueries({ queryKey: ['admin', 'orders'] });
        qc.invalidateQueries({ queryKey: ['admin', 'wallet-transactions'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useCustomersQuery(filters: CustomerFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.customers(filters),
    queryFn: () => getAdminRepository().listCustomers(filters),
  });
}

export function useUpdateCustomerStandingMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ customerId, standing }: { customerId: string; standing: CustomerStanding }) =>
      getAdminRepository().updateCustomerStanding(customerId, standing),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'customers'] });
        qc.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
      }
    },
  });
}

export function useCryptoDepositsQuery(filters: CryptoDepositFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.cryptoDeposits(filters),
    queryFn: () => getAdminRepository().listCryptoDeposits(filters),
  });
}

export function useCryptoDepositDetailQuery(depositId: string | null) {
  return useQuery({
    queryKey: ['admin-crypto-deposit', depositId],
    queryFn: () => getAdminRepository().getCryptoDeposit(depositId as string),
    enabled: Boolean(depositId),
    retry: 1,
  });
}

export function useDepositMethodsQuery() {
  return useQuery({
    queryKey: adminQueryKeys.depositMethods,
    queryFn: () => getAdminRepository().listDepositPaymentMethods(),
  });
}

export function useUpdateDepositMethodMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      methodId,
      input,
    }: {
      methodId: string;
      input: DepositPaymentMethodUpdateValues;
    }) => getAdminRepository().updateDepositPaymentMethod(methodId, input),
    onSuccess: (res) => {
      if (res.ok) qc.invalidateQueries({ queryKey: adminQueryKeys.depositMethods });
    },
  });
}

export function useCreateDepositMethodMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: DepositPaymentMethodCreateValues) =>
      getAdminRepository().createDepositPaymentMethod(input),
    onSuccess: (res) => {
      if (res.ok) qc.invalidateQueries({ queryKey: adminQueryKeys.depositMethods });
    },
  });
}

export function useDepositSettingsQuery() {
  return useQuery({
    queryKey: adminQueryKeys.depositSettings,
    queryFn: () => getAdminRepository().getDepositSettings(),
  });
}

export function useUpdateDepositSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: DepositSettingsValues) =>
      getAdminRepository().saveDepositSettings(input),
    onSuccess: (res) => {
      if (res.ok) qc.invalidateQueries({ queryKey: adminQueryKeys.depositSettings });
    },
  });
}

export function useRefreshCoinRatesMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => getAdminRepository().refreshCoinRates(),
    onSuccess: (res) => {
      if (res.ok) qc.invalidateQueries({ queryKey: adminQueryKeys.depositMethods });
    },
  });
}

export function useReviewCryptoDepositMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CryptoDepositReviewInput) =>
      getAdminRepository().reviewCryptoDeposit(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'crypto-deposits'] });
        qc.invalidateQueries({ queryKey: ['admin', 'wallet-transactions'] });
        qc.invalidateQueries({ queryKey: ['admin', 'customers'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useWalletTransactionsQuery(filters: WalletTxFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.walletTransactions(filters),
    queryFn: () => getAdminRepository().listWalletTransactions(filters),
  });
}

export function useWalletAdjustmentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: WalletAdjustmentFormValues) =>
      getAdminRepository().submitWalletAdjustment(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'wallet-transactions'] });
        qc.invalidateQueries({ queryKey: ['admin', 'customers'] });
        qc.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
      }
    },
  });
}

export function useSupportTicketsQuery(filters: TicketFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.supportTickets(filters),
    queryFn: () => getAdminRepository().listSupportTickets(filters),
  });
}

export function useTicketMessagesQuery(ticketId: string | null) {
  return useQuery({
    queryKey: adminQueryKeys.ticketMessages(ticketId),
    queryFn: () =>
      ticketId ? getAdminRepository().listTicketMessages(ticketId) : Promise.resolve([]),
    enabled: Boolean(ticketId),
  });
}

export function useSendTicketReplyMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      ticketId,
      body,
      nextStatus,
      files,
      requestId,
    }: {
      ticketId: string;
      body: string;
      nextStatus?: TicketStatus;
      files?: File[];
      requestId?: string;
    }) =>
      getAdminRepository().sendTicketReply(
        ticketId,
        body,
        nextStatus,
        files,
        requestId
      ),
    onSuccess: (res, vars) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.ticketMessages(vars.ticketId) });
        qc.invalidateQueries({ queryKey: ['admin', 'support-tickets'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useUpdateSupportTicketMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ticketId, input }: { ticketId: string; input: SupportTicketUpdateValues }) =>
      getAdminRepository().updateSupportTicket(ticketId, input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'support-tickets'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useCouponsQuery() {
  return useQuery({
    queryKey: adminQueryKeys.coupons,
    queryFn: () => getAdminRepository().listCoupons(),
  });
}

export function useCreateCouponMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CouponFormValues) => getAdminRepository().createCoupon(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.coupons });
      }
    },
  });
}

export function useUpdateCouponStatusMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ couponId, status }: { couponId: string; status: CouponStatus }) =>
      getAdminRepository().updateCouponStatus(couponId, status),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.coupons });
      }
    },
  });
}

export function useAnnouncementsQuery() {
  return useQuery({
    queryKey: adminQueryKeys.announcements,
    queryFn: () => getAdminRepository().listAnnouncements(),
  });
}

export function useCreateAnnouncementMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AnnouncementFormValues) =>
      getAdminRepository().createAnnouncement(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.announcements });
      }
    },
  });
}

export function useUpdateAnnouncementPublishedMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ announcementId, isPublished }: { announcementId: string; isPublished: boolean }) =>
      getAdminRepository().updateAnnouncementPublished(announcementId, isPublished),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.announcements });
      }
    },
  });
}

export function useAuditLogsQuery(filters: AuditFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.auditLogs(filters),
    queryFn: () => getAdminRepository().listAuditLogs(filters),
  });
}

export function usePlatformSettingsQuery() {
  return useQuery({
    queryKey: adminQueryKeys.settings,
    queryFn: () => getAdminRepository().getPlatformSettings(),
  });
}

export function useSavePlatformSettingsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PlatformSettingsFormValues) =>
      getAdminRepository().savePlatformSettings(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.settings });
      }
    },
  });
}

export function useDataCleanupHistoryQuery() {
  return useQuery({
    queryKey: adminQueryKeys.dataCleanupHistory,
    queryFn: () => getAdminRepository().listDataCleanupHistory(),
  });
}

export function useDataCleanupPreviewMutation() {
  return useMutation({
    mutationFn: (categories: CleanupCategoryKey[]) =>
      getAdminRepository().previewDataCleanup(categories),
  });
}

export function useExecuteDataCleanupMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CleanupExecuteInput) => getAdminRepository().executeDataCleanup(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.dataCleanupHistory });
        qc.invalidateQueries({ queryKey: ['admin'] });
      }
    },
  });
}

export function useRetryDataCleanupMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (operationId: string) => getAdminRepository().retryDataCleanup(operationId),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.dataCleanupHistory });
      }
    },
  });
}

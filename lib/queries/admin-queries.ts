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
  VaultBatchImportInput,
  VaultFilterParams,
  WalletTxFilterParams,
} from '@/lib/services/repository';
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
import type { CouponStatus, CustomerStanding, TicketStatus } from '@/lib/types/admin';

export const adminQueryKeys = {
  overview: ['admin', 'overview'] as const,
  products: (filters: ProductFilterParams) => ['admin', 'products', filters] as const,
  categories: (filters: CategoryFilterParams) => ['admin', 'categories', filters] as const,
  vaultItems: (filters: VaultFilterParams) => ['admin', 'vault-items', filters] as const,
  syncSources: ['admin', 'inventory-sync-sources'] as const,
  orders: (filters: OrderFilterParams) => ['admin', 'orders', filters] as const,
  disputes: (filters: DisputeFilterParams) => ['admin', 'disputes', filters] as const,
  customers: (filters: CustomerFilterParams) => ['admin', 'customers', filters] as const,
  cryptoDeposits: (filters: CryptoDepositFilterParams) =>
    ['admin', 'crypto-deposits', filters] as const,
  walletTransactions: (filters: WalletTxFilterParams) =>
    ['admin', 'wallet-transactions', filters] as const,
  supportTickets: (filters: TicketFilterParams) => ['admin', 'support-tickets', filters] as const,
  ticketMessages: (ticketId: string | null) => ['admin', 'ticket-messages', ticketId] as const,
  coupons: ['admin', 'coupons'] as const,
  announcements: ['admin', 'announcements'] as const,
  auditLogs: (filters: AuditFilterParams) => ['admin', 'audit-logs', filters] as const,
  settings: ['admin', 'platform-settings'] as const,
};

export function useOverviewQuery() {
  return useQuery({
    queryKey: adminQueryKeys.overview,
    queryFn: () => getAdminRepository().getOverview(),
  });
}

export function useProductsQuery(filters: ProductFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.products(filters),
    queryFn: () => getAdminRepository().listProducts(filters),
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

export function useVaultItemsQuery(filters: VaultFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.vaultItems(filters),
    queryFn: () => getAdminRepository().listVaultItems(filters),
  });
}

export function useImportVaultBatchMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: VaultBatchImportInput) => getAdminRepository().importVaultBatch(input),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'vault-items'] });
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useRevealVaultSecretMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ vaultItemId, reason }: { vaultItemId: string; reason: string }) =>
      getAdminRepository().revealVaultSecret(vaultItemId, reason),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
        qc.invalidateQueries({ queryKey: ['admin', 'vault-items'] });
      }
    },
  });
}

export function useExportVaultItemsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ vaultItemIds, reason }: { vaultItemIds: string[]; reason: string }) =>
      getAdminRepository().exportVaultItems(vaultItemIds, reason),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
      }
    },
  });
}

export function useUpdateVaultItemStatusMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      vaultItemId,
      status,
    }: {
      vaultItemId: string;
      status: 'available' | 'quarantined';
    }) => getAdminRepository().updateVaultItemStatus(vaultItemId, status),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'vault-items'] });
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
      }
    },
  });
}

export function useRotateVaultKeysMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => getAdminRepository().rotateVaultKeys(),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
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

export function useTriggerGoogleSheetSyncMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (syncSourceId: string) =>
      getAdminRepository().triggerGoogleSheetSync(syncSourceId),
    onSuccess: (res) => {
      if (res.ok) {
        qc.invalidateQueries({ queryKey: adminQueryKeys.syncSources });
        qc.invalidateQueries({ queryKey: ['admin', 'vault-items'] });
        qc.invalidateQueries({ queryKey: ['admin', 'products'] });
        qc.invalidateQueries({ queryKey: adminQueryKeys.overview });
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
        qc.invalidateQueries({ queryKey: ['admin', 'vault-items'] });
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
    }: {
      ticketId: string;
      body: string;
      nextStatus?: TicketStatus;
    }) => getAdminRepository().sendTicketReply(ticketId, body, nextStatus),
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

'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { getAdminRepository } from '@/lib/services/unconfigured-adapter';
import type {
  AuditFilterParams,
  CategoryFilterParams,
  CryptoDepositFilterParams,
  CustomerFilterParams,
  DisputeFilterParams,
  OrderFilterParams,
  ProductFilterParams,
  TicketFilterParams,
  VaultFilterParams,
  WalletTxFilterParams,
} from '@/lib/services/repository';
import type {
  AnnouncementFormValues,
  CategoryFormValues,
  CouponFormValues,
  PlatformSettingsFormValues,
  ProductFormValues,
  WalletAdjustmentFormValues,
} from '@/lib/schemas/admin';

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
  return useMutation({
    mutationFn: (input: ProductFormValues) => getAdminRepository().createProduct(input),
  });
}

export function useCategoriesQuery(filters: CategoryFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.categories(filters),
    queryFn: () => getAdminRepository().listCategories(filters),
  });
}

export function useCreateCategoryMutation() {
  return useMutation({
    mutationFn: (input: CategoryFormValues) => getAdminRepository().createCategory(input),
  });
}

export function useVaultItemsQuery(filters: VaultFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.vaultItems(filters),
    queryFn: () => getAdminRepository().listVaultItems(filters),
  });
}

export function useInventorySyncSourcesQuery() {
  return useQuery({
    queryKey: adminQueryKeys.syncSources,
    queryFn: () => getAdminRepository().listInventorySyncSources(),
  });
}

export function useOrdersQuery(filters: OrderFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.orders(filters),
    queryFn: () => getAdminRepository().listOrders(filters),
  });
}

export function useDisputesQuery(filters: DisputeFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.disputes(filters),
    queryFn: () => getAdminRepository().listDisputes(filters),
  });
}

export function useCustomersQuery(filters: CustomerFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.customers(filters),
    queryFn: () => getAdminRepository().listCustomers(filters),
  });
}

export function useCryptoDepositsQuery(filters: CryptoDepositFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.cryptoDeposits(filters),
    queryFn: () => getAdminRepository().listCryptoDeposits(filters),
  });
}

export function useWalletTransactionsQuery(filters: WalletTxFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.walletTransactions(filters),
    queryFn: () => getAdminRepository().listWalletTransactions(filters),
  });
}

export function useWalletAdjustmentMutation() {
  return useMutation({
    mutationFn: (input: WalletAdjustmentFormValues) =>
      getAdminRepository().submitWalletAdjustment(input),
  });
}

export function useSupportTicketsQuery(filters: TicketFilterParams) {
  return useQuery({
    queryKey: adminQueryKeys.supportTickets(filters),
    queryFn: () => getAdminRepository().listSupportTickets(filters),
  });
}

export function useCouponsQuery() {
  return useQuery({
    queryKey: adminQueryKeys.coupons,
    queryFn: () => getAdminRepository().listCoupons(),
  });
}

export function useCreateCouponMutation() {
  return useMutation({
    mutationFn: (input: CouponFormValues) => getAdminRepository().createCoupon(input),
  });
}

export function useAnnouncementsQuery() {
  return useQuery({
    queryKey: adminQueryKeys.announcements,
    queryFn: () => getAdminRepository().listAnnouncements(),
  });
}

export function useCreateAnnouncementMutation() {
  return useMutation({
    mutationFn: (input: AnnouncementFormValues) =>
      getAdminRepository().createAnnouncement(input),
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
  return useMutation({
    mutationFn: (input: PlatformSettingsFormValues) =>
      getAdminRepository().savePlatformSettings(input),
  });
}

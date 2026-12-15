import type { LucideIcon } from 'lucide-react';
import {
  Bell,
  Coins,
  FolderTree,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  Package,
  QrCode,
  Scale,
  Settings,
  ShieldCheck,
  ShoppingBag,
  TableProperties,
  Users,
} from 'lucide-react';

export interface NavItemConfig {
  label: string;
  href: string;
  icon: LucideIcon;
  section: string;
  description: string;
  /** Which actionable pending count (if any) is shown beside this item. */
  badgeKey?: 'orders' | 'deposits' | 'support';
}

export interface NavSectionConfig {
  title: string;
  items: NavItemConfig[];
}

export const ADMIN_NAV_SECTIONS: NavSectionConfig[] = [
  {
    title: 'Overview',
    items: [
      {
        label: 'Dashboard',
        href: '/',
        icon: LayoutDashboard,
        section: 'Overview',
        description: 'Executive summary and operational queues',
      },
    ],
  },
  {
    title: 'Catalog & Inventory',
    items: [
      {
        label: 'Products',
        href: '/products',
        icon: Package,
        section: 'Catalog & Inventory',
        description: 'USD-priced listings launching with Facebook-related products',
      },
      {
        label: 'Categories',
        href: '/categories',
        icon: FolderTree,
        section: 'Catalog & Inventory',
        description: 'Extensible platform and category taxonomy',
      },
      {
        label: 'Account Types',
        href: '/delivery-types',
        icon: TableProperties,
        section: 'Catalog & Inventory',
        description: 'Inventory tab GIDs, explicit platforms and product assignment',
      },
    ],
  },
  {
    title: 'Commerce & Resolution',
    items: [
      {
        label: 'Orders',
        href: '/orders',
        icon: ShoppingBag,
        section: 'Commerce & Resolution',
        description: 'Order fulfillment ledger and private delivery assignments',
        badgeKey: 'orders',
      },
      {
        label: 'Disputes',
        href: '/disputes',
        icon: Scale,
        section: 'Commerce & Resolution',
        description: 'Warranty replacement claims and USD wallet refunds',
      },
    ],
  },
  {
    title: 'Customers & Finance',
    items: [
      {
        label: 'Customers',
        href: '/customers',
        icon: Users,
        section: 'Customers & Finance',
        description: 'Buyer accounts, standing controls, and spend history',
      },
      {
        label: 'Wallets & Crypto',
        href: '/wallets',
        icon: Coins,
        section: 'Customers & Finance',
        description: 'Manual cryptocurrency deposit verification and USD wallet ledger',
        badgeKey: 'deposits',
      },
      {
        label: 'Deposit Methods',
        href: '/deposit-methods',
        icon: QrCode,
        section: 'Customers & Finance',
        description: 'USDT TRC20/BEP20 addresses, QR payloads and deposit limits',
      },
    ],
  },
  {
    title: 'Engagement',
    items: [
      {
        label: 'Support Tickets',
        href: '/support',
        icon: LifeBuoy,
        section: 'Engagement',
        description: 'Buyer messaging inbox and contextual order triage',
        badgeKey: 'support',
      },
      {
        label: 'Promotions',
        href: '/promotions',
        icon: Megaphone,
        section: 'Engagement',
        description: 'USD coupon codes and buyer-facing storefront announcements',
      },
    ],
  },
  {
    title: 'Governance',
    items: [
      {
        label: 'Audit & Security',
        href: '/audit',
        icon: ShieldCheck,
        section: 'Governance',
        description: 'Immutable Owner action logs and security audit trail',
      },
      {
        label: 'Notifications',
        href: '/notifications',
        icon: Bell,
        section: 'Governance',
        description: 'Owner alert history and desktop notification preferences',
      },
      {
        label: 'Settings',
        href: '/settings',
        icon: Settings,
        section: 'Governance',
        description: 'Single-Owner marketplace, crypto, delivery, and security preferences',
      },
    ],
  },
];

export const ALL_ADMIN_NAV_ITEMS: NavItemConfig[] = ADMIN_NAV_SECTIONS.flatMap(
  (section) => section.items
);

export function getNavItemByPath(pathname: string): NavItemConfig {
  const exact = ALL_ADMIN_NAV_ITEMS.find((item) => item.href === pathname);
  if (exact) return exact;
  const matched = ALL_ADMIN_NAV_ITEMS.find(
    (item) => item.href !== '/' && pathname.startsWith(item.href)
  );
  return matched ?? ALL_ADMIN_NAV_ITEMS[0];
}

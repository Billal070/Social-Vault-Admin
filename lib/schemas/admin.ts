import { z } from 'zod';
import { validateColumnMapping } from '../format/delivery';

const usdPriceRegex = /^\d+(\.\d{1,2})?$/;
const signedUsdRegex = /^-?\d+(\.\d{1,2})?$/;

export const productFormSchema = z.object({
  title: z.string().trim().min(3, 'Enter a listing title (min 3 characters).').max(120),
  slug: z
    .string()
    .trim()
    .min(2, 'Slug is required.')
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers, and hyphens only.'),
  platformName: z
    .string()
    .trim()
    .min(2, 'Specify a platform name (e.g., Facebook).')
    .max(60),
  categoryId: z
    .string()
    .trim()
    .uuid('Select an available category.'),
  priceUsd: z
    .string()
    .trim()
    .regex(usdPriceRegex, 'Enter a valid USD amount (e.g., 24.50).')
    .refine((val) => Number(val) > 0, 'Price must be greater than $0.00.'),
  fulfillmentMode: z.enum(['credential_vault', 'private_file', 'combined']),
  warrantyHours: z
    .number({ message: 'Enter a valid number of hours.' })
    .int('Must be a whole number of hours.')
    .min(0, 'Warranty cannot be negative.')
    .max(720, 'Maximum warranty window is 720 hours.'),
  stockQuantity: z
    .number({ message: 'Enter a valid stock quantity.' })
    .int('Stock must be a whole number.')
    .min(0, 'Stock cannot be negative.')
    .max(1000000, 'Stock quantity is too large.'),
  lowStockThreshold: z
    .number({ message: 'Enter a valid low-stock threshold.' })
    .int('Threshold must be a whole number.')
    .min(0, 'Threshold cannot be negative.')
    .max(10000, 'Threshold is too large.'),
  status: z.enum(['active', 'draft', 'out_of_stock', 'archived']),
  buyerSummary: z
    .string()
    .trim()
    .max(500, 'Buyer summary is limited to 500 characters.'),
  internalFulfillmentNote: z.string().trim().max(400),
  // Automated delivery configuration. Optional so existing callers keep working;
  // the Admin API treats undefined as "disabled / no mapping".
  deliveryEnabled: z.boolean().optional(),
  deliveryTypeId: z
    .union([z.literal(''), z.string().trim().uuid('Select a valid Delivery Type.')])
    .optional(),
});

export type ProductFormValues = z.infer<typeof productFormSchema>;

const spreadsheetIdSchema = z
  .string()
  .trim()
  .min(10, 'Enter a valid Google Spreadsheet ID.')
  .max(120)
  .regex(
    /^[A-Za-z0-9_-]+$/,
    'Spreadsheet ID may only contain letters, numbers, dashes, and underscores.'
  );

const sheetGidSchema = z
  .number({ message: 'Enter the numeric tab GID.' })
  .int('Tab GID must be a whole number.')
  .min(0, 'Tab GID cannot be negative.')
  .max(2147483647, 'Tab GID is out of range.');

export const deliveryTypeFormSchema = z.object({
  label: z.string().trim().min(2, 'Enter a Delivery Type label.').max(80),
  platform: z.enum(['facebook', 'instagram', 'twitter', 'gmail']),
  sourceSpreadsheetId: spreadsheetIdSchema,
  sourceSheetGid: sheetGidSchema,
  sourceSheetTitle: z.string().trim().max(120).optional(),
  // Buyer Template is no longer required for delivery. Kept optional for
  // legacy rows only; the Owner UI does not send them.
  templateSpreadsheetId: spreadsheetIdSchema.optional(),
  templateSheetGid: sheetGidSchema.optional(),
  templateSheetTitle: z.string().trim().max(120).optional(),
  columnMapping: z
    .record(z.string(), z.string())
    .optional()
    .superRefine((value, ctx) => {
      const message = validateColumnMapping(value);
      if (message) ctx.addIssue({ code: 'custom', message });
    }),
  isEnabled: z.boolean(),
}).refine(
  (value) =>
    !(
      value.templateSpreadsheetId &&
      value.templateSheetGid !== undefined &&
      value.sourceSpreadsheetId === value.templateSpreadsheetId &&
      value.sourceSheetGid === value.templateSheetGid
    ),
  {
    message: 'Source and Buyer Template must be different spreadsheet tabs.',
    path: ['templateSheetGid'],
  }
);

export type DeliveryTypeFormValues = z.infer<typeof deliveryTypeFormSchema>;

export const CATEGORY_ICON_OPTIONS = [
  'shield',
  'users',
  'megaphone',
  'badge-check',
  'globe',
  'layers',
  'tag',
  'wallet',
  'sparkles',
] as const;

export const categoryFormSchema = z.object({
  name: z.string().trim().min(2, 'Category name is required.').max(80),
  slug: z
    .string()
    .trim()
    .min(2, 'Slug is required.')
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers, and hyphens only.'),
  platformName: z
    .string()
    .trim()
    .min(2, 'Platform name is required (e.g., Facebook).')
    .max(60),
  description: z.string().trim().min(6, 'Provide a short category description.').max(260),
  defaultCredentialTemplate: z.enum(['fb-standard-4', 'fb-2fa-5', 'fb-full-6']),
  icon: z.enum(CATEGORY_ICON_OPTIONS),
  sortOrder: z
    .number({ message: 'Enter a valid priority number.' })
    .int('Must be a whole number.')
    .min(0)
    .max(999),
  isVisible: z.boolean(),
});

export type CategoryFormValues = z.infer<typeof categoryFormSchema>;

export const stockAdjustmentSchema = z.object({
  delta: z
    .number({ message: 'Enter a valid stock change.' })
    .int('Stock change must be a whole number.')
    .min(-1000000, 'Stock change is too large.')
    .max(1000000, 'Stock change is too large.')
    .refine((value) => value !== 0, 'Stock change cannot be zero.'),
  reason: z
    .string()
    .trim()
    .min(3, 'Provide a reason for this stock change.')
    .max(240, 'Reason must be 240 characters or fewer.'),
});

export type StockAdjustmentValues = z.infer<typeof stockAdjustmentSchema>;

export const walletAdjustmentSchema = z.object({
  buyerEmail: z.string().trim().email('Enter a valid buyer email address.'),
  amountUsdDelta: z
    .string()
    .trim()
    .regex(signedUsdRegex, 'Enter a valid USD adjustment (e.g., 25.00 or -10.00).')
    .refine((val) => Number(val) !== 0, 'Adjustment amount cannot be zero.'),
  reference: z.string().trim().min(3, 'Enter a reference or ticket ID.').max(80),
  auditReason: z
    .string()
    .trim()
    .min(8, 'Provide a clear audit reason (min 8 characters).')
    .max(300),
});

export type WalletAdjustmentFormValues = z.infer<typeof walletAdjustmentSchema>;

export const couponFormSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3, 'Coupon code must be at least 3 characters.')
    .max(32)
    .regex(/^[A-Z0-9_-]+$/, 'Use uppercase letters, numbers, dashes, or underscores.'),
  discountType: z.enum(['percentage', 'fixed_usd']),
  discountValue: z
    .number({ message: 'Enter a valid discount value.' })
    .positive('Discount value must be greater than 0.'),
  minSpendUsd: z
    .string()
    .trim()
    .regex(usdPriceRegex, 'Enter a valid USD amount (e.g., 20.00).'),
  maxRedemptions: z.string().trim(),
  expiresAt: z.string().trim(),
});

export type CouponFormValues = z.infer<typeof couponFormSchema>;

export const announcementFormSchema = z.object({
  title: z.string().trim().min(4, 'Headline must be at least 4 characters.').max(100),
  message: z
    .string()
    .trim()
    .min(10, 'Write a clear buyer-facing announcement (no internal workflow details).')
    .max(320),
  tone: z.enum(['info', 'notice', 'maintenance']),
  isPublished: z.boolean(),
});

export type AnnouncementFormValues = z.infer<typeof announcementFormSchema>;

export const ticketReplySchema = z.object({
  body: z.string().trim().min(2, 'Enter a message before sending.').max(2000),
});

export type TicketReplyFormValues = z.infer<typeof ticketReplySchema>;

export const platformSettingsSchema = z.object({
  marketplaceName: z.string().trim().min(2, 'Marketplace name is required.').max(80),
  supportEmail: z.string().trim().email('Enter a valid support email address.'),
  timezone: z.string().trim().min(2, 'Select a timezone.'),
  acceptedCryptoAssets: z
    .string()
    .trim()
    .min(3, 'List at least one supported cryptocurrency (e.g., USDT TRC20, BTC, ETH).'),
  minCryptoDepositUsd: z
    .number({ message: 'Enter a valid USD amount.' })
    .min(0.2, 'Minimum deposit must be at least $0.20.'),
  maxCryptoDepositUsd: z
    .number({ message: 'Enter a valid USD amount.' })
    .min(0.2, 'Maximum deposit must be at least $0.20.'),
  defaultCredentialDelimiter: z.enum([':', '|', ';']),
  defaultWarrantyHours: z
    .number({ message: 'Enter whole hours.' })
    .int()
    .min(0)
    .max(720),
  privateFileRetentionDays: z
    .number({ message: 'Enter whole days.' })
    .int()
    .min(1)
    .max(365),
  googleSheetsSyncEnabled: z.boolean(),
  ownerDisplayName: z.string().trim().min(2, 'Owner display name is required.').max(80),
  ownerEmail: z.string().trim().email('Enter a valid Owner email address.'),
  sessionTimeoutMinutes: z
    .number({ message: 'Enter minutes between 15 and 1440.' })
    .int()
    .min(15)
    .max(1440),
  optionalTwoFactorEnabled: z.boolean(),
  maintenanceMode: z.boolean(),
  maintenanceHeading: z
    .string()
    .trim()
    .min(3, 'Maintenance heading is required.')
    .max(120, 'Keep the heading under 120 characters.'),
  maintenanceMessage: z
    .string()
    .trim()
    .min(10, 'Write a short maintenance message.')
    .max(1000, 'Keep the message under 1000 characters.'),
  maintenanceReopensAt: z
    .string()
    .trim()
    .max(40)
    .refine(
      (value) => value === '' || !Number.isNaN(new Date(value).getTime()),
      'Enter a valid reopening date and time.'
    ),
});

export type PlatformSettingsFormValues = z.infer<typeof platformSettingsSchema>;

export const ownerSignInPreviewSchema = z.object({
  email: z.string().trim().email('Enter a valid Owner email address.'),
  password: z.string().min(6, 'Password must be at least 6 characters.'),
});

export type OwnerSignInPreviewValues = z.infer<typeof ownerSignInPreviewSchema>;

const inventorySyncColumnFields = {
  sourceRecordIdCol: z.string().trim().min(1, 'Stable Record ID column header is required.').max(60),
  usernameCol: z.string().trim().min(1, 'Username column header is required.').max(60),
  passwordCol: z.string().trim().min(1, 'Password column header is required.').max(60),
  statusCol: z.string().trim().min(1, 'Status column header is required.').max(60),
  orderIdCol: z.string().trim().min(1, 'Order ID column header is required.').max(60),
  buyerIdCol: z.string().trim().min(1, 'Buyer ID column header is required.').max(60),
  emailCol: z.string().trim().max(60),
  emailPasswordCol: z.string().trim().max(60),
  twoFactorSecretCol: z.string().trim().max(60),
  recoveryInfoCol: z.string().trim().max(60),
};

export const inventorySyncSourceMappingSchema = z.object({
  ...inventorySyncColumnFields,
  isEnabled: z.boolean().optional(),
});

export type InventorySyncSourceMappingValues = z.infer<
  typeof inventorySyncSourceMappingSchema
>;

export const inventorySyncSourceFormSchema = z
  .object({
  label: z.string().trim().min(3, 'Provide a sync mapping label (min 3 characters).').max(80),
  spreadsheetId: z
    .string()
    .trim()
    .min(10, 'Enter a valid Google Spreadsheet ID.')
    .max(120)
    .regex(/^[A-Za-z0-9_-]+$/, 'Spreadsheet ID may only contain letters, numbers, dashes, and underscores.')
    .optional(),
  sheetTabName: z.string().trim().min(1, 'Sheet tab name is required.').max(80).optional(),
  targetProductId: z.union([z.literal(''), z.string().uuid('Select a valid target product.')]).optional(),
  deliveryTypeId: z
    .union([z.literal(''), z.string().uuid('Select a valid Delivery Type.')])
    .optional(),
  ...inventorySyncColumnFields,
  isEnabled: z.boolean(),
})
  .superRefine((value, ctx) => {
    const hasProduct = Boolean(value.targetProductId);
    const hasDeliveryType = Boolean(value.deliveryTypeId);
    if (hasProduct === hasDeliveryType) {
      ctx.addIssue({
        code: 'custom',
        message: 'Choose exactly one inventory target: a product or a Delivery Type.',
        path: ['deliveryTypeId'],
      });
    }
    if (!hasDeliveryType && (!value.spreadsheetId || !value.sheetTabName)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Spreadsheet ID and tab name are required for product-targeted sync.',
        path: ['spreadsheetId'],
      });
    }
  });

export type InventorySyncSourceFormValues = z.infer<typeof inventorySyncSourceFormSchema>;

export const depositMethodBaseSchema = z.object({
  methodType: z.enum(['crypto', 'binance_pay']),
  asset: z
    .string()
    .trim()
    .min(2, 'Enter a token symbol.')
    .max(12)
    .regex(/^[A-Z0-9]+$/, 'Use uppercase letters and numbers only (e.g. USDT).'),
  network: z
    .string()
    .trim()
    .min(2, 'Enter a network code.')
    .max(24)
    .regex(/^[A-Z0-9_]+$/, 'Use uppercase letters, numbers and underscores (e.g. TRC20).'),
  networkDisplayName: z
    .string()
    .trim()
    .min(2, 'Enter a display name.')
    .max(80),
  walletAddress: z.string().trim().max(200).optional(),
  payIdentifier: z.string().trim().max(120).optional(),
  payEmail: z.union([z.string().trim().email('Enter a valid email address.'), z.literal('')]).optional(),
  qrPayload: z.string().trim().max(500).optional(),
  memo: z.string().trim().max(120).optional(),
  instructions: z
    .string()
    .trim()
    .min(10, 'Provide payment instructions.')
    .max(1000),
  minUsdCents: z.number().int().min(20, 'Minimum deposit is $0.20.'),
  maxUsdCents: z.number().int().min(20),
  avgProcessingMinutes: z.number().int().min(1).max(10080).nullable().optional(),
  rateSource: z.enum(['manual', 'live']),
  manualRateUsd: z
    .number({ message: 'Enter a valid rate.' })
    .positive('Rate must be greater than zero.')
    .max(1000000000),
  binanceSymbol: z
    .union([
      z.string().trim().regex(/^[A-Z0-9]{5,20}$/, 'Use an uppercase Binance pair like BTCUSDT.'),
      z.literal(''),
    ])
    .optional(),
  feeType: z.enum(['none', 'fixed', 'percent']),
  feeFixedUsdCents: z.number().int().min(0).max(100000000),
  feePercent: z.number().min(0).max(100),
  feeMinUsdCents: z.number().int().min(0).max(100000000),
  feeMaxUsdCents: z.number().int().min(0).max(100000000).nullable(),
  proofRequired: z.boolean(),
  isEnabled: z.boolean(),
  sortOrder: z.number().int().min(0).max(100),
});

export const depositPaymentMethodCreateSchema = depositMethodBaseSchema.refine(
  (value) => value.maxUsdCents > value.minUsdCents,
  { message: 'Maximum must be greater than the minimum.', path: ['maxUsdCents'] }
);

export const depositPaymentMethodUpdateSchema = depositMethodBaseSchema.partial().refine(
  (value) =>
    value.minUsdCents === undefined ||
    value.maxUsdCents === undefined ||
    value.maxUsdCents > value.minUsdCents,
  { message: 'Maximum must be greater than the minimum.', path: ['maxUsdCents'] }
);

export type DepositPaymentMethodCreateValues = z.infer<
  typeof depositPaymentMethodCreateSchema
>;
export type DepositPaymentMethodUpdateValues = z.infer<
  typeof depositPaymentMethodUpdateSchema
>;

export const depositSettingsSchema = z.object({
  rateUsdtUsd: z
    .number({ message: 'Enter a valid rate.' })
    .positive('Rate must be greater than zero.')
    .max(1000),
  quoteDurationSeconds: z
    .number({ message: 'Enter a quote duration.' })
    .int()
    .min(60, 'Quote duration must be at least 1 minute.')
    .max(86400, 'Quote duration cannot exceed 24 hours.'),
  liveRateMaxStalenessSeconds: z
    .number({ message: 'Enter a staleness limit.' })
    .int()
    .min(60, 'Staleness must be at least 1 minute.')
    .max(86400, 'Staleness cannot exceed 24 hours.'),
});

export type DepositSettingsValues = z.infer<typeof depositSettingsSchema>;

export const supportTicketUpdateSchema = z
  .object({
    status: z
      .enum([
        'open',
        'in_progress',
        'awaiting_buyer',
        'waiting_for_support',
        'resolved',
        'closed',
      ])
      .optional(),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  })
  .refine((val) => val.status !== undefined || val.priority !== undefined, {
    message: 'Specify at least a status or priority update.',
  });

export type SupportTicketUpdateValues = z.infer<typeof supportTicketUpdateSchema>;

export const couponStatusUpdateSchema = z.object({
  status: z.enum(['active', 'scheduled', 'expired', 'disabled']),
});

export type CouponStatusUpdateValues = z.infer<typeof couponStatusUpdateSchema>;

export const announcementUpdateSchema = z.object({
  isPublished: z.boolean(),
});

export type AnnouncementUpdateValues = z.infer<typeof announcementUpdateSchema>;


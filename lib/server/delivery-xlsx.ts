import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
export interface DeliveryCredentialPayload {
  username: string;
  password: string;
  email: string | null;
  emailPassword: string | null;
  twoFactorSecret: string | null;
  recoveryInfo: string | null;
}

export interface DeliveryCredentialRow {
  productTitle: string;
  allocationKind: 'initial' | 'replacement';
  credentials: DeliveryCredentialPayload;
}

export interface BuildDeliveryWorkbookInput {
  orderId: string;
  orderReference: string;
  deliveryVersion: number;
  buyerEmail: string;
  deliveredAtIso: string;
  rows: DeliveryCredentialRow[];
}

export interface BuiltDeliveryFile {
  storagePath: string;
  fileName: string;
  buffer: Buffer;
  sizeBytes: number;
  sha256Checksum: string;
}

/**
 * Deterministic private Supabase Storage path & filename for an order delivery version.
 * Enables crash-safe upsert retries with zero duplicate Storage objects.
 */
export function buildDeterministicDeliveryPath(
  orderId: string,
  orderReference: string,
  deliveryVersion: number
): { storagePath: string; fileName: string } {
  const safeRef = orderReference.replace(/[^A-Za-z0-9_-]/g, '');
  const version = Math.max(1, Math.floor(deliveryVersion));
  return {
    storagePath: `orders/${orderId}/v${version}-delivery.xlsx`,
    fileName: `${safeRef || orderId}-v${version}-delivery.xlsx`,
  };
}

/**
 * Neutralizes spreadsheet formula injection (leading =, +, -, @, tab, CR)
 * while keeping values readable as literal text cells.
 */
function safeSpreadsheetText(value: string | null | undefined): string {
  if (!value) return '';
  const trimmed = value.toString();
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

/**
 * Builds an in-memory per-order .xlsx workbook using exceljs.
 */
export async function buildOrderDeliveryWorkbook(
  input: BuildDeliveryWorkbookInput
): Promise<BuiltDeliveryFile> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Social Vault Fulfillment';
  workbook.created = new Date(input.deliveredAtIso);

  const summary = workbook.addWorksheet('Order Summary');
  summary.columns = [
    { header: 'Field', key: 'field', width: 24 },
    { header: 'Value', key: 'value', width: 48 },
  ];
  summary.addRows([
    { field: 'Order Reference', value: input.orderReference },
    { field: 'Order ID', value: input.orderId },
    { field: 'Delivery Version', value: `v${input.deliveryVersion}` },
    { field: 'Buyer Account', value: input.buyerEmail },
    { field: 'Delivered At (UTC)', value: input.deliveredAtIso },
    { field: 'Credential Units', value: String(input.rows.length) },
  ]);
  summary.getRow(1).font = { bold: true };

  const creds = workbook.addWorksheet('Delivered Credentials');
  creds.columns = [
    { header: '#', key: 'idx', width: 6 },
    { header: 'Product', key: 'product', width: 32 },
    { header: 'Allocation', key: 'kind', width: 14 },
    { header: 'UID / Username', key: 'username', width: 26 },
    { header: 'Password', key: 'password', width: 24 },
    { header: 'Email', key: 'email', width: 28 },
    { header: 'Email Password', key: 'emailPassword', width: 24 },
    { header: '2FA Secret', key: 'twoFactor', width: 26 },
    { header: 'Recovery Info', key: 'recovery', width: 34 },
  ];
  creds.getRow(1).font = { bold: true };

  input.rows.forEach((row, index) => {
    creds.addRow({
      idx: index + 1,
      product: safeSpreadsheetText(row.productTitle),
      kind: row.allocationKind,
      username: safeSpreadsheetText(row.credentials.username),
      password: safeSpreadsheetText(row.credentials.password),
      email: safeSpreadsheetText(row.credentials.email),
      emailPassword: safeSpreadsheetText(row.credentials.emailPassword),
      twoFactor: safeSpreadsheetText(row.credentials.twoFactorSecret),
      recovery: safeSpreadsheetText(row.credentials.recoveryInfo),
    });
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const sha256Checksum = crypto.createHash('sha256').update(buffer).digest('hex');
  const { storagePath, fileName } = buildDeterministicDeliveryPath(
    input.orderId,
    input.orderReference,
    input.deliveryVersion
  );

  return {
    storagePath,
    fileName,
    buffer,
    sizeBytes: buffer.length,
    sha256Checksum,
  };
}

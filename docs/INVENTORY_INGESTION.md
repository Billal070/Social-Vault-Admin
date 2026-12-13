# Delivery Type Inventory Ingestion

A **Delivery Type is configuration only**. It does not create inventory rows by itself. Inventory must be imported through the existing Google Sheets synchronization pipeline into `vault_items`.

## Pipeline

```
Google Inventory tab (spreadsheet + numeric gid)
  → inventory_sync_sources (source or Delivery Type target)
  → inventory_sync_runs (audit of each import)
  → vault_items (one row per source record; FIFO sequence)
  → order_item_allocations (FIFO allocator at checkout)
  → fulfillment (per-platform XLSX + tracking writeback)
  → private_delivery_files → Buyer signed-URL download
```

## Rules

- Delivery Type inventory is stored once per Delivery Type and shared by every product using it.
- The same source record can be imported only once per Delivery Type (`idx_vault_items_delivery_type_record_unique`).
- Allocation still uses the FIFO allocator in `checkout_create_order`; no second allocator exists.
- Google Sheets never changes Admin product stock. Stock is deducted only by checkout.
- Wallet debit and stock deduction stay parent-order only.

## Registering an ingestion source (Owner action)

**Admin UI:** Delivery Types → **Inventory** on the type row → enter the column headers → **Connect ingestion** → **Run sync**. The row shows `Ingestion: N available · idle` when connected. Use **Pause/Resume** to stop imports without deleting vault rows.

The same operation is available through the Owner-only Admin API:

`POST /api/admin/google-sheets/sources`

```json
{
  "label": "ID + BM inventory",
  "deliveryTypeId": "<delivery type uuid>",
  "sourceRecordIdCol": "record_id",
  "usernameCol": "username",
  "passwordCol": "password",
  "statusCol": "status",
  "orderIdCol": "order_id",
  "buyerIdCol": "buyer_id",
  "emailCol": "",
  "emailPasswordCol": "",
  "twoFactorSecretCol": "",
  "recoveryInfoCol": "",
  "isEnabled": true
}
```

- Spreadsheet ID and tab are taken from the Delivery Type's stored `source_spreadsheet_id` + `source_sheet_gid`; the tab title is resolved live from the GID.
- The service account must be able to read the Inventory spreadsheet.
- `sourceRecordIdCol` must be a stable, unique per-row identifier. It is also the column used for delivery tracking, so never rename or reuse it.

Trigger an import with:

`POST /api/admin/google-sheets/sync` `{ "syncSourceId": "<uuid>" }`

The same endpoint's `GET` returns every sync source and its status.

## Stable source identity

- Rows are never identified by spreadsheet row number.
- Tracking matches the configured record-ID column only. If that column is missing or a value is duplicated, the writeback fails safely and retries instead of updating a guessed row.
- Row reordering is therefore safe; credentials are never used as identity.

## Owner verification checklist

1. Delivery Types page shows `Ingestion: N available · idle` for the type.
2. `inventory_sync_runs` has a completed import row.
3. Vault counts increase only for that Delivery Type.
4. Product stock is unchanged by the import.
5. After a real order, tracking columns appear once and the delivered row is highlighted.

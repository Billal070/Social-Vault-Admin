# Account Types and Google Sheets Delivery

## Model

- Google Sheets is the **only** account inventory.
- One spreadsheet can hold many account tabs. Each tab is identified by its numeric **GID** (`sheetId`).
- An **Account Type** (stored in `delivery_types`) maps one source tab GID to an explicit platform: `facebook`, `instagram`, `twitter` or `gmail`.
- A Product chooses its Account Type explicitly. Platform is never inferred from the product name, category or slug.
- `WhatsApp Page BM` is configured as `facebook`.
- There is **no Buyer Template spreadsheet** and no template GID/column mapping requirement.
- Account rows are **not** imported into Supabase. No `inventory_sync_sources` or `inventory_sync_runs` are used by the active delivery flow.

## Owner workflow

### Add a new Account Type
1. Create the tab in the Inventory spreadsheet. Row 1 must be the header row.
2. Open **Catalog & Inventory → Account Types → New Account Type**.
3. Enter the Account Type **Name**.
4. Choose the **Platform**.
5. Paste the Inventory **Spreadsheet ID**, click **Refresh tabs**, and pick the tab under **Detected tab** (the GID fills in).
6. Leave **Enabled** on and click **Create Account Type**.
7. Assign it to Products under **Products → Create/Edit → Automated Delivery → Account Type**.

Renaming a tab is safe: routing uses the GID. Deleting and recreating it gives a new GID and requires remapping.

### Delete an Account Type
Deletion is only allowed when no product, order item, delivery file, reservation or legacy sync source references it. Otherwise the Admin offers deactivation instead.

## Delivery flow (automatic FIFO)

On a paid, claimed fulfillment job:

1. Resolve each purchased Product's Account Type (snapshotted on `order_items.delivery_type_id` at checkout).
2. Read the configured spreadsheet tab by numeric GID (tab title resolved live).
3. Treat blank `DELIVERY STATUS` as available; skip `PROCESSING` and `DELIVERED`.
4. Take the first available rows from the top (FIFO) for the purchased quantity.
5. Insert durable reservation rows containing only the row fingerprint, order/child/type IDs and status. The unique active-reservation index decides concurrent claims; a lost race moves to the next row.
6. Write `PROCESSING`, the child reference and the Buyer email to the source row.
7. Build a raw XLSX: the source headers in their original order plus exactly the reserved account rows, with the four tracking columns excluded.
8. Upload to the private `private-deliveries` bucket and record `private_delivery_files` metadata.
9. Write `DELIVERED` and the delivery timestamp, then recolor rows.
10. Mark the reservation delivered and the platform child order delivered; finalize the parent only when every child is delivered.

If fewer rows are available than purchased, nothing partial is delivered: the order stays pending and the job retries.

## Tracking columns

Appended at the rightmost end, detected first and never duplicated:

```
DELIVERY STATUS | ORDER ID | BUYER EMAIL | DELIVERED AT
```

- Blank = available
- `PROCESSING` = reserved for a delivery in progress
- `DELIVERED` = successfully delivered

Do not add a fifth system-managed ID column. Row identity is a deterministic SHA-256 fingerprint of the account cells (tracking columns excluded), so sorting or inserting rows is safe. Editing account data changes the fingerprint and fails safely for Owner review instead of updating a guessed row.

Highlighting: delivered rows are light green; the latest durably delivered FIFO row per tab is dark green.

## Manual product stock

Product stock is Owner-managed and independent of sheet row counts. Checkout eligibility and stock deduction use Admin product stock only. The sheet count affects fulfillment timing, never checkout or stock.

## Automatic fulfillment

After checkout commits, the Buyer server calls the Admin fast path
(`POST /api/internal/fulfill-order`) with an HMAC signature. The Admin claims the
order's durable outbox job and runs the FIFO delivery. If dispatch fails, the
paid order is untouched and the job stays pending.

A scheduled sweep (`GET /api/internal/fulfillment-sweep`, Vercel Cron with
`CRON_SECRET`, or an HMAC-signed POST) is the safety net. The Owner's
**Run Fulfillment Sweep** button remains a manual diagnostic.

Required server environment:

- Buyer deployment: `ADMIN_APP_URL`, `INTERNAL_FULFILLMENT_SECRET`
- Admin deployment: `INTERNAL_FULFILLMENT_SECRET`, `CRON_SECRET`
- Never expose these with a `NEXT_PUBLIC_` prefix.

## Buyer delivery refresh

The Buyer delivery cards poll every 15 seconds only while a platform is
Pending/Processing, and stop once everything is Delivered or Failed. Delivered
platforms stay downloadable even when another platform is still pending.

## Legacy data

`vault_items`, `inventory_sync_sources` and related tables are preserved read-only for historical records. They are no longer part of the active delivery path. Do not drop them without a separate approved migration.

# Adding a New Delivery Type (Source Tab + Buyer Template Tab)

This guide uses the actual Admin UI labels in **Catalog & Inventory → Delivery Types**.

Routing always uses the numeric Google Sheets **GID** (`sheetId`). Tab names are display labels only. Renaming a tab is safe; deleting and recreating a tab gives it a new GID and requires remapping.

---

## 0. Spreadsheet sharing (required)

The Google Service Account used by the Admin deployment
(`GOOGLE_SERVICE_ACCOUNT_EMAIL`) must be able to see both spreadsheets:

- Inventory spreadsheet: **Editor** (delivery tracking writes the four tracking columns and row colors).
- Buyer Template spreadsheet: **Viewer** (the template is exported, never modified).

If either is missing, **Refresh tabs** reports a Google metadata error and delivery/tracking stay pending instead of writing anything.

## 1. Prepare the Inventory (Source) tab

In the Inventory spreadsheet:

1. Create a new tab (for example `USA 50+ Friend`).
2. Put the column headers in **row 1**.
3. Include a stable record-ID column (for example `record_id`) that is unique per account row.
4. Include the account columns you want to deliver (username, password, email, 2FA, recovery, etc.).
5. Leave the four tracking columns out. The system appends them automatically at the rightmost end when delivery tracking runs:
   `DELIVERY STATUS`, `ORDER ID`, `BUYER EMAIL`, `DELIVERED AT`.
6. Note the tab's GID (the Admin UI shows it after **Refresh tabs**).

## 2. Prepare the Buyer Template tab

In the Buyer Template spreadsheet:

1. Create a matching tab (for example `USA 50+ Friend`).
2. Keep the Buyer design: fonts, widths, borders, merged cells, frozen rows.
3. Column headers live in **row 3**.
4. Column A is the serial-number column.
5. Account data is written starting at **row 4**.
6. Do not add tracking columns to the Buyer template.

## 3. Create the Delivery Type

1. Open **Delivery Types** and click **New Delivery Type**.
2. **Label**: a short internal name, e.g. `USA 50+ Friend`.
3. **Platform**: choose `facebook`, `instagram`, `twitter`, or `gmail`.
   - Platform is explicit. It is never inferred from the product name.
   - `WhatsApp Page BM` must be configured as `facebook`.
4. **Inventory Source Tab**:
   - Paste the Inventory **Spreadsheet ID**.
   - Click **Refresh tabs**.
   - Pick the tab under **Detected tab**. The **Tab GID** and **Tab Title** fill in.
   - If the tab was renamed, the message “GID … matched … Renaming a tab does not break this mapping” confirms the mapping is still valid.
5. **Buyer Template Tab**:
   - Paste the Template **Spreadsheet ID**.
   - Click **Refresh tabs** and pick the matching template tab.
   - Source and Template must be different tabs.
6. **Column Mapping** (optional):
   - Click **Add row**.
   - Left field: the Buyer template header (row 3).
   - Right field: the Inventory source header (row 1).
   - Repeat for each delivered column.
   - Remove a row with the trash button.
7. **Enabled**: leave on for a usable type.
8. Click **Create Delivery Type**.

If you see “Another Delivery Type already uses that source or template tab GID”, the tab is already mapped to a different Delivery Type. One tab can belong to only one Delivery Type.

## 4. Attach it to a Product

1. Open **Products → New Product** or **Edit**.
2. In the **Automated Delivery** section:
   - Turn the switch on.
   - Choose the Delivery Type.
   - Confirm the displayed **Platform**, **Source tab** and **Template tab**.
3. Save the product.

A Delivery Type can be shared by many products. Deactivating a type prevents new enabled product delivery configs from using it.

## 5. Verify dynamically (safe test with temporary tabs)

I cannot create tabs in the production spreadsheets from here, so this live check must be done by the Owner:

1. Duplicate an existing Inventory tab into a temporary tab named `TEMP-AUDIT-SOURCE`.
2. Duplicate the matching Buyer Template tab into `TEMP-AUDIT-TEMPLATE`.
3. Create a Delivery Type labelled `TEMP AUDIT`, pick both temporary tabs, set platform `facebook`, save.
4. Rename `TEMP-AUDIT-SOURCE` to `TEMP-AUDIT-SOURCE-RENAMED`.
5. Open the Delivery Type editor, click **Refresh tabs**, and confirm the GID still matches the renamed tab (green “Renaming a tab does not break this mapping”).
6. Assign the type to a draft product and confirm it appears in the Product selector.
7. Deactivate the type and confirm it shows `Disabled`.
8. Delete the temporary Delivery Type rows/tabs when finished (the Admin UI has no delete button; deactivate it and remove the temporary tabs in Google Sheets).

> Production tabs were not created, renamed or modified during this implementation.

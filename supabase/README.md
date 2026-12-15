# Social Vault — Supabase Backend & Operations Runbook

This directory contains the complete, sequential PostgreSQL schema, Row Level Security (RLS), Storage RLS, and hardened `SECURITY DEFINER` RPC migrations shared by **Social Vault Admin** and the **Social Vault Buyer Website**.

Always run these migrations in your **Development** Supabase project first, validate all security checks, and take a manual backup/PITR checkpoint before applying them to **Production**.

---

## 1. Execution Order (Supabase SQL Editor)

Copy and execute each file sequentially in the Supabase Dashboard **SQL Editor**:

1. `001_extensions_and_enums.sql` — Enables `pgcrypto`, declares all domain enums, and creates `touch_updated_at()` and `prevent_mutation()`.
2. `002_profiles_wallets_and_settings.sql` — Creates `profiles` (enforcing single Owner via partial unique index + privilege escalation trigger), USD `wallets`, `auth.users` signup trigger, and `platform_settings`.
3. `003_catalog_and_internal_configs.sql` — Creates extensible `categories`, `products`, `inventory_sync_sources`, `inventory_sync_runs`, and isolated `product_internal_configs`.
4. `004_credential_vault_and_private_files.sql` — Creates `vault_items` (with stable `source_record_id` + FIFO index), `vault_item_secrets` (AES-256-GCM ciphertext), and the private `private-deliveries` Storage bucket.
5. `005_orders_allocations_outbox_and_ledger.sql` — Creates `orders` (`UNIQUE (id, user_id)`), `order_items`, row-locked 1:1 `order_item_allocations`, `private_delivery_files` (composite FK to `orders(id, user_id)`), durable `fulfillment_jobs` outbox, `internal_request_nonces`, `crypto_deposit_requests` (normalized `(network, tx_hash)` unique index across all statuses), immutable `wallet_transactions`, `disputes`, `support_tickets`, `coupons`, `announcements`, and immutable `audit_logs`.
6. `006_rls_policies_storage_rls_and_safe_reads.sql` — Enables RLS across every table, enforces **zero** client policies on `vault_item_secrets`, `fulfillment_jobs`, and `internal_request_nonces`, adds Storage RLS on `storage.objects`, and exposes safe public stock/storefront read RPCs.
7. `007_atomic_checkout_outbox_and_admin_rpcs.sql` — Installs atomic `checkout_create_order()`, crypto deposit review RPCs, dispute replacement/refund RPCs, post-HMAC `consume_internal_request_nonce()`, lease-based outbox claiming/finalization RPCs, and Owner dashboard metrics.
8. `008_explicit_table_grants.sql` — Explicit least-privilege table and sequence grants for `service_role`, plus the minimal `authenticated` read needed by the Admin middleware.
9. `009_market_rates.sql` — Owner-controlled USDT/USD market rate, safe effective-rate RPC, and immutable deposit rate snapshots.
10. `013_rate_refresh_hmac.sql` — HMAC-signed `pg_cron` → `pg_net` rate-refresh plumbing and replay protection. Requires `pg_cron` and `pg_net`.
11. `014_buyer_privileges_and_grant_hardening.sql` — Removes unused `PUBLIC`/`anon`/`authenticated` table privileges and grants only the minimum Buyer permissions required by existing RLS policies.

Versions `010`–`012` are reserved for pending storefront, crypto-channel, and Buyer safe-read work. Do not renumber existing files.

> Migration history note: the Production project was originally provisioned manually. Its `supabase_migrations.schema_migrations` history was reconciled against the verified schema; never run `supabase db push` without comparing history first.

> **Deposit system (054):** `054_deposit_quotes_fees_and_binance_pay.sql` is additive. It adds Binance Pay, fees, processing times, deposit rate/quote settings, `deposit_quotes`, and the Buyer RPCs `get_public_deposit_config`, `create_deposit_quote`, `submit_deposit_payment`. Apply it before deploying the matching Admin/Buyer release: it revokes direct Buyer `INSERT` on `crypto_deposit_requests`, so older Buyer builds can no longer submit deposits once it runs. The Owner approval/wallet-crediting RPCs are unchanged.

> **Coin rates (055/056):** `055_deposit_min_cents_and_coin_rates.sql` adds the cents-based minimum (`platform_settings.min_crypto_deposit_usd_cents`), per-method manual/live rates with Binance pairs, live-rate staleness, and the service-role `record_coin_live_rate` RPC. `056_fix_deposit_coin_amount_units.sql` corrects the coin amount conversion (cents → dollars → coin). The existing 5-minute `refresh-market-rate` Edge Function also refreshes live coin rates.

---

## 2. Controlled Single-Owner Bootstrap

1. In Supabase Dashboard → **Authentication → Users**, click **Add user → Create new user** with your Owner email and strong password (disable public sign-ups on the Admin domain; buyers sign up only on the Buyer Website).
2. Copy the new user's UUID and run the following one-time promotion query in the SQL Editor:

```sql
UPDATE public.profiles
SET role = 'owner', display_name = 'Social Vault Owner'
WHERE id = '<YOUR_OWNER_USER_UUID>';
```

3. Set `OWNER_USER_ID="<YOUR_OWNER_USER_UUID>"` in your Admin Panel Vercel environment variables (separate values for Development and Production).

---

## 3. Encryption Key Backup, Recovery & Zero-Downtime Rotation

### Generating Keys
Generate distinct 32-byte base64 keys for Development and Production (never reuse keys across environments):

```bash
openssl rand -base64 32   # VAULT_ENCRYPTION_KEY_V1
openssl rand -base64 32   # VAULT_FINGERPRINT_KEY
openssl rand -hex 32      # INTERNAL_FULFILLMENT_SECRET
```

### Backup & Recovery
- Store active keys strictly in **Admin Panel Vercel Server Environment Variables** (never in the Buyer Website, never prefixed with `NEXT_PUBLIC_`, never committed to Git).
- Store an offline encrypted backup of each environment's `VAULT_ENCRYPTION_KEY_V1` (and any rotated versions) in a hardware-backed password manager/vault.
- To recover an environment, restore the exact `VAULT_ENCRYPTION_KEY_V*` values into Vercel and redeploy.

### Zero-Downtime Key Rotation (`V1 -> V2`)
1. Generate a new 32-byte base64 key and add it to Vercel as `VAULT_ENCRYPTION_KEY_V2` while keeping `VAULT_ENCRYPTION_KEY_V1` active.
2. Update `VAULT_ACTIVE_KEY_VERSION="2"` and redeploy. New imports immediately encrypt with V2 while existing V1 records remain readable.
3. In **Admin Panel → Credential Vault**, trigger **Rotate Encryption Keys** (`POST /api/admin/vault/rotate-keys`) until `remainingOldVersionCount === 0`.
4. Once zero rows reference `key_version = 1`, remove `VAULT_ENCRYPTION_KEY_V1` from active runtime env vars (retain the offline encrypted backup for historical database snapshots).

---

## 4. Fulfillment Architecture (Vercel Hobby Compatible)

Vercel Cron is intentionally **not** used in this architecture:
- Paid orders immediately trigger fulfillment via the timestamped HMAC fast-path (`POST /api/internal/fulfill-order`).
- Every paid order and approved replacement dispute persists a durable row in `public.fulfillment_jobs` with lease expiration, retry backoff, and idempotent finalization.
- The Owner can click **Run Fulfillment Sweep** on the **Orders** page (`POST /api/admin/orders`) at any time for bounded manual outbox recovery on Vercel Hobby/Free.
- The lease-based `claim_fulfillment_jobs()` RPC and `runBoundedFulfillmentSweep()` helper remain directly compatible with a future dedicated background worker (e.g., Railway) without schema changes.

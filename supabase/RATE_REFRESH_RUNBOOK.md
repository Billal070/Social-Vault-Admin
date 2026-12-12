# Rate Refresh Runbook (HMAC, pg_cron → pg_net → Edge Function)

Status: implemented in the repository. Production enablement is an Owner-approved
operational step; this document contains no secret values.

## Components

| Component | Location |
|---|---|
| `market_rates` + effective-rate RPC + deposit snapshots | `supabase/migrations/009_market_rates.sql` |
| HMAC signer, nonce store, verifier RPCs | `supabase/migrations/013_rate_refresh_hmac.sql` |
| Edge Function | `supabase/functions/refresh-market-rate/` |
| Function config (`verify_jwt = false`) | `supabase/config.toml` |

## Authentication model

- `pg_cron` calls `private.enqueue_rate_refresh()` as `postgres`.
- The signer reads the HMAC config from Vault and sends only:
  - `x-timestamp`
  - `x-nonce`
  - `x-signature`
  - `Content-Type`
  - body `{}`
- The HMAC secret and `service_role` key are never placed in `pg_net` headers.
- The Edge Function runs with `verify_jwt = false` because `pg_net` sends no JWT.
- The handler verifies the HMAC before any privileged operation and consumes the nonce atomically before writing `market_rates`.

Canonical message: `timestamp + "." + nonce + "." + rawBody`.

## Vault secrets (Owner creates; never commit values)

| Name | Content |
|---|---|
| `social_vault_project_url` | `https://<project-ref>.supabase.co` |
| `rate_refresh_hmac` | `{"active":"v1","keys":{"v1":"<32-byte-random-base64>"}}` |

Create them in the Supabase Dashboard (Project Settings → Vault) or SQL Editor:

```sql
select vault.create_secret('https://<project-ref>.supabase.co', 'social_vault_project_url');
select vault.create_secret(
  '{"active":"v1","keys":{"v1":"<32-byte-random-base64>"}}',
  'rate_refresh_hmac'
);
```

Never paste real secret values into this repository, chat, logs, or migrations.

## Normal rotation

1. Generate a new 32-byte random value offline.
2. Add it as `v2` while keeping `v1`:
   `{"active":"v1","keys":{"v1":"...","v2":"..."}}`
3. Switch `active` to `v2`.
4. Wait at least 10 minutes (5-minute timestamp window + queue drain).
5. Remove `v1`.

Emergency rotation: replace the JSON with only the new key and set it active immediately.

## Scheduling (requires separate approval)

Enable the extensions (Owner-approved step):

```sql
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
create extension if not exists pg_net with schema extensions;
```

`pgcrypto` is installed in the `extensions` schema on Supabase, so the signer
schema-qualifies `extensions.hmac` and `extensions.gen_random_bytes`.

Do not run these until the Edge Function is deployed and one manual invocation passes.

```sql
select cron.schedule(
  'rate-refresh-every-5-minutes',
  '*/5 * * * *',
  $$select private.enqueue_rate_refresh();$$
);

select cron.schedule(
  'rate-refresh-nonce-cleanup',
  '*/15 * * * *',
  $$delete from private.rate_refresh_nonces where expires_at < now();$$
);
```

`pg_cron` and `pg_net` are available on the project but are not enabled. Enabling them requires explicit Owner approval.

## pg_net security note

Supabase owns the `net` schema objects as `supabase_admin`. Do not add `REVOKE`/`GRANT` statements for `net.*`: Supabase does not support changing those grants, and removing the `PUBLIC` grants breaks pg_net. The HMAC design limits what a queued request exposes to a signature, nonce, and timestamp.

## Read-only verification

Production (can run now):

```sql
select rolname, rolcanlogin, rolinherit, rolsuper, rolbypassrls
from pg_roles where rolname not like 'pg\_%' order by 1;

select r.rolname,
       has_schema_privilege(r.rolname,'vault','USAGE') as vault_usage,
       has_table_privilege(r.rolname,'vault.secrets','SELECT') as secrets_select,
       has_table_privilege(r.rolname,'vault.decrypted_secrets','SELECT') as decrypted_select
from pg_roles r where r.rolname not like 'pg\_%' order by 1;

select current_setting('pgrst.db_schemas', true) as exposed_schemas;
```

Staging only, after `pg_net` is enabled:

```sql
select usename from pg_stat_activity where backend_type like 'pg_net%';
select name, setting from pg_settings where name like 'pg_net%';

select id, method, url,
       (select array_agg(k) from jsonb_object_keys(headers) k) as header_names,
       octet_length(body) as body_bytes
from net.http_request_queue order by id;
```

Never select the `headers` values: they can contain credentials.

## Local tests

```bash
node --test supabase/functions/refresh-market-rate/verify.test.ts \
              supabase/functions/refresh-market-rate/binance.test.ts \
              supabase/functions/refresh-market-rate/handler.test.ts
```

These cover signature verification, rotation overlap, timestamp expiry, malformed inputs, replay rejection, rate parsing, and Binance failure handling. End-to-end database tests require a staging project with the migrations applied.

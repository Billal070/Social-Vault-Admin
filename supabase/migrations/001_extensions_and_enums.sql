-- ============================================================================
-- Migration 001: Extensions, Custom Enums, and Shared Trigger Functions
-- Social Vault — Shared Supabase PostgreSQL Schema (Admin + Buyer Website)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Identity & Access
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'user_role') THEN
    CREATE TYPE public.user_role AS ENUM ('buyer', 'owner');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'customer_standing') THEN
    CREATE TYPE public.customer_standing AS ENUM ('active', 'restricted', 'suspended');
  END IF;

  -- Catalog
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'product_status') THEN
    CREATE TYPE public.product_status AS ENUM ('active', 'draft', 'out_of_stock', 'archived');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'fulfillment_asset_mode') THEN
    CREATE TYPE public.fulfillment_asset_mode AS ENUM ('credential_vault', 'private_file', 'combined');
  END IF;

  -- Credential Vault & Two-Way Google Sheets Sync
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'vault_item_status') THEN
    CREATE TYPE public.vault_item_status AS ENUM ('available', 'reserved', 'delivered', 'quarantined');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'vault_source_type') THEN
    CREATE TYPE public.vault_source_type AS ENUM ('manual_batch', 'google_sheets');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'sheet_writeback_status') THEN
    CREATE TYPE public.sheet_writeback_status AS ENUM ('not_applicable', 'pending', 'synced', 'failed');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'sync_source_status') THEN
    CREATE TYPE public.sync_source_status AS ENUM ('unconfigured', 'idle', 'syncing', 'error');
  END IF;

  -- Orders, Allocations & Durable Outbox
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'order_fulfillment_status') THEN
    CREATE TYPE public.order_fulfillment_status AS ENUM (
      'pending_delivery',
      'delivered',
      'replaced',
      'refunded',
      'flagged'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'allocation_kind') THEN
    CREATE TYPE public.allocation_kind AS ENUM ('initial', 'replacement');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'fulfillment_job_type') THEN
    CREATE TYPE public.fulfillment_job_type AS ENUM (
      'initial_order',
      'dispute_replacement',
      'sheet_writeback_retry'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'fulfillment_job_status') THEN
    CREATE TYPE public.fulfillment_job_status AS ENUM (
      'pending',
      'processing',
      'completed',
      'failed'
    );
  END IF;

  -- Disputes
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'dispute_status') THEN
    CREATE TYPE public.dispute_status AS ENUM (
      'open',
      'under_review',
      'resolved_replaced',
      'resolved_refunded',
      'closed'
    );
  END IF;

  -- Crypto Deposits & USD Wallet Ledger
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'crypto_deposit_status') THEN
    CREATE TYPE public.crypto_deposit_status AS ENUM (
      'pending_review',
      'approved',
      'rejected',
      'flagged'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'wallet_transaction_type') THEN
    CREATE TYPE public.wallet_transaction_type AS ENUM (
      'crypto_deposit',
      'order_purchase',
      'dispute_refund',
      'owner_adjustment'
    );
  END IF;

  -- Support Tickets
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'ticket_status') THEN
    CREATE TYPE public.ticket_status AS ENUM ('open', 'awaiting_buyer', 'resolved');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'ticket_priority') THEN
    CREATE TYPE public.ticket_priority AS ENUM ('low', 'normal', 'high', 'urgent');
  END IF;

  -- Promotions & Announcements
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'coupon_discount_type') THEN
    CREATE TYPE public.coupon_discount_type AS ENUM ('percentage', 'fixed_usd');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'coupon_status') THEN
    CREATE TYPE public.coupon_status AS ENUM ('active', 'scheduled', 'expired', 'disabled');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'announcement_tone') THEN
    CREATE TYPE public.announcement_tone AS ENUM ('info', 'notice', 'maintenance');
  END IF;

  -- Audit & Security
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'audit_event_category') THEN
    CREATE TYPE public.audit_event_category AS ENUM (
      'auth',
      'vault_access',
      'crypto_finance',
      'orders',
      'catalog',
      'settings'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'audit_sensitivity') THEN
    CREATE TYPE public.audit_sensitivity AS ENUM ('standard', 'elevated', 'critical');
  END IF;
END
$$;

-- Shared updated_at maintenance trigger
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;

-- Shared immutability guard for append-only financial & audit tables
CREATE OR REPLACE FUNCTION public.prevent_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Table %.% is append-only and cannot be updated or deleted.', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

-- ============================================================================
-- Migration 001: Extensions, Custom Enums, and Shared Trigger Functions
-- Social Vault — Shared Supabase PostgreSQL Schema (Admin + Buyer Website)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Identity & Access
CREATE TYPE public.user_role AS ENUM ('buyer', 'owner');
CREATE TYPE public.customer_standing AS ENUM ('active', 'restricted', 'suspended');

-- Catalog
CREATE TYPE public.product_status AS ENUM ('active', 'draft', 'out_of_stock', 'archived');
CREATE TYPE public.fulfillment_asset_mode AS ENUM ('credential_vault', 'private_file', 'combined');

-- Credential Vault & Two-Way Google Sheets Sync
CREATE TYPE public.vault_item_status AS ENUM ('available', 'reserved', 'delivered', 'quarantined');
CREATE TYPE public.vault_source_type AS ENUM ('manual_batch', 'google_sheets');
CREATE TYPE public.sheet_writeback_status AS ENUM ('not_applicable', 'pending', 'synced', 'failed');
CREATE TYPE public.sync_source_status AS ENUM ('unconfigured', 'idle', 'syncing', 'error');

-- Orders, Allocations & Durable Outbox
CREATE TYPE public.order_fulfillment_status AS ENUM (
  'pending_delivery',
  'delivered',
  'replaced',
  'refunded',
  'flagged'
);
CREATE TYPE public.allocation_kind AS ENUM ('initial', 'replacement');
CREATE TYPE public.fulfillment_job_type AS ENUM (
  'initial_order',
  'dispute_replacement',
  'sheet_writeback_retry'
);
CREATE TYPE public.fulfillment_job_status AS ENUM (
  'pending',
  'processing',
  'completed',
  'failed'
);

-- Disputes
CREATE TYPE public.dispute_status AS ENUM (
  'open',
  'under_review',
  'resolved_replaced',
  'resolved_refunded',
  'closed'
);

-- Crypto Deposits & USD Wallet Ledger
CREATE TYPE public.crypto_deposit_status AS ENUM (
  'pending_review',
  'approved',
  'rejected',
  'flagged'
);
CREATE TYPE public.wallet_transaction_type AS ENUM (
  'crypto_deposit',
  'order_purchase',
  'dispute_refund',
  'owner_adjustment'
);

-- Support Tickets
CREATE TYPE public.ticket_status AS ENUM ('open', 'awaiting_buyer', 'resolved');
CREATE TYPE public.ticket_priority AS ENUM ('low', 'normal', 'high', 'urgent');

-- Promotions & Announcements
CREATE TYPE public.coupon_discount_type AS ENUM ('percentage', 'fixed_usd');
CREATE TYPE public.coupon_status AS ENUM ('active', 'scheduled', 'expired', 'disabled');
CREATE TYPE public.announcement_tone AS ENUM ('info', 'notice', 'maintenance');

-- Audit & Security
CREATE TYPE public.audit_event_category AS ENUM (
  'auth',
  'vault_access',
  'crypto_finance',
  'orders',
  'catalog',
  'settings'
);
CREATE TYPE public.audit_sensitivity AS ENUM ('standard', 'elevated', 'critical');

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

-- INET CARENDERIA: Staff registration and credential recovery foundation
-- Apply only after reviewing the target Neon database and taking a backup.
-- This migration adds authentication-only tables; it does not alter business records.
create extension if not exists pgcrypto;

create table if not exists staff_accounts (
  id uuid primary key default gen_random_uuid(),
  registered_name text not null,
  username_normalized text not null unique,
  active boolean not null default true,
  setup_status text not null default 'pending'
    check (setup_status in ('pending','active','reset_required','disabled')),
  password_hash text,
  pin_hash text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz,
  constraint staff_credentials_pair check (
    (setup_status = 'active' and password_hash is not null and pin_hash is not null)
    or (setup_status <> 'active')
  )
);

create table if not exists staff_setup_tokens (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references staff_accounts(id) on delete cascade,
  token_hash text not null unique,
  purpose text not null check (purpose in ('initial_setup','credential_reset')),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table if not exists staff_auth_sessions (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references staff_accounts(id) on delete cascade,
  token_hash text not null unique,
  stage text not null check (stage in ('pin_pending','authenticated')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists staff_security_events (
  id bigint generated always as identity primary key,
  staff_id uuid references staff_accounts(id) on delete set null,
  actor_admin_id uuid,
  event_type text not null,
  event_detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_staff_setup_tokens_staff on staff_setup_tokens(staff_id, purpose, expires_at desc);
create index if not exists idx_staff_auth_sessions_staff on staff_auth_sessions(staff_id, stage, expires_at desc);
create index if not exists idx_staff_security_events_staff on staff_security_events(staff_id, created_at desc);

-- Deliberately no password or PIN plaintext columns.
-- Do not grant browser/public roles direct write access to these tables.
-- Route all operations through a trusted server with Admin authorization.

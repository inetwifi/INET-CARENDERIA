-- INET CARENDERIA: isolated Owner PIN recovery artifacts.
-- Additive security-only migration; no business tables or business records are changed.
begin;
create table if not exists public.admin_pin_recovery_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  otp_digest text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  revoked_at timestamptz,
  constraint admin_pin_recovery_user_otp_unique unique(user_id, otp_digest)
);
create index if not exists admin_pin_recovery_user_expiry_idx
  on public.admin_pin_recovery_tokens(user_id, expires_at desc);
commit;

-- INET CARENDERIA: Owner/Admin PIN gate (additive; test branch only).
-- Does not modify or delete business records.
begin;
create table if not exists public.admin_pin_credentials (
  user_id uuid primary key references public.app_users(id) on delete cascade,
  pin_hash text not null,
  enrolled_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz
);
create table if not exists public.admin_pin_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);
create table if not exists public.admin_pin_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz
);
create index if not exists admin_pin_challenges_user_expiry_idx
  on public.admin_pin_challenges(user_id, expires_at desc);
create index if not exists admin_pin_sessions_user_expiry_idx
  on public.admin_pin_sessions(user_id, expires_at desc);
create table if not exists public.admin_pin_security_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  event_type text not null check (event_type in ('pin_enrolled','pin_challenge_started','pin_failed','pin_verified','pin_lockout','pin_session_revoked','pin_reset')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
commit;

-- First-run Owner bootstrap and login/PIN setup. Additive only; no business rows are changed.
begin;
alter table app_users add column if not exists username text;
alter table app_users add column if not exists password_hash text;
alter table app_users add column if not exists pin_hash text;
alter table app_users add column if not exists must_change_credentials boolean not null default false;
alter table app_users add column if not exists must_set_pin boolean not null default false;
alter table app_users add column if not exists failed_login_attempts integer not null default 0;
alter table app_users add column if not exists locked_until timestamptz;
alter table app_users add column if not exists last_login_at timestamptz;
alter table app_users drop constraint if exists app_users_role_check;
alter table app_users add constraint app_users_role_check check (role in ('owner','admin','staff'));
create unique index if not exists app_users_username_lower_uq on app_users (lower(username)) where username is not null;
create table if not exists auth_sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references app_users(id) on delete cascade, token_hash text not null unique, stage text not null check (stage in ('credentials_pending','pin_setup_pending','pin_pending','authenticated')), expires_at timestamptz not null, created_at timestamptz not null default now(), last_seen_at timestamptz not null default now());
create index if not exists auth_sessions_user_expiry on auth_sessions(user_id, expires_at);
create table if not exists security_audit_logs (id bigint generated always as identity primary key, user_id uuid references app_users(id), event text not null, details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now());
commit;

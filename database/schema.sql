-- INET CARENDERIA shared database foundation
-- Non-destructive, idempotent starter schema. Apply to the inetwifi Neon project.
create extension if not exists pgcrypto;

create table if not exists app_users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  display_name text not null,
  role text not null check (role in ('owner','admin','staff')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  parent_id uuid references categories(id),
  kind text not null check (kind in ('inventory','menu')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (name, kind, parent_id)
);

create table if not exists inventory_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category_id uuid references categories(id),
  subcategory_id uuid references categories(id),
  photo_url text,
  quantity numeric(14,3),
  unit text,
  cost_price numeric(14,2),
  low_stock_threshold numeric(14,3),
  supplier text,
  created_by uuid references app_users(id),
  updated_by uuid references app_users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists stock_requests (
  id uuid primary key default gen_random_uuid(),
  request_no bigint generated always as identity unique,
  staff_id uuid not null references app_users(id),
  status text not null default 'pending' check (status in ('pending','approved','rejected','received')),
  notes text,
  reviewed_by uuid references app_users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists stock_request_items (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references stock_requests(id) on delete cascade,
  inventory_item_id uuid references inventory_items(id),
  item_name_snapshot text not null,
  quantity numeric(14,3) not null check (quantity > 0),
  unit text not null
);

create table if not exists menu_items (
  id uuid primary key default gen_random_uuid(),
  owner_staff_id uuid not null references app_users(id),
  name text not null,
  category_id uuid references categories(id),
  photo_url text,
  description text,
  selling_price numeric(14,2) not null check (selling_price >= 0),
  available boolean not null default true,
  created_by uuid not null references app_users(id),
  updated_by uuid references app_users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists sales (
  id uuid primary key default gen_random_uuid(),
  transaction_no text not null unique,
  cashier_id uuid not null references app_users(id),
  status text not null default 'confirmed' check (status in ('confirmed','voided')),
  total numeric(14,2) not null check (total >= 0),
  cash_received numeric(14,2) not null check (cash_received >= total),
  change_due numeric(14,2) not null check (change_due = cash_received - total),
  created_at timestamptz not null default now(),
  voided_by uuid references app_users(id),
  void_reason text,
  voided_at timestamptz
);

create table if not exists sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales(id),
  menu_item_id uuid references menu_items(id),
  item_name_snapshot text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  line_total numeric(14,2) not null check (line_total = quantity * unit_price)
);

create table if not exists duty_shifts (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references app_users(id),
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  clock_in timestamptz,
  clock_out timestamptz,
  created_by uuid references app_users(id),
  created_at timestamptz not null default now()
);

create table if not exists activity_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references app_users(id),
  action text not null,
  entity_type text not null,
  entity_id text,
  before_data jsonb,
  after_data jsonb,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists idx_inventory_category on inventory_items(category_id);
create index if not exists idx_stock_requests_staff_status on stock_requests(staff_id,status);
create index if not exists idx_menu_owner on menu_items(owner_staff_id,available);
create index if not exists idx_sales_cashier_date on sales(cashier_id,created_at desc);
create index if not exists idx_activity_entity_date on activity_logs(entity_type,entity_id,created_at desc);

-- Security note:
-- Do not connect a browser directly with a privileged Neon connection string.
-- Before production, put all reads/writes behind an authenticated server/API,
-- enforce admin/staff authorization there, and add RLS policies tied to verified
-- identity claims. Confirmed sales must be written in a single server transaction.

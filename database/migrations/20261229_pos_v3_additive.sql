-- INET CARENDERIA POS V3 additive schema.
-- TEST/DEVELOPMENT ONLY: review and apply to a disposable Neon branch first.
-- Never run against production until backup + restore verification is complete.
begin;

-- Staff accounts are separate from Owner/Admin identity; POS and stock requests preserve Staff attribution.
alter table public.stock_requests alter column staff_id drop not null;
alter table public.stock_requests add column if not exists staff_account_id uuid references public.staff_accounts(id);
alter table public.stock_requests add column if not exists client_request_id text;
create unique index if not exists stock_requests_staff_client_request_uq
  on public.stock_requests(staff_account_id,client_request_id)
  where staff_account_id is not null and client_request_id is not null;
-- Production has the request_no sequence but no column default; Staff inserts omit request_no.
create sequence if not exists public.stock_requests_request_no_seq;
do $request_no_default$
begin
  -- The clean baseline uses IDENTITY; production uses a plain bigint + existing sequence.
  -- Only install a DEFAULT when the column is not already an identity column.
  if not exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='stock_requests'
      and column_name='request_no' and is_identity='YES'
  ) then
    alter table public.stock_requests alter column request_no
      set default nextval('public.stock_requests_request_no_seq'::regclass);
    alter sequence public.stock_requests_request_no_seq
      owned by public.stock_requests.request_no;
  end if;
end $request_no_default$;
select setval(
  'public.stock_requests_request_no_seq'::regclass,
  coalesce((select max(request_no) from public.stock_requests), 1),
  exists(select 1 from public.stock_requests)
);
alter table public.sales alter column cashier_id drop not null;
alter table public.sales add column if not exists cashier_staff_id uuid references public.staff_accounts(id);
alter table public.sales add column if not exists idempotency_key text;
create unique index if not exists sales_idempotency_key_uq on public.sales(idempotency_key) where idempotency_key is not null;

-- Constraint creation is guarded so a reviewed migration can be safely retried.
do $posv3$
begin
  if not exists (select 1 from pg_constraint where conname='stock_request_staff_exactly_one' and conrelid='public.stock_requests'::regclass) then
    alter table public.stock_requests add constraint stock_request_staff_exactly_one
      check ((staff_id is not null)::int + (staff_account_id is not null)::int = 1);
  end if;
  if not exists (select 1 from pg_constraint where conname='sales_cashier_exactly_one' and conrelid='public.sales'::regclass) then
    alter table public.sales add constraint sales_cashier_exactly_one
      check ((cashier_id is not null)::int + (cashier_staff_id is not null)::int = 1);
  end if;
end $posv3$;

-- Identity mapping is separate from operational/business data.
alter table public.app_users add column if not exists auth_subject text;
-- Preserve existing Owner/Admin identity when this migration runs inside Neon Auth.
-- Local PostgreSQL test databases do not contain the neon_auth schema.
do $v3$
begin
  if to_regclass('neon_auth."user"') is not null then
    execute 'update public.app_users a
                set auth_subject = a.id::text
              where a.auth_subject is null
                and exists (select 1 from neon_auth."user" u where u.id::text = a.id::text)';
  end if;
end $v3$;
alter table public.app_users add column if not exists username_normalized text;
alter table public.app_users add column if not exists phone_verified_at timestamptz;
alter table public.app_users drop constraint if exists app_users_role_check;
do $posv3$
begin
  if not exists (select 1 from pg_constraint where conname='app_users_role_check' and conrelid='public.app_users'::regclass) then
    alter table public.app_users add constraint app_users_role_check
      check (role in ('owner','admin','staff'));
  end if;
end $posv3$;
create unique index if not exists app_users_auth_subject_uq
  on public.app_users(auth_subject) where auth_subject is not null;
create unique index if not exists app_users_username_uq
  on public.app_users(username_normalized) where username_normalized is not null;

-- Immutable inventory movement ledger; inventory quantity is updated in the same transaction.
create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  inventory_item_id uuid not null references public.inventory_items(id),
  movement_type text not null,
  quantity_delta numeric(14,3) not null,
  unit_snapshot text,
  source_type text,
  source_id uuid,
  actor_id text,
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists inventory_movements_item_date_idx
  on public.inventory_movements(inventory_item_id,created_at desc);

-- Purchasing and expense records are separate from inventory receiving.
create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  purchase_no text not null unique,
  supplier text,
  purchase_date timestamptz not null default now(),
  status text not null default 'draft' check(status in ('draft','received','cancelled')),
  subtotal numeric(14,2) not null default 0 check(subtotal >= 0),
  notes text,
  created_by uuid references public.app_users(id),
  received_by uuid references public.app_users(id),
  received_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.purchases(id),
  inventory_item_id uuid references public.inventory_items(id),
  item_name_snapshot text not null,
  quantity numeric(14,3) not null check(quantity > 0),
  unit text not null,
  unit_cost numeric(14,2) not null check(unit_cost >= 0),
  line_total numeric(14,2) not null check(line_total = round(quantity*unit_cost,2))
);
create table if not exists public.other_expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date timestamptz not null default now(),
  category text not null,
  description text not null,
  amount numeric(14,2) not null check(amount > 0),
  receipt_url text,
  created_by uuid references public.app_users(id),
  created_at timestamptz not null default now()
);

-- Customer orders start Pending/Unpaid. No payment credentials or paid status accepted from public clients.
create table if not exists public.customer_orders (
  id uuid primary key default gen_random_uuid(),
  order_no text not null unique,
  customer_name text not null,
  cellphone text not null,
  fulfilment_note text not null,
  status text not null default 'pending' check(status in ('pending','accepted','preparing','ready','completed','cancelled')),
  payment_status text not null default 'unpaid' check(payment_status in ('unpaid','verified_paid','refunded')),
  total numeric(14,2) not null check(total >= 0),
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.customer_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.customer_orders(id),
  menu_item_id uuid references public.menu_items(id),
  item_name_snapshot text not null,
  quantity integer not null check(quantity > 0),
  unit_price numeric(14,2) not null check(unit_price >= 0),
  line_total numeric(14,2) not null check(line_total = quantity*unit_price)
);
create index if not exists customer_orders_status_date_idx
  on public.customer_orders(status,created_at desc);

-- Admin-reviewed staff requests: accepted quantities and transfer history remain auditable.
create table if not exists public.stock_request_reviews (
  id uuid primary key default gen_random_uuid(),
  request_item_id uuid not null references public.stock_request_items(id),
  accepted_quantity numeric(14,3) not null check(accepted_quantity >= 0),
  reason text,
  reviewed_by uuid not null references public.app_users(id),
  reviewed_at timestamptz not null default now()
);
create table if not exists public.stock_request_transfers (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.stock_requests(id),
  request_item_id uuid not null references public.stock_request_items(id),
  inventory_item_id uuid not null references public.inventory_items(id),
  transferred_quantity numeric(14,3) not null check(transferred_quantity > 0),
  transferred_by uuid not null references public.app_users(id),
  transferred_at timestamptz not null default now()
);

-- Durable client sync idempotency registry. Payloads are scoped to the authenticated actor.
create table if not exists public.sync_receipts (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.app_users(id),
  idempotency_key text not null,
  record_type text not null,
  record_id uuid,
  received_at timestamptz not null default now(),
  unique(actor_id,idempotency_key)
);

commit;

-- INET CARENDERIA V22 — Staff Shopping Order & Purchase Recording
-- Additive / non-destructive migration.
-- Apply ONLY after database/migrations/20261222_staff_auth.sql has been reviewed
-- and public.staff_accounts exists. First test on a separate database branch.
-- This migration does not modify/delete existing business rows.

begin;

do $$
begin
  if to_regclass('public.staff_accounts') is null then
    raise exception 'Prerequisite missing: public.staff_accounts. Apply/review the Staff auth migration first.';
  end if;
  if to_regclass('public.inventory_items') is null then
    raise exception 'Prerequisite missing: public.inventory_items.';
  end if;
end $$;

alter table public.inventory_items
  add column if not exists variant_label text;

create table if not exists public.staff_purchase_orders (
  id uuid primary key default gen_random_uuid(),
  order_no bigint generated always as identity unique,
  staff_id uuid not null references public.staff_accounts(id),
  status text not null default 'pending_admin'
    check (status in ('draft','pending_sync','pending_admin','accepted','rejected','purchase_draft','partially_received','received','cancelled')),
  branch_id text,
  remarks text,
  idempotency_key text not null,
  submitted_at timestamptz,
  reviewed_by text,
  reviewed_at timestamptz,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (staff_id, idempotency_key)
);

create table if not exists public.staff_purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.staff_purchase_orders(id),
  master_item_id uuid references public.inventory_items(id),
  item_name_snapshot text not null,
  variant_snapshot text,
  unit_snapshot text not null,
  requested_quantity numeric(14,3) not null check (requested_quantity > 0),
  master_price_snapshot numeric(14,2) check (master_price_snapshot is null or master_price_snapshot >= 0),
  approved_quantity numeric(14,3) check (approved_quantity is null or approved_quantity > 0),
  admin_note text,
  is_new_item_request boolean not null default false,
  created_at timestamptz not null default now(),
  check (
    (is_new_item_request = true and master_item_id is null)
    or
    (is_new_item_request = false and master_item_id is not null)
  )
);

create table if not exists public.staff_purchases (
  id uuid primary key default gen_random_uuid(),
  purchase_no bigint generated always as identity unique,
  order_id uuid not null unique references public.staff_purchase_orders(id),
  supplier_name text,
  receipt_reference text,
  status text not null default 'draft'
    check (status in ('draft','partially_received','received','cancelled')),
  recorded_by text not null,
  received_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.staff_purchase_items (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.staff_purchases(id),
  order_item_id uuid not null references public.staff_purchase_order_items(id),
  item_name_snapshot text not null,
  variant_snapshot text,
  unit_snapshot text not null,
  actual_received_quantity numeric(14,3) not null default 0
    check (actual_received_quantity >= 0),
  actual_unit_price numeric(14,2) not null default 0
    check (actual_unit_price >= 0),
  inventory_action text not null default 'purchase_only'
    check (inventory_action in ('purchase_only','add_existing','create_new')),
  target_inventory_item_id uuid references public.inventory_items(id),
  received_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (purchase_id, order_item_id),
  check (
    (inventory_action = 'add_existing' and target_inventory_item_id is not null)
    or
    (inventory_action in ('purchase_only','create_new'))
  )
);

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  inventory_item_id uuid not null references public.inventory_items(id),
  movement_type text not null check (movement_type in ('purchase_received','manual_adjustment','sale','waste','return')),
  quantity_delta numeric(14,3) not null check (quantity_delta <> 0),
  unit_snapshot text not null,
  source_type text not null,
  source_id uuid not null,
  actor_id text not null,
  reason text,
  created_at timestamptz not null default now()
);

create table if not exists public.purchase_workflow_audit (
  id bigint generated always as identity primary key,
  actor_id text not null,
  action text not null,
  entity_type text not null,
  entity_id uuid not null,
  before_data jsonb,
  after_data jsonb,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists idx_staff_purchase_orders_staff_status
  on public.staff_purchase_orders(staff_id, status, created_at desc);
create index if not exists idx_staff_purchase_orders_status_date
  on public.staff_purchase_orders(status, created_at desc);
create index if not exists idx_staff_purchase_order_items_order
  on public.staff_purchase_order_items(order_id);
create index if not exists idx_staff_purchases_status
  on public.staff_purchases(status, created_at desc);
create index if not exists idx_staff_purchase_items_purchase
  on public.staff_purchase_items(purchase_id);
create index if not exists idx_inventory_movements_item_date
  on public.inventory_movements(inventory_item_id, created_at desc);
create index if not exists idx_purchase_workflow_audit_entity
  on public.purchase_workflow_audit(entity_type, entity_id, created_at desc);

commit;

-- IMPORTANT IMPLEMENTATION NOTES:
-- 1. Do not execute this against production until reviewed and tested on a clone.
-- 2. All API endpoints must enforce Staff/Admin roles server-side.
-- 3. Acceptance must not insert/update inventory or expense records.
-- 4. Receiving must use one DB transaction with row locks:
--    validate accepted order -> record actual receipt -> optional inventory increment
--    -> insert inventory_movements -> append audit -> commit.
-- 5. create_new requires a new inventory_items insert only after received quantity > 0
--    and explicit Admin confirmation. purchase_only must not touch inventory.
-- 6. Use immutable snapshots for historical item/variant/unit/prices. Never join
--    old transactions to current prices to render historical totals.
-- 7. Configure/verify grants and RLS after server-side identity mapping is ready.

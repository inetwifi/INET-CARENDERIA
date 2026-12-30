-- INET CARENDERIA: additive staff authentication + staff purchasing schema.
-- Tested on an isolated Neon temporary branch derived from br-patient-wind-biqofi6h.
-- Apply to the shared database only after explicit owner approval.
alter table public.inventory_items add column if not exists variant_label text;
create table if not exists public.staff_accounts (
 id uuid primary key default gen_random_uuid(),
 registered_name text not null,
 username_normalized text not null unique,
 password_hash text,
 pin_hash text,
 setup_status text not null default 'pending' check (setup_status in ('pending','active','reset_required')),
 active boolean not null default true,
 created_by uuid references public.app_users(id) on delete set null,
 last_login_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists public.staff_setup_tokens (
 id uuid primary key default gen_random_uuid(),
 staff_id uuid not null references public.staff_accounts(id) on delete cascade,
 token_hash text not null unique,
 purpose text not null check (purpose in ('initial_setup','credential_reset')),
 expires_at timestamptz not null,
 consumed_at timestamptz,
 created_by uuid references public.app_users(id) on delete set null,
 created_at timestamptz not null default now()
);
create index if not exists staff_setup_tokens_staff_idx on public.staff_setup_tokens(staff_id, purpose, expires_at);
create table if not exists public.staff_auth_sessions (
 id uuid primary key default gen_random_uuid(),
 staff_id uuid not null references public.staff_accounts(id) on delete cascade,
 token_hash text not null unique,
 stage text not null check (stage in ('pin_pending','authenticated')),
 expires_at timestamptz not null,
 created_at timestamptz not null default now()
);
create index if not exists staff_auth_sessions_staff_idx on public.staff_auth_sessions(staff_id, stage, expires_at);
create table if not exists public.staff_security_events (
 id bigserial primary key,
 staff_id uuid references public.staff_accounts(id) on delete set null,
 actor_admin_id uuid references public.app_users(id) on delete set null,
 event_type text not null,
 details jsonb,
 created_at timestamptz not null default now()
);
create index if not exists staff_security_events_staff_idx on public.staff_security_events(staff_id, created_at desc);
create table if not exists public.staff_purchase_orders (
 id uuid primary key default gen_random_uuid(),
 order_no text not null unique default ('PO-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10))),
 staff_id uuid not null references public.staff_accounts(id),
 status text not null default 'pending_admin' check (status in ('pending_admin','accepted','rejected','purchase_draft','partially_received','received')),
 remarks text,
 idempotency_key text not null,
 branch_id uuid,
 submitted_at timestamptz,
 reviewed_at timestamptz,
 reviewed_by uuid references public.app_users(id) on delete set null,
 rejection_reason text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(staff_id,idempotency_key)
);
create index if not exists staff_purchase_orders_staff_idx on public.staff_purchase_orders(staff_id, created_at desc);
create index if not exists staff_purchase_orders_status_idx on public.staff_purchase_orders(status, created_at desc);
create table if not exists public.staff_purchase_order_items (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references public.staff_purchase_orders(id) on delete cascade,
 master_item_id uuid references public.inventory_items(id) on delete set null,
 item_name_snapshot text not null,
 variant_snapshot text,
 unit_snapshot text not null,
 requested_quantity numeric(14,3) not null check (requested_quantity > 0),
 approved_quantity numeric(14,3),
 master_price_snapshot numeric(14,2),
 is_new_item_request boolean not null default false,
 created_at timestamptz not null default now()
);
create index if not exists staff_purchase_order_items_order_idx on public.staff_purchase_order_items(order_id, created_at);
create table if not exists public.staff_purchases (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null unique references public.staff_purchase_orders(id),
 status text not null default 'draft' check (status in ('draft','partially_received','received')),
 recorded_by text not null,
 supplier_name text,
 receipt_reference text,
 notes text,
 received_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists public.staff_purchase_items (
 id uuid primary key default gen_random_uuid(),
 purchase_id uuid not null references public.staff_purchases(id) on delete cascade,
 order_item_id uuid not null references public.staff_purchase_order_items(id),
 item_name_snapshot text not null,
 variant_snapshot text,
 unit_snapshot text not null,
 actual_received_quantity numeric(14,3) not null default 0 check (actual_received_quantity >= 0),
 actual_unit_price numeric(14,2) not null default 0 check (actual_unit_price >= 0),
 inventory_action text not null default 'purchase_only' check (inventory_action in ('purchase_only','add_existing','create_new')),
 target_inventory_item_id uuid references public.inventory_items(id) on delete set null,
 received_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(purchase_id,order_item_id)
);
create table if not exists public.purchase_workflow_audit (
 id bigserial primary key,
 actor_id text not null,
 action text not null,
 entity_type text not null,
 entity_id uuid,
 before_data jsonb,
 after_data jsonb,
 reason text,
 created_at timestamptz not null default now()
);
create index if not exists purchase_workflow_audit_entity_idx on public.purchase_workflow_audit(entity_type, entity_id, created_at);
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
create index if not exists inventory_movements_item_idx on public.inventory_movements(inventory_item_id, created_at desc);

-- Receipt batch idempotency: prevents duplicate inventory increases on client retries.
create table if not exists public.purchase_receipt_batches (
 id uuid primary key default gen_random_uuid(),
 purchase_id uuid not null references public.staff_purchases(id) on delete cascade,
 idempotency_key text not null,
 created_by text not null,
 created_at timestamptz not null default now(),
 unique(purchase_id,idempotency_key)
);
create index if not exists purchase_receipt_batches_purchase_idx on public.purchase_receipt_batches(purchase_id,created_at desc);

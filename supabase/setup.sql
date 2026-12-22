-- Cloud copy used by the mobile web app.
-- Run this once in your Supabase project: SQL Editor > New query > paste > Run.
-- The shop computer is the master copy; these tables only mirror it, plus a queue of
-- actions made on the phone. It is safe to run this file again.

-- Who may use the data. Signing up alone gives no access: a row here is required.
--   shop  = the desktop POS (uploads data, applies phone actions)
--   phone = the mobile web app (reads data, adds customers, records payments)
create table if not exists public.pos_members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('shop', 'phone'))
);

create table if not exists public.pos_shop (
  id int primary key check (id = 1),
  db_id text not null,
  name_en text not null default '',
  name_ur text not null default '',
  currency text not null default 'Rs',
  last_sync timestamptz not null default now()
);

create table if not exists public.pos_customers (
  id bigint primary key,
  name_en text not null default '',
  name_ur text not null default '',
  phone text not null default '',
  address text not null default '',
  active boolean not null default true,
  balance bigint not null default 0            -- paisa; positive = customer owes
);

create table if not exists public.pos_ledger (
  id bigint primary key,
  customer_id bigint not null,
  type text not null,
  amount bigint not null,
  note text not null default '',
  ref text not null default '',
  created_at text not null                     -- shop local time
);
create index if not exists pos_ledger_customer on public.pos_ledger (customer_id, id);

create table if not exists public.pos_sales (
  id bigint primary key,
  invoice_no text not null,
  customer_id bigint,
  customer_name text not null default '',
  payment_mode text not null,
  total bigint not null,
  paid bigint not null,
  returned bigint not null default 0,
  created_at text not null,                    -- shop local time
  items jsonb not null default '[]'
);
create index if not exists pos_sales_created on public.pos_sales (created_at);

create table if not exists public.pos_actions (
  id uuid primary key,
  db_id text not null,
  type text not null check (type in ('new_customer', 'payment')),
  payload jsonb not null check (octet_length(payload::text) < 4000),
  status text not null default 'pending' check (status in ('pending', 'applied', 'rejected')),
  error text not null default '',
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  applied_at timestamptz
);
create index if not exists pos_actions_status on public.pos_actions (status, created_at);

-- Role of the signed-in user, or null for anyone else.
create or replace function public.pos_role() returns text
language sql stable security definer set search_path = ''
as $$ select role from public.pos_members where user_id = auth.uid() $$;
revoke all on function public.pos_role() from public, anon;
grant execute on function public.pos_role() to authenticated;

-- Row level security: nothing is reachable without membership.
alter table public.pos_members enable row level security;
alter table public.pos_shop enable row level security;
alter table public.pos_customers enable row level security;
alter table public.pos_ledger enable row level security;
alter table public.pos_sales enable row level security;
alter table public.pos_actions enable row level security;

revoke all on public.pos_members, public.pos_shop, public.pos_customers,
  public.pos_ledger, public.pos_sales, public.pos_actions from anon, authenticated;
grant select on public.pos_members to authenticated;
grant select, insert, update, delete on public.pos_shop, public.pos_customers,
  public.pos_ledger, public.pos_sales, public.pos_actions to authenticated;

drop policy if exists own_membership on public.pos_members;
create policy own_membership on public.pos_members for select to authenticated
  using (user_id = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['pos_shop', 'pos_customers', 'pos_ledger', 'pos_sales'] loop
    execute format('drop policy if exists member_read on public.%I', t);
    execute format('create policy member_read on public.%I for select to authenticated using (public.pos_role() is not null)', t);
    execute format('drop policy if exists shop_write on public.%I', t);
    execute format('create policy shop_write on public.%I for all to authenticated using (public.pos_role() = ''shop'') with check (public.pos_role() = ''shop'')', t);
  end loop;
end $$;

drop policy if exists member_read on public.pos_actions;
create policy member_read on public.pos_actions for select to authenticated
  using (public.pos_role() is not null);
drop policy if exists member_add on public.pos_actions;
create policy member_add on public.pos_actions for insert to authenticated
  with check (public.pos_role() is not null and status = 'pending' and created_by = auth.uid());
drop policy if exists shop_update on public.pos_actions;
create policy shop_update on public.pos_actions for update to authenticated
  using (public.pos_role() = 'shop') with check (public.pos_role() = 'shop');
drop policy if exists shop_delete on public.pos_actions;
create policy shop_delete on public.pos_actions for delete to authenticated
  using (public.pos_role() = 'shop');

-- ---------------------------------------------------------------------------
-- AFTER creating your two users (Authentication > Users > Add user), remove the
-- "--" from the two lines below, put in their email addresses, and run them:
--
-- insert into public.pos_members select id, 'shop'  from auth.users where email = 'SHOP-PC-EMAIL';
-- insert into public.pos_members select id, 'phone' from auth.users where email = 'PHONE-EMAIL';

-- =====================================================================
-- UCDA Bill of Sale — Supabase setup: multi-user login + role-based access
--
-- Run this in Supabase → SQL Editor → New query → paste ALL → Run.
-- It is safe to run more than once, and it never deletes existing data:
-- earlier bills, PDFs and sellers are kept and stay visible to the admin.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 0. ADMIN EMAIL  ← the ONLY line to change if the admin email changes
-- ---------------------------------------------------------------------
create table if not exists public.app_settings (
  id          int primary key default 1 check (id = 1),
  admin_email text not null
);

insert into public.app_settings (id, admin_email)
values (1, 'khushi@gmail.com')
on conflict (id) do update set admin_email = excluded.admin_email;

alter table public.app_settings enable row level security;   -- no policies: never readable from the app
revoke all on public.app_settings from anon, authenticated;


-- ---------------------------------------------------------------------
-- 1. PROFILES — one row per login, holds the role and Active/Inactive
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text not null default '',
  full_name   text not null default '',
  role        text not null default 'user' check (role in ('super_admin', 'user')),
  is_active   boolean not null default false,
  created_by  uuid references auth.users(id) on delete set null,   -- the admin who created the account
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Role checks used by every rule below. SECURITY DEFINER so they can read
-- profiles regardless of the caller's own permissions.
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'super_admin' and p.is_active
  );
$$;

create or replace function public.is_active_user()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_active
  );
$$;

-- Every new login gets a profile automatically.
-- New accounts start INACTIVE. The admin's "Create user" screen activates them,
-- so an account made any other way (e.g. a public sign-up) has no access at all.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_admin text;
  v_is_admin boolean;
begin
  select lower(admin_email) into v_admin from public.app_settings where id = 1;
  v_is_admin := coalesce(lower(new.email) = v_admin, false);

  insert into public.profiles (id, email, full_name, role, is_active)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when v_is_admin then 'super_admin' else 'user' end,
    v_is_admin
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Logins that already existed before this upgrade (created by you in the
-- Supabase dashboard) become active regular users.
insert into public.profiles (id, email, full_name, role, is_active)
select u.id, coalesce(u.email, ''), coalesce(u.raw_user_meta_data ->> 'full_name', ''), 'user', true
from auth.users u
on conflict (id) do nothing;

-- Exactly one Super Admin: the email in app_settings.
update public.profiles p
set role = 'super_admin', is_active = true, updated_at = now()
where lower(p.email) = (select lower(admin_email) from public.app_settings where id = 1);

update public.profiles p
set role = 'user', updated_at = now()
where p.role = 'super_admin'
  and lower(p.email) <> (select lower(admin_email) from public.app_settings where id = 1);

-- Profile rules: you can read your own row; only the admin can read everyone.
-- Nobody can change a profile from the app (no insert/update/delete rules).
-- Role and status changes go only through the admin-users function.
drop policy if exists "Read own profile, admin reads all" on public.profiles;
create policy "Read own profile, admin reads all" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

revoke insert, update, delete on public.profiles from anon, authenticated;


-- ---------------------------------------------------------------------
-- 2. BILLS — every generated Bill of Sale
--    (created if missing; an existing table from the earlier version is
--     only ADDED to — no column or row is removed)
-- ---------------------------------------------------------------------
create table if not exists public.bills (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now()
);

alter table public.bills add column if not exists created_by       uuid references auth.users(id) on delete set null;
alter table public.bills add column if not exists created_by_email text default '';
alter table public.bills add column if not exists seller_key       text default '';
alter table public.bills add column if not exists seller_name      text default '';
alter table public.bills add column if not exists sale_date        date;
alter table public.bills add column if not exists purchaser_name   text default '';
alter table public.bills add column if not exists stock_number     text default '';
alter table public.bills add column if not exists vin              text default '';
alter table public.bills add column if not exists year             text default '';
alter table public.bills add column if not exists make             text default '';
alter table public.bills add column if not exists model            text default '';
alter table public.bills add column if not exists price            numeric(12,2) default 0;
alter table public.bills add column if not exists total            numeric(12,2) default 0;
alter table public.bills add column if not exists form_data        jsonb not null default '{}'::jsonb;
alter table public.bills add column if not exists seller_snapshot  jsonb not null default '{}'::jsonb;
alter table public.bills add column if not exists pdf_path         text default '';
alter table public.bills add column if not exists bill_number      bigint;
alter table public.bills add column if not exists replaces_id      uuid;
alter table public.bills add column if not exists superseded_at    timestamptz;

-- Bill of Sale numbers. Bills that already exist are numbered in date order.
create sequence if not exists public.bills_bill_number_seq;

with numbered as (
  select id, row_number() over (order by created_at, id) as rn
  from public.bills
  where bill_number is null
)
update public.bills b
set bill_number = n.rn + coalesce((select max(bill_number) from public.bills), 0)
from numbered n
where b.id = n.id;

select setval(
  'public.bills_bill_number_seq',
  greatest(coalesce((select max(bill_number) from public.bills), 0), 1),
  (select count(*) > 0 from public.bills)
);

alter table public.bills alter column bill_number drop default;   -- assigned by the trigger below

create index if not exists bills_created_at_idx on public.bills (created_at desc);
create index if not exists bills_created_by_idx on public.bills (created_by);
create index if not exists bills_vin_idx        on public.bills (vin);

-- Server-side stamping: whoever is logged in is recorded as the creator.
-- The app cannot fake another user's ID or email, the date, or the bill number.
-- If a user clicks "Edit Form" and regenerates the SAME vehicle (same VIN),
-- the new version keeps the bill number and the old version is marked superseded,
-- so the dashboard counts it once.
create or replace function public.bills_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_old public.bills%rowtype;
begin
  if auth.uid() is not null then
    new.created_by       := auth.uid();
    new.created_by_email := coalesce(
      (select email from public.profiles where id = auth.uid()),
      auth.jwt() ->> 'email',
      ''
    );
    new.created_at    := now();
    new.superseded_at := null;
    new.bill_number   := null;
  end if;

  if new.replaces_id is not null then
    select * into v_old from public.bills where id = new.replaces_id;
    if found
       and v_old.created_by is not distinct from new.created_by
       and v_old.superseded_at is null
       and coalesce(new.vin, '') <> ''
       and upper(coalesce(v_old.vin, '')) = upper(new.vin)
    then
      new.bill_number := v_old.bill_number;
      update public.bills set superseded_at = now() where id = v_old.id;
    else
      new.replaces_id := null;
    end if;
  end if;

  if new.bill_number is null then
    new.bill_number := nextval('public.bills_bill_number_seq');
  end if;

  return new;
end;
$$;

drop trigger if exists bills_before_insert on public.bills;
create trigger bills_before_insert
  before insert on public.bills
  for each row execute function public.bills_before_insert();

-- Bill rules:
--   * Active users may ADD a bill (stamped as themselves).
--   * ONLY the admin may READ bills. Regular users cannot read any bill,
--     not even their own.
--   * Nobody may edit or delete bills from the app (audit trail).
alter table public.bills enable row level security;

drop policy if exists "Logged-in users manage bills"          on public.bills;
drop policy if exists "Active users create their own bills"   on public.bills;
drop policy if exists "Only admin reads bills"                on public.bills;

create policy "Active users create their own bills" on public.bills
  for insert to authenticated
  with check (public.is_active_user() and created_by = auth.uid());

create policy "Only admin reads bills" on public.bills
  for select to authenticated
  using (public.is_admin());

-- Column-level permissions: the app may only send the bill's content.
-- created_by, created_by_email, created_at, bill_number and superseded_at are
-- set by the server and cannot be written by the app.
revoke all on public.bills from anon;
revoke insert, update, delete on public.bills from authenticated;
grant insert (id, seller_key, seller_name, sale_date, purchaser_name, stock_number,
              vin, year, make, model, price, total, form_data, seller_snapshot,
              pdf_path, replaces_id)
  on public.bills to authenticated;
grant select on public.bills to authenticated;   -- still limited to the admin by the rule above

-- Per-user totals for the dashboard. Runs with the caller's own permissions,
-- so it returns nothing for anyone but the admin.
create or replace function public.admin_bill_counts_by_user(p_from timestamptz default null,
                                                            p_to   timestamptz default null)
returns table (user_id uuid, bill_count bigint)
language sql stable security invoker set search_path = public
as $$
  select b.created_by, count(*)
  from public.bills b
  where b.superseded_at is null
    and (p_from is null or b.created_at >= p_from)
    and (p_to   is null or b.created_at <  p_to)
  group by b.created_by;
$$;

revoke execute on function public.admin_bill_counts_by_user(timestamptz, timestamptz) from anon;


-- ---------------------------------------------------------------------
-- 3. SELLERS table from the earlier version (if it exists): keep the data,
--    tighten the rules. (This version of the app reads sellers from its code.)
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('public.sellers') is not null then
    execute 'alter table public.sellers enable row level security';
    execute 'drop policy if exists "Logged-in users manage sellers" on public.sellers';
    execute 'drop policy if exists "Active users read sellers" on public.sellers';
    execute 'drop policy if exists "Admin manages sellers" on public.sellers';
    execute 'create policy "Active users read sellers" on public.sellers
               for select to authenticated using (public.is_active_user())';
    execute 'create policy "Admin manages sellers" on public.sellers
               for all to authenticated using (public.is_admin()) with check (public.is_admin())';
  end if;
end;
$$;


-- ---------------------------------------------------------------------
-- 4. FILE STORAGE (private)
--    bills/<user-id>/<date>/<bill-id>.pdf
--    Users may upload into their OWN folder only. Only the admin can open PDFs.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('bills', 'bills', false), ('signatures', 'signatures', false)
on conflict (id) do nothing;

-- Remove the old, too-open rules from the earlier version
drop policy if exists "Logged-in read files"   on storage.objects;
drop policy if exists "Logged-in upload files" on storage.objects;
drop policy if exists "Logged-in update files" on storage.objects;
drop policy if exists "Logged-in delete files" on storage.objects;

drop policy if exists "Bills: users upload to own folder" on storage.objects;
drop policy if exists "Bills: only admin reads"           on storage.objects;
drop policy if exists "Signatures: active users read"     on storage.objects;
drop policy if exists "Signatures: admin uploads"         on storage.objects;
drop policy if exists "Signatures: admin updates"         on storage.objects;
drop policy if exists "Signatures: admin deletes"         on storage.objects;

create policy "Bills: users upload to own folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'bills'
    and public.is_active_user()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "Bills: only admin reads" on storage.objects
  for select to authenticated
  using (bucket_id = 'bills' and public.is_admin());

create policy "Signatures: active users read" on storage.objects
  for select to authenticated
  using (bucket_id = 'signatures' and public.is_active_user());

create policy "Signatures: admin uploads" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'signatures' and public.is_admin());

create policy "Signatures: admin updates" on storage.objects
  for update to authenticated
  using (bucket_id = 'signatures' and public.is_admin());

create policy "Signatures: admin deletes" on storage.objects
  for delete to authenticated
  using (bucket_id = 'signatures' and public.is_admin());


-- ---------------------------------------------------------------------
-- 5. Quick check — shows every login and its role
-- ---------------------------------------------------------------------
select email, role, is_active from public.profiles order by role desc, email;

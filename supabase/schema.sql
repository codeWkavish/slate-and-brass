-- ============================================================================
-- Slate & Brass — Supabase Database Schema, Row Level Security & RPCs
-- ============================================================================
-- Paste this entire file into your Supabase project:
--   Dashboard -> SQL Editor -> New query -> Run
--
-- Safe to re-run (idempotent where possible).
-- Payments table is included for future use; no payment UI/logic is wired yet.
-- ============================================================================

-- 1. Tables
-- ----------------------------------------------------------------------------

create table if not exists public.clubs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  tagline text not null default 'Pool & Snooker Lounge',
  currency_code text not null default 'INR',
  currency_symbol text not null default '₹',
  base_minutes integer not null default 60 check (base_minutes > 0),
  base_price integer not null default 100 check (base_price >= 0),
  extra_block_minutes integer not null default 5 check (extra_block_minutes > 0),
  extra_block_price integer not null default 10 check (extra_block_price >= 0),
  extension_minutes integer not null default 60 check (extension_minutes > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.club_staff (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'manager', 'staff')),
  created_at timestamptz not null default now(),
  unique (club_id, user_id)
);

create index if not exists idx_club_staff_user_id on public.club_staff (user_id);

create table if not exists public.tables (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  table_number integer not null check (table_number > 0),
  label text not null,
  table_type text not null check (table_type in ('Snooker', 'Pool')),
  size text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (club_id, table_number)
);

create index if not exists idx_tables_club_active on public.tables (club_id, is_active, table_number);

create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  table_id uuid not null references public.tables(id) on delete restrict,
  player_name text not null check (char_length(btrim(player_name)) between 2 and 40),
  started_at timestamptz not null default now(),
  ended_at timestamptz null,
  booked_minutes integer not null default 60 check (booked_minutes >= 60),
  extensions jsonb not null default '[]'::jsonb,
  started_by text not null default 'customer' check (started_by in ('customer', 'staff')),
  ended_by text null check (ended_by in ('customer', 'staff')),
  started_by_user_id uuid null references auth.users(id) on delete set null,
  ended_by_user_id uuid null references auth.users(id) on delete set null,
  -- Computed and stored authoritatively when a session ends
  duration_ms bigint null,
  base_amount integer null,
  extra_blocks integer null,
  extra_amount integer null,
  final_bill integer null,
  -- SHA-256 hash of the opaque customer control token returned only to the creator
  player_token_hash text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);

-- Guarantees at most ONE active session per table even under simultaneous QR scans
create unique index if not exists idx_sessions_one_active_per_table
  on public.sessions (table_id)
  where ended_at is null;

create index if not exists idx_sessions_club_started_at
  on public.sessions (club_id, started_at desc);

create index if not exists idx_sessions_table_ended_at
  on public.sessions (table_id, ended_at);

-- Schema ready for future payment tracking (no payment UI or flow added yet)
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  session_id uuid not null references public.sessions(id) on delete restrict,
  amount integer not null check (amount >= 0),
  currency_code text not null default 'INR',
  method text not null check (method in ('cash', 'upi', 'card', 'other')),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'refunded')),
  provider_reference text null,
  notes text null,
  recorded_by_user_id uuid null references auth.users(id) on delete set null,
  paid_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_payments_club_created on public.payments (club_id, created_at desc);
create index if not exists idx_payments_session on public.payments (session_id);


-- 2. Updated-at Trigger
-- ----------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_clubs_updated_at on public.clubs;
create trigger trg_clubs_updated_at
  before update on public.clubs
  for each row execute function public.set_updated_at();

drop trigger if exists trg_sessions_updated_at on public.sessions;
create trigger trg_sessions_updated_at
  before update on public.sessions
  for each row execute function public.set_updated_at();

drop trigger if exists trg_payments_updated_at on public.payments;
create trigger trg_payments_updated_at
  before update on public.payments
  for each row execute function public.set_updated_at();


-- 3. Role & Authorization Helpers (SECURITY DEFINER avoids RLS recursion)
-- ----------------------------------------------------------------------------

create or replace function public.is_club_staff(p_club_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.club_staff cs
    where cs.club_id = p_club_id
      and cs.user_id = auth.uid()
      and cs.role in ('owner', 'manager', 'staff')
  );
$$;

create or replace function public.is_club_manager(p_club_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.club_staff cs
    where cs.club_id = p_club_id
      and cs.user_id = auth.uid()
      and cs.role in ('owner', 'manager')
  );
$$;

create or replace function public.is_club_owner(p_club_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.club_staff cs
    where cs.club_id = p_club_id
      and cs.user_id = auth.uid()
      and cs.role = 'owner'
  );
$$;


-- 4. Row Level Security (RLS)
-- ----------------------------------------------------------------------------

alter table public.clubs enable row level security;
alter table public.club_staff enable row level security;
alter table public.tables enable row level security;
alter table public.sessions enable row level security;
alter table public.payments enable row level security;

-- Drop old policies so this script is safely re-runnable
drop policy if exists "clubs_public_read" on public.clubs;
drop policy if exists "clubs_manager_update" on public.clubs;
drop policy if exists "club_staff_read_own_or_owner" on public.club_staff;
drop policy if exists "club_staff_owner_insert" on public.club_staff;
drop policy if exists "club_staff_owner_update" on public.club_staff;
drop policy if exists "club_staff_owner_delete" on public.club_staff;
drop policy if exists "tables_public_read_active" on public.tables;
drop policy if exists "tables_manager_insert" on public.tables;
drop policy if exists "tables_manager_update" on public.tables;
drop policy if exists "tables_manager_delete" on public.tables;
drop policy if exists "sessions_staff_read" on public.sessions;
drop policy if exists "sessions_staff_insert" on public.sessions;
drop policy if exists "sessions_staff_update" on public.sessions;
drop policy if exists "sessions_owner_delete" on public.sessions;
drop policy if exists "payments_staff_read" on public.payments;
drop policy if exists "payments_manager_insert" on public.payments;
drop policy if exists "payments_manager_update" on public.payments;
drop policy if exists "payments_owner_delete" on public.payments;

-- CLUBS: Public display/pricing info is readable; only managers can edit
create policy "clubs_public_read"
  on public.clubs for select
  to anon, authenticated
  using (true);

create policy "clubs_manager_update"
  on public.clubs for update
  to authenticated
  using (public.is_club_manager(id))
  with check (public.is_club_manager(id));

-- CLUB_STAFF: Users see their own membership; only owners manage staff
create policy "club_staff_read_own_or_owner"
  on public.club_staff for select
  to authenticated
  using (user_id = auth.uid() or public.is_club_owner(club_id));

create policy "club_staff_owner_insert"
  on public.club_staff for insert
  to authenticated
  with check (public.is_club_owner(club_id));

create policy "club_staff_owner_update"
  on public.club_staff for update
  to authenticated
  using (public.is_club_owner(club_id))
  with check (public.is_club_owner(club_id));

create policy "club_staff_owner_delete"
  on public.club_staff for delete
  to authenticated
  using (public.is_club_owner(club_id));

-- TABLES: Active tables readable publicly (for QR check-in); managers edit
create policy "tables_public_read_active"
  on public.tables for select
  to anon, authenticated
  using (is_active = true or public.is_club_staff(club_id));

create policy "tables_manager_insert"
  on public.tables for insert
  to authenticated
  with check (public.is_club_manager(club_id));

create policy "tables_manager_update"
  on public.tables for update
  to authenticated
  using (public.is_club_manager(club_id))
  with check (public.is_club_manager(club_id));

create policy "tables_manager_delete"
  on public.tables for delete
  to authenticated
  using (public.is_club_manager(club_id));

-- SESSIONS: STRICT — No direct anon access! Customers use scoped RPCs below.
-- Signed-in club staff/managers can read & manage their club's sessions.
create policy "sessions_staff_read"
  on public.sessions for select
  to authenticated
  using (public.is_club_staff(club_id));

create policy "sessions_staff_insert"
  on public.sessions for insert
  to authenticated
  with check (public.is_club_staff(club_id));

create policy "sessions_staff_update"
  on public.sessions for update
  to authenticated
  using (public.is_club_staff(club_id))
  with check (public.is_club_staff(club_id));

create policy "sessions_owner_delete"
  on public.sessions for delete
  to authenticated
  using (public.is_club_owner(club_id));

-- PAYMENTS: Locked to staff/managers only (no anon access, no UI yet)
create policy "payments_staff_read"
  on public.payments for select
  to authenticated
  using (public.is_club_staff(club_id));

create policy "payments_manager_insert"
  on public.payments for insert
  to authenticated
  with check (public.is_club_manager(club_id));

create policy "payments_manager_update"
  on public.payments for update
  to authenticated
  using (public.is_club_manager(club_id))
  with check (public.is_club_manager(club_id));

create policy "payments_owner_delete"
  on public.payments for delete
  to authenticated
  using (public.is_club_owner(club_id));


-- 5. Pure Billing Helper (Matches js/pricing.js exactly)
-- ----------------------------------------------------------------------------

create or replace function public.calculate_session_bill(
  p_started_at timestamptz,
  p_ended_at timestamptz,
  p_base_minutes integer,
  p_base_price integer,
  p_extra_block_minutes integer,
  p_extra_block_price integer
)
returns table (
  duration_ms bigint,
  base_amount integer,
  extra_blocks integer,
  extra_amount integer,
  final_bill integer
)
language plpgsql
immutable
as $$
declare
  v_elapsed_ms bigint;
  v_elapsed_sec bigint;
  v_base_sec bigint;
  v_block_sec bigint;
  v_extra_sec bigint;
  v_extra_blocks integer;
begin
  v_elapsed_ms := greatest(0, floor(extract(epoch from (p_ended_at - p_started_at)) * 1000)::bigint);
  v_elapsed_sec := floor(v_elapsed_ms / 1000.0)::bigint;
  v_base_sec := greatest(1, p_base_minutes) * 60;
  v_block_sec := greatest(1, p_extra_block_minutes) * 60;
  v_extra_sec := greatest(0, v_elapsed_sec - v_base_sec);
  v_extra_blocks := case
    when v_extra_sec > 0 then ceil(v_extra_sec::numeric / v_block_sec)::integer
    else 0
  end;

  duration_ms := v_elapsed_ms;
  base_amount := p_base_price;
  extra_blocks := v_extra_blocks;
  extra_amount := v_extra_blocks * p_extra_block_price;
  final_bill := p_base_price + (v_extra_blocks * p_extra_block_price);
  return next;
end;
$$;


-- 6. Internal Name Validator & Token Hash Helper
-- ----------------------------------------------------------------------------

create or replace function public.normalize_player_name(p_raw text)
returns text
language plpgsql
immutable
as $$
declare
  v_name text;
begin
  v_name := btrim(regexp_replace(coalesce(p_raw, ''), '\s+', ' ', 'g'));
  if v_name = '' then
    raise exception 'INVALID_NAME:Please enter your name before starting.';
  end if;
  if char_length(v_name) < 2 then
    raise exception 'INVALID_NAME:Name must be at least 2 characters long.';
  end if;
  if char_length(v_name) > 40 then
    raise exception 'INVALID_NAME:Please keep the name under 40 characters.';
  end if;
  -- Must contain at least one letter (supports Unicode letters via POSIX [:alpha:])
  if v_name !~ '[[:alpha:]]' then
    raise exception 'INVALID_NAME:Please enter a valid name with at least one letter (not just numbers or symbols).';
  end if;
  return v_name;
end;
$$;

create or replace function public.hash_session_token(p_token text)
returns text
language sql
immutable
as $$
  select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
$$;


-- 7. Customer QR RPCs (Safe for anonymous players scanning /table/:number)
-- ----------------------------------------------------------------------------

-- Returns ONLY one table's public metadata + active session summary (no history!)
create or replace function public.get_public_table_view(
  p_club_slug text,
  p_table_number integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_club public.clubs%rowtype;
  v_table public.tables%rowtype;
  v_session public.sessions%rowtype;
  v_other_available jsonb;
begin
  select * into v_club
  from public.clubs
  where slug = p_club_slug;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'CLUB_NOT_FOUND', 'error', 'Club not found.');
  end if;

  select * into v_table
  from public.tables
  where club_id = v_club.id
    and table_number = p_table_number
    and is_active = true;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'TABLE_NOT_FOUND', 'error', format('Table %s does not exist.', p_table_number));
  end if;

  select * into v_session
  from public.sessions
  where table_id = v_table.id
    and ended_at is null
  limit 1;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.table_number,
    'label', t.label,
    'type', t.table_type
  ) order by t.table_number), '[]'::jsonb)
  into v_other_available
  from public.tables t
  where t.club_id = v_club.id
    and t.is_active = true
    and t.id <> v_table.id
    and not exists (
      select 1 from public.sessions s
      where s.table_id = t.id and s.ended_at is null
    );

  return jsonb_build_object(
    'ok', true,
    'club', jsonb_build_object(
      'id', v_club.id,
      'slug', v_club.slug,
      'name', v_club.name,
      'tagline', v_club.tagline,
      'currency_code', v_club.currency_code,
      'currency_symbol', v_club.currency_symbol,
      'base_minutes', v_club.base_minutes,
      'base_price', v_club.base_price,
      'extra_block_minutes', v_club.extra_block_minutes,
      'extra_block_price', v_club.extra_block_price,
      'extension_minutes', v_club.extension_minutes
    ),
    'table', jsonb_build_object(
      'uuid', v_table.id,
      'id', v_table.table_number,
      'label', v_table.label,
      'type', v_table.table_type,
      'size', v_table.size
    ),
    'active_session', case
      when v_session.id is not null then jsonb_build_object(
        'id', v_session.id,
        'table_id', v_table.table_number,
        'player_name', v_session.player_name,
        'started_at', v_session.started_at,
        'ended_at', null,
        'booked_minutes', v_session.booked_minutes,
        'extensions', v_session.extensions,
        'started_by', v_session.started_by
      )
      else null
    end,
    'other_available_tables', v_other_available
  );
end;
$$;

-- Starts a customer session atomically on the server and returns an opaque control token
create or replace function public.start_customer_session(
  p_club_slug text,
  p_table_number integer,
  p_player_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_club public.clubs%rowtype;
  v_table public.tables%rowtype;
  v_name text;
  v_existing public.sessions%rowtype;
  v_token text;
  v_session public.sessions%rowtype;
begin
  select * into v_club
  from public.clubs
  where slug = p_club_slug;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'CLUB_NOT_FOUND', 'error', 'Club not found.');
  end if;

  select * into v_table
  from public.tables
  where club_id = v_club.id
    and table_number = p_table_number
    and is_active = true;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'TABLE_NOT_FOUND', 'error', format('Table %s does not exist.', p_table_number));
  end if;

  begin
    v_name := public.normalize_player_name(p_player_name);
  exception when others then
    return jsonb_build_object('ok', false, 'code', 'INVALID_NAME', 'error', regexp_replace(sqlerrm, '^INVALID_NAME:', ''));
  end;

  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

  begin
    insert into public.sessions (
      club_id,
      table_id,
      player_name,
      started_at,
      booked_minutes,
      extensions,
      started_by,
      player_token_hash
    ) values (
      v_club.id,
      v_table.id,
      v_name,
      now(),
      v_club.base_minutes,
      '[]'::jsonb,
      'customer',
      public.hash_session_token(v_token)
    )
    returning * into v_session;
  exception when unique_violation then
    select * into v_existing
    from public.sessions
    where table_id = v_table.id and ended_at is null
    limit 1;
    return jsonb_build_object(
      'ok', false,
      'code', 'TABLE_OCCUPIED',
      'error', format('%s is already occupied by %s. End that session first before starting a new one.', v_table.label, coalesce(v_existing.player_name, 'another player'))
    );
  end;

  return jsonb_build_object(
    'ok', true,
    'session_token', v_token,
    'session', jsonb_build_object(
      'id', v_session.id,
      'table_id', v_table.table_number,
      'player_name', v_session.player_name,
      'started_at', v_session.started_at,
      'ended_at', null,
      'booked_minutes', v_session.booked_minutes,
      'extensions', v_session.extensions,
      'started_by', v_session.started_by
    )
  );
end;
$$;

-- Extends a customer's own active session (requires matching session_token)
create or replace function public.extend_customer_session(
  p_session_id uuid,
  p_session_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.sessions%rowtype;
  v_club public.clubs%rowtype;
  v_table public.tables%rowtype;
  v_ext jsonb;
begin
  select * into v_session
  from public.sessions
  where id = p_session_id
  for update;

  if not found or v_session.ended_at is not null then
    return jsonb_build_object('ok', false, 'code', 'NO_ACTIVE_SESSION', 'error', 'This session is no longer active.');
  end if;

  if v_session.player_token_hash is null
     or v_session.player_token_hash <> public.hash_session_token(p_session_token) then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Only the device that started this session (or club staff) can extend it.');
  end if;

  select * into v_club from public.clubs where id = v_session.club_id;
  select * into v_table from public.tables where id = v_session.table_id;

  v_ext := jsonb_build_object(
    'at', floor(extract(epoch from now()) * 1000)::bigint,
    'minutes', v_club.extension_minutes,
    'by', 'customer'
  );

  update public.sessions
  set
    booked_minutes = booked_minutes + v_club.extension_minutes,
    extensions = coalesce(extensions, '[]'::jsonb) || jsonb_build_array(v_ext)
  where id = v_session.id
  returning * into v_session;

  return jsonb_build_object(
    'ok', true,
    'extension', v_ext,
    'session', jsonb_build_object(
      'id', v_session.id,
      'table_id', v_table.table_number,
      'player_name', v_session.player_name,
      'started_at', v_session.started_at,
      'ended_at', null,
      'booked_minutes', v_session.booked_minutes,
      'extensions', v_session.extensions,
      'started_by', v_session.started_by
    )
  );
end;
$$;

-- Ends a customer's own active session and calculates final bill server-side
create or replace function public.end_customer_session(
  p_session_id uuid,
  p_session_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.sessions%rowtype;
  v_club public.clubs%rowtype;
  v_table public.tables%rowtype;
  v_ended_at timestamptz := now();
  v_bill record;
begin
  select * into v_session
  from public.sessions
  where id = p_session_id
  for update;

  if not found or v_session.ended_at is not null then
    return jsonb_build_object('ok', false, 'code', 'NO_ACTIVE_SESSION', 'error', 'This session has already ended.');
  end if;

  if v_session.player_token_hash is null
     or v_session.player_token_hash <> public.hash_session_token(p_session_token) then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Only the device that started this session (or club staff) can end it.');
  end if;

  select * into v_club from public.clubs where id = v_session.club_id;
  select * into v_table from public.tables where id = v_session.table_id;

  v_ended_at := greatest(v_ended_at, v_session.started_at);

  select * into v_bill
  from public.calculate_session_bill(
    v_session.started_at,
    v_ended_at,
    v_club.base_minutes,
    v_club.base_price,
    v_club.extra_block_minutes,
    v_club.extra_block_price
  );

  update public.sessions
  set
    ended_at = v_ended_at,
    ended_by = 'customer',
    duration_ms = v_bill.duration_ms,
    base_amount = v_bill.base_amount,
    extra_blocks = v_bill.extra_blocks,
    extra_amount = v_bill.extra_amount,
    final_bill = v_bill.final_bill
  where id = v_session.id
  returning * into v_session;

  return jsonb_build_object(
    'ok', true,
    'receipt', jsonb_build_object(
      'id', v_session.id,
      'table_id', v_table.table_number,
      'player_name', v_session.player_name,
      'started_at', v_session.started_at,
      'ended_at', v_session.ended_at,
      'booked_minutes', v_session.booked_minutes,
      'extensions', v_session.extensions,
      'started_by', v_session.started_by,
      'ended_by', v_session.ended_by,
      'duration_ms', v_session.duration_ms,
      'base_amount', v_session.base_amount,
      'extra_blocks', v_session.extra_blocks,
      'extra_amount', v_session.extra_amount,
      'final_bill', v_session.final_bill
    )
  );
end;
$$;


-- 8. Staff & Manager RPCs (Protected by auth.uid() + club_staff check)
-- ----------------------------------------------------------------------------

create or replace function public.staff_start_session(
  p_table_id uuid,
  p_player_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_table public.tables%rowtype;
  v_club public.clubs%rowtype;
  v_name text;
  v_existing public.sessions%rowtype;
  v_session public.sessions%rowtype;
begin
  select * into v_table from public.tables where id = p_table_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'TABLE_NOT_FOUND', 'error', 'Table not found.');
  end if;

  if not public.is_club_staff(v_table.club_id) then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Manager or staff login required.');
  end if;

  select * into v_club from public.clubs where id = v_table.club_id;

  begin
    v_name := public.normalize_player_name(p_player_name);
  exception when others then
    return jsonb_build_object('ok', false, 'code', 'INVALID_NAME', 'error', regexp_replace(sqlerrm, '^INVALID_NAME:', ''));
  end;

  begin
    insert into public.sessions (
      club_id,
      table_id,
      player_name,
      started_at,
      booked_minutes,
      extensions,
      started_by,
      started_by_user_id
    ) values (
      v_club.id,
      v_table.id,
      v_name,
      now(),
      v_club.base_minutes,
      '[]'::jsonb,
      'staff',
      auth.uid()
    )
    returning * into v_session;
  exception when unique_violation then
    select * into v_existing from public.sessions where table_id = v_table.id and ended_at is null limit 1;
    return jsonb_build_object(
      'ok', false,
      'code', 'TABLE_OCCUPIED',
      'error', format('%s is already occupied by %s. End that session first.', v_table.label, coalesce(v_existing.player_name, 'another player'))
    );
  end;

  return jsonb_build_object(
    'ok', true,
    'session', jsonb_build_object(
      'id', v_session.id,
      'table_id', v_table.table_number,
      'player_name', v_session.player_name,
      'started_at', v_session.started_at,
      'ended_at', null,
      'booked_minutes', v_session.booked_minutes,
      'extensions', v_session.extensions,
      'started_by', v_session.started_by
    )
  );
end;
$$;

create or replace function public.staff_extend_session(
  p_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.sessions%rowtype;
  v_club public.clubs%rowtype;
  v_table public.tables%rowtype;
  v_ext jsonb;
begin
  select * into v_session from public.sessions where id = p_session_id for update;
  if not found or v_session.ended_at is not null then
    return jsonb_build_object('ok', false, 'code', 'NO_ACTIVE_SESSION', 'error', 'No active session found to extend.');
  end if;

  if not public.is_club_staff(v_session.club_id) then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Manager or staff login required.');
  end if;

  select * into v_club from public.clubs where id = v_session.club_id;
  select * into v_table from public.tables where id = v_session.table_id;

  v_ext := jsonb_build_object(
    'at', floor(extract(epoch from now()) * 1000)::bigint,
    'minutes', v_club.extension_minutes,
    'by', 'staff'
  );

  update public.sessions
  set
    booked_minutes = booked_minutes + v_club.extension_minutes,
    extensions = coalesce(extensions, '[]'::jsonb) || jsonb_build_array(v_ext)
  where id = v_session.id
  returning * into v_session;

  return jsonb_build_object(
    'ok', true,
    'extension', v_ext,
    'session', jsonb_build_object(
      'id', v_session.id,
      'table_id', v_table.table_number,
      'player_name', v_session.player_name,
      'started_at', v_session.started_at,
      'ended_at', null,
      'booked_minutes', v_session.booked_minutes,
      'extensions', v_session.extensions,
      'started_by', v_session.started_by
    )
  );
end;
$$;

create or replace function public.staff_end_session(
  p_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.sessions%rowtype;
  v_club public.clubs%rowtype;
  v_table public.tables%rowtype;
  v_ended_at timestamptz := now();
  v_bill record;
begin
  select * into v_session from public.sessions where id = p_session_id for update;
  if not found or v_session.ended_at is not null then
    return jsonb_build_object('ok', false, 'code', 'NO_ACTIVE_SESSION', 'error', 'No active session found to end.');
  end if;

  if not public.is_club_staff(v_session.club_id) then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'error', 'Manager or staff login required.');
  end if;

  select * into v_club from public.clubs where id = v_session.club_id;
  select * into v_table from public.tables where id = v_session.table_id;

  v_ended_at := greatest(v_ended_at, v_session.started_at);

  select * into v_bill
  from public.calculate_session_bill(
    v_session.started_at,
    v_ended_at,
    v_club.base_minutes,
    v_club.base_price,
    v_club.extra_block_minutes,
    v_club.extra_block_price
  );

  update public.sessions
  set
    ended_at = v_ended_at,
    ended_by = 'staff',
    ended_by_user_id = auth.uid(),
    duration_ms = v_bill.duration_ms,
    base_amount = v_bill.base_amount,
    extra_blocks = v_bill.extra_blocks,
    extra_amount = v_bill.extra_amount,
    final_bill = v_bill.final_bill
  where id = v_session.id
  returning * into v_session;

  return jsonb_build_object(
    'ok', true,
    'receipt', jsonb_build_object(
      'id', v_session.id,
      'table_id', v_table.table_number,
      'player_name', v_session.player_name,
      'started_at', v_session.started_at,
      'ended_at', v_session.ended_at,
      'booked_minutes', v_session.booked_minutes,
      'extensions', v_session.extensions,
      'started_by', v_session.started_by,
      'ended_by', v_session.ended_by,
      'duration_ms', v_session.duration_ms,
      'base_amount', v_session.base_amount,
      'extra_blocks', v_session.extra_blocks,
      'extra_amount', v_session.extra_amount,
      'final_bill', v_session.final_bill
    )
  );
end;
$$;


create or replace function public.register_club_owner(
  p_club_name text,
  p_snooker_count integer default 3,
  p_pool_count integer default 3
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_base_slug text;
  v_slug text;
  v_snooker integer := greatest(0, least(30, coalesce(p_snooker_count, 3)));
  v_pool integer := greatest(0, least(30, coalesce(p_pool_count, 3)));
  v_club public.clubs%rowtype;
  v_num integer := 1;
  i integer;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'error', 'Please sign in first.');
  end if;

  v_name := btrim(regexp_replace(coalesce(p_club_name, ''), '\s+', ' ', 'g'));
  if char_length(v_name) < 2 or char_length(v_name) > 60 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_NAME', 'error', 'Club or room name must be 2 to 60 characters.');
  end if;

  if v_snooker + v_pool < 1 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TABLES', 'error', 'Please include at least 1 snooker or pool table.');
  end if;

  v_base_slug := btrim(regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'), '-');
  if v_base_slug = '' then
    v_base_slug := 'club';
  end if;

  v_slug := v_base_slug;
  if exists (select 1 from public.clubs where slug = v_slug) then
    v_slug := v_base_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
  end if;

  insert into public.clubs (
    slug, name, tagline, currency_code, currency_symbol,
    base_minutes, base_price, extra_block_minutes, extra_block_price, extension_minutes
  ) values (
    v_slug, v_name, 'Pool & Snooker Lounge', 'INR', '₹',
    60, 100, 5, 10, 60
  )
  returning * into v_club;

  insert into public.club_staff (club_id, user_id, role)
  values (v_club.id, v_uid, 'owner')
  on conflict (club_id, user_id) do update set role = 'owner';

  for i in 1..v_snooker loop
    insert into public.tables (club_id, table_number, label, table_type, size, is_active)
    values (v_club.id, v_num, 'Snooker ' || i, 'Snooker', '12 ft Full-Size', true);
    v_num := v_num + 1;
  end loop;

  for i in 1..v_pool loop
    insert into public.tables (club_id, table_number, label, table_type, size, is_active)
    values (v_club.id, v_num, 'Pool ' || i, 'Pool', '9 ft American', true);
    v_num := v_num + 1;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'club', jsonb_build_object(
      'id', v_club.id,
      'slug', v_club.slug,
      'name', v_club.name,
      'tagline', v_club.tagline
    )
  );
end;
$$;


-- 9. Explicit Function Grants (Least Privilege)
-- ----------------------------------------------------------------------------

revoke all on function public.get_public_table_view(text, integer) from public;
revoke all on function public.start_customer_session(text, integer, text) from public;
revoke all on function public.extend_customer_session(uuid, text) from public;
revoke all on function public.end_customer_session(uuid, text) from public;
revoke all on function public.staff_start_session(uuid, text) from public;
revoke all on function public.staff_extend_session(uuid) from public;
revoke all on function public.staff_end_session(uuid) from public;
revoke all on function public.register_club_owner(text, integer, integer) from public;

grant execute on function public.get_public_table_view(text, integer) to anon, authenticated;
grant execute on function public.start_customer_session(text, integer, text) to anon, authenticated;
grant execute on function public.extend_customer_session(uuid, text) to anon, authenticated;
grant execute on function public.end_customer_session(uuid, text) to anon, authenticated;

grant execute on function public.staff_start_session(uuid, text) to authenticated;
grant execute on function public.staff_extend_session(uuid) to authenticated;
grant execute on function public.staff_end_session(uuid) to authenticated;
grant execute on function public.register_club_owner(text, integer, integer) to authenticated;


-- 10. Enable Supabase Realtime on sessions & tables
-- ----------------------------------------------------------------------------
-- Realtime respects RLS: only signed-in club staff/managers receive live
-- updates for sessions across the club.

do $$
begin
  alter publication supabase_realtime add table public.sessions;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.tables;
exception when duplicate_object then null;
end $$;


-- 11. Seed Initial Club & 6 Sample Tables (No fake sessions)
-- ----------------------------------------------------------------------------

insert into public.clubs (
  slug, name, tagline, currency_code, currency_symbol,
  base_minutes, base_price, extra_block_minutes, extra_block_price, extension_minutes
)
values (
  'slate-and-brass', 'Slate & Brass', 'Pool & Snooker Lounge', 'INR', '₹',
  60, 100, 5, 10, 60
)
on conflict (slug) do nothing;

insert into public.tables (club_id, table_number, label, table_type, size, is_active)
select c.id, v.table_number, v.label, v.table_type, v.size, true
from public.clubs c
cross join (values
  (1, 'Table 1', 'Snooker', '12 ft Full-Size'),
  (2, 'Table 2', 'Snooker', '12 ft Full-Size'),
  (3, 'Table 3', 'Snooker', '12 ft Match Grade'),
  (4, 'Table 4', 'Pool',    '9 ft American'),
  (5, 'Table 5', 'Pool',    '9 ft American'),
  (6, 'Table 6', 'Pool',    '8 ft Classic')
) as v(table_number, label, table_type, size)
where c.slug = 'slate-and-brass'
on conflict (club_id, table_number) do nothing;


-- 12. Grant Your Manager Account Access (RUN AFTER creating your Auth user!)
-- ----------------------------------------------------------------------------
-- Step A: In Supabase Dashboard -> Authentication -> Users -> Add user
--         Create your email + password (check "Auto Confirm User").
-- Step B: Replace 'manager@yourclub.com' below and run this snippet in SQL Editor:
--
-- insert into public.club_staff (club_id, user_id, role)
-- select c.id, u.id, 'owner'
-- from public.clubs c
-- cross join auth.users u
-- where c.slug = 'slate-and-brass'
--   and u.email = 'manager@yourclub.com'
-- on conflict (club_id, user_id) do update set role = excluded.role;

-- REPLOOP Coach — backend migration v2 (run AFTER coach_schema.sql)
-- Run in the SAME Supabase project, SQL Editor, once. Re-runnable.
--
-- What this adds:
--   1. Connect requests carry a message (coach_clients.request_message)
--   2. 3-month program cycles (activated_at / expires_at, 'expired' status;
--      every coach-access predicate additionally requires an unexpired link)
--   3. coach_followers — profile-only follow, no data access, no chat
--   4. coach_reviews — one editable review per ever-linked client
--   5. get_coach_stats() — public aggregates (rating, reviews, followers,
--      active clients, plan success rate), no PII leaks
--   6. Chat send requires an active unexpired program (threads go read-only
--      after expiry/revoke; history stays readable)
--
-- Design notes:
-- - Expiry is self-enforcing: a trigger derives expires_at from activated_at
--   on every write, and RLS evaluates it on every query. No cron job needed.
-- - Renewal/accept are app-side writes (coach sets status + activated_at).
--   A client renewing their own row would only re-grant the coach access to
--   their own data (self-harm only), so no RLS-level role split is added.
-- - Stats are derived on read (SECURITY DEFINER returns aggregates only),
--   consistent with the app's deterministic-derived-values principle.

-- ═══════════════════════════════════════════════════════════════════
-- 1. coach_clients: request message + program-cycle clock
-- ═══════════════════════════════════════════════════════════════════
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'coach_clients'
      and column_name = 'request_message'
  ) then
    alter table public.coach_clients
      add column request_message text check (char_length(request_message) <= 500);
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'coach_clients'
      and column_name = 'activated_at'
  ) then
    alter table public.coach_clients
      add column activated_at timestamptz;
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'coach_clients'
      and column_name = 'expires_at'
  ) then
    -- Plain column, NOT generated: timestamptz + interval is STABLE, not
    -- IMMUTABLE, so Postgres rejects it in a generation expression. A
    -- trigger below keeps it in sync instead.
    alter table public.coach_clients
      add column expires_at timestamptz;
  end if;
end $$;

-- Keep expires_at derived from activated_at on every write.
create or replace function public.coach_link_refresh_expiry()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if NEW.activated_at is null then
    NEW.expires_at := null;
  else
    NEW.expires_at := NEW.activated_at + interval '3 months';
  end if;
  return NEW;
end $$;

drop trigger if exists coach_link_expiry on public.coach_clients;
create trigger coach_link_expiry
  before insert or update of activated_at on public.coach_clients
  for each row execute function public.coach_link_refresh_expiry();

-- Grandfather existing programs: links accepted before this migration have
-- no activated_at — start their 3-month clock at last update, never null them
-- into instant expiry.
update public.coach_clients
set activated_at = coalesce(activated_at, updated_at)
where status = 'active' and activated_at is null;

-- Widen the status enum with 'expired'. The original check constraint has an
-- auto-generated name (usually coach_clients_status_check itself), so match by
-- DEFINITION: drop whichever check mentions 'pending' but not 'expired'.
do $$
declare
  cname text;
begin
  select conname into cname
  from pg_constraint
  where conrelid = 'public.coach_clients'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%pending%'
    and pg_get_constraintdef(oid) not like '%expired%';
  if cname is not null then
    execute format('alter table public.coach_clients drop constraint %I', cname);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.coach_clients'::regclass
      and conname = 'coach_clients_status_check'
  ) then
    alter table public.coach_clients
      add constraint coach_clients_status_check
      check (status in ('pending', 'active', 'revoked', 'expired'));
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════
-- 2. coach_followers — profile-only follow
-- ═══════════════════════════════════════════════════════════════════
create table if not exists public.coach_followers (
  coach_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (coach_id, client_id),
  check (coach_id <> client_id)
);
alter table public.coach_followers enable row level security;

-- Clients manage their own follows (follow + unfollow).
drop policy if exists "Users manage own follows" on public.coach_followers;
create policy "Users manage own follows"
  on public.coach_followers for all
  using (auth.uid() = client_id) with check (auth.uid() = client_id);

-- Coaches see who follows them (names stay private to everyone else —
-- there is deliberately no public select policy).
drop policy if exists "Coaches read own followers" on public.coach_followers;
create policy "Coaches read own followers"
  on public.coach_followers for select
  using (auth.uid() = coach_id);

-- ═══════════════════════════════════════════════════════════════════
-- 3. coach_reviews — one editable review per ever-linked client
-- ═══════════════════════════════════════════════════════════════════
create table if not exists public.coach_reviews (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null references auth.users(id) on delete cascade,
  rating int not null check (rating between 1 and 5),
  body text not null default '' check (char_length(body) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (coach_id, client_id),
  check (coach_id <> client_id)
);
alter table public.coach_reviews enable row level security;

-- Aggregates must be public (directory cards), contents are testimonials.
drop policy if exists "Authenticated users read reviews" on public.coach_reviews;
create policy "Authenticated users read reviews"
  on public.coach_reviews for select
  using (auth.uid() is not null);

-- Write iff the reviewer was accepted at least once (activated_at survives
-- revoke/expiry, so ex-clients keep review rights; pending-only never had).
drop policy if exists "Ever-linked clients write own review" on public.coach_reviews;
create policy "Ever-linked clients write own review"
  on public.coach_reviews for insert
  with check (
    auth.uid() = client_id
    and exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = coach_reviews.coach_id
        and cc.client_id = auth.uid()
        and cc.activated_at is not null
    )
  );

drop policy if exists "Ever-linked clients edit own review" on public.coach_reviews;
create policy "Ever-linked clients edit own review"
  on public.coach_reviews for update
  using (
    auth.uid() = client_id
    and exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = coach_reviews.coach_id
        and cc.client_id = auth.uid()
        and cc.activated_at is not null
    )
  )
  with check (auth.uid() = client_id);

drop policy if exists "Clients delete own review" on public.coach_reviews;
create policy "Clients delete own review"
  on public.coach_reviews for delete
  using (auth.uid() = client_id);

create index if not exists coach_reviews_coach
  on public.coach_reviews (coach_id);

-- ═══════════════════════════════════════════════════════════════════
-- 4. get_coach_stats() — public aggregates, no PII
-- ═══════════════════════════════════════════════════════════════════
-- SECURITY DEFINER: directory cards need cross-user aggregates that RLS
-- would otherwise hide. The function returns counts/avgs only — never rows.
create or replace function public.get_coach_stats(p_coach_id uuid)
returns table (
  avg_rating numeric,
  review_count bigint,
  follower_count bigint,
  active_client_count bigint,
  success_rate numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with assigned as (
    select distinct entity_id
    from public.sync_records
    where entity = 'template'
      and data ->> 'assignedBy' = p_coach_id::text
      and updated_at > now() - interval '90 days'
      and deleted_at is null
  ),
  completed as (
    select distinct s.entity_id
    from public.sync_records s
    where s.entity = 'session'
      and s.data ->> 'status' = 'completed'
      and s.data ->> 'templateId' in (select entity_id from assigned)
      and s.updated_at > now() - interval '90 days'
      and s.deleted_at is null
  )
  select
    (select round(avg(rating), 1) from public.coach_reviews where coach_id = p_coach_id),
    (select count(*) from public.coach_reviews where coach_id = p_coach_id),
    (select count(*) from public.coach_followers where coach_id = p_coach_id),
    (select count(*) from public.coach_clients where coach_id = p_coach_id and status = 'active'),
    case
      when (select count(*) from assigned) = 0 then null
      else (select count(*) from completed)::numeric / (select count(*) from assigned)
    end;
$$;

grant execute on function public.get_coach_stats(uuid) to authenticated;

-- ═══════════════════════════════════════════════════════════════════
-- 5. Expiry hardening: every coach-access predicate requires an
--    ACTIVE and UNEXPIRED link (expires_at null = never activated = denied)
-- ═══════════════════════════════════════════════════════════════════
drop policy if exists "Coaches read active clients records" on public.sync_records;
create policy "Coaches read active clients records"
  on public.sync_records for select
  using (
    exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = auth.uid()
        and cc.client_id = sync_records.user_id
        and cc.status = 'active'
        and cc.expires_at > now()
        and (
          ('workouts' = any (cc.sharing_scope)
            and sync_records.entity in ('session', 'set', 'template'))
          or ('nutrition' = any (cc.sharing_scope)
            and sync_records.entity in
              ('dietProfile', 'foodLog', 'customFood', 'recipe', 'waterLog'))
        )
    )
  );

drop policy if exists "Coaches write active clients records" on public.sync_records;
create policy "Coaches write active clients records"
  on public.sync_records for all
  using (
    exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = auth.uid()
        and cc.client_id = sync_records.user_id
        and cc.status = 'active'
        and cc.expires_at > now()
        and (
          ('workouts' = any (cc.sharing_scope)
            and sync_records.entity in ('session', 'set', 'template'))
          or ('nutrition' = any (cc.sharing_scope)
            and sync_records.entity in
              ('dietProfile', 'foodLog', 'customFood', 'recipe', 'waterLog'))
        )
    )
  )
  with check (
    exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = auth.uid()
        and cc.client_id = sync_records.user_id
        and cc.status = 'active'
        and cc.expires_at > now()
        and (
          ('workouts' = any (cc.sharing_scope)
            and sync_records.entity in ('session', 'set', 'template'))
          or ('nutrition' = any (cc.sharing_scope)
            and sync_records.entity in
              ('dietProfile', 'foodLog', 'customFood', 'recipe', 'waterLog'))
        )
    )
  );

drop policy if exists "Coaches read clients mutation ledger" on public.processed_mutations;
create policy "Coaches read clients mutation ledger"
  on public.processed_mutations for select
  using (
    exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = auth.uid()
        and cc.client_id = processed_mutations.user_id
        and cc.status = 'active'
        and cc.expires_at > now()
    )
  );

drop policy if exists "Coaches write clients mutation ledger" on public.processed_mutations;
create policy "Coaches write clients mutation ledger"
  on public.processed_mutations for insert
  with check (
    exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = auth.uid()
        and cc.client_id = processed_mutations.user_id
        and cc.status = 'active'
        and cc.expires_at > now()
    )
  );

drop policy if exists "Coaches read active clients profiles" on public.profiles;
create policy "Coaches read active clients profiles"
  on public.profiles for select
  using (
    exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = auth.uid()
        and cc.client_id = profiles.id
        and cc.status = 'active'
        and cc.expires_at > now()
        and 'body' = any (cc.sharing_scope)
    )
  );

-- ═══════════════════════════════════════════════════════════════════
-- 6. Chat send requires an active unexpired program.
--    History stays readable (read policy untouched) → threads go read-only.
--    Side effect (intended): revoked pairs can no longer send either.
-- ═══════════════════════════════════════════════════════════════════
drop policy if exists "Thread members send messages" on public.messages;
drop policy if exists "Thread members send on active program" on public.messages;
create policy "Thread members send on active program"
  on public.messages for insert
  with check (
    auth.uid() = sender_id
    and (auth.uid() = coach_id or auth.uid() = client_id)
    and exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = messages.coach_id
        and cc.client_id = messages.client_id
        and cc.status = 'active'
        and cc.expires_at > now()
    )
  );

-- ═══════════════════════════════════════════════════════════════════
-- 7. Realtime for pair changes so the coach inbox updates live when
--    clients connect, renew, or revoke. Async refresh remains the fallback.
-- ═══════════════════════════════════════════════════════════════════
alter table public.coach_clients replica identity full;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
  and not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'coach_clients'
  ) then
    alter publication supabase_realtime add table public.coach_clients;
  end if;
end $$;

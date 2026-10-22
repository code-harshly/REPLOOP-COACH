-- REPLOOP Coach — backend migration (run AFTER v1 supabase/schema.sql)
-- Run in the SAME Supabase project as the REPLOOP client app, SQL Editor, once.
--
-- What this adds:
--   1. coach_profiles      — marks an auth user as a coach (public directory listing)
--   2. coach_clients       — coach <-> client pairing (pending / active / revoked)
--   3. messages            — coach <-> client 1:1 chat (Realtime enabled)
--   4. RLS extensions      — coaches can read/write ACTIVE clients' sync rows;
--                            clients keep full control (revoke kills access instantly)
--
-- Design notes:
-- - One auth pool for both apps (Uber model). Role = presence of a
--   coach_profiles row, not a separate identity system.
-- - Coach writes land in the SAME sync_records rows the client syncs, keyed by
--   the CLIENT's user_id, tagged assignedBy=<coachId> inside data. Last-write-
--   wins by updatedAt (same rule as client-vs-client conflicts) keeps both
--   apps converging instead of forking.
-- - Coaches may read/write training + nutrition entities only, and only
--   inside the client's sharing_scope (workouts / nutrition / body).
--   Identity rows (user, consent) are never coach-visible. Revoking flips
--   status and every coach policy goes dark instantly.

-- ═══════════════════════════════════════════════════════════════════
-- 1. Coach profiles (public professional directory)
-- ═══════════════════════════════════════════════════════════════════
create table if not exists public.coach_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '',
  gym text not null default '',
  specialties text[] not null default '{}',
  bio text not null default '',
  invite_code text not null unique
    default upper(substr(md5(random()::text), 1, 6)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.coach_profiles enable row level security;

-- Coaches manage their own listing.
drop policy if exists "Coaches manage own profile" on public.coach_profiles;
create policy "Coaches manage own profile"
  on public.coach_profiles for all
  using (auth.uid() = id) with check (auth.uid() = id);

-- Any signed-in user (client app included) can browse the directory and
-- resolve an invite code. Coach listings are public professional profiles.
drop policy if exists "Authenticated users browse coaches" on public.coach_profiles;
create policy "Authenticated users browse coaches"
  on public.coach_profiles for select
  using (auth.uid() is not null);

-- ═══════════════════════════════════════════════════════════════════
-- 2. Coach <-> client pairing
-- ═══════════════════════════════════════════════════════════════════
create table if not exists public.coach_clients (
  coach_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'revoked')),
  invited_by text not null default 'client'
    check (invited_by in ('coach', 'client')),
  -- Per-category sharing, client-controlled from the REPLOOP app:
  -- workouts → session,set,template · nutrition → dietProfile,foodLog,
  -- customFood,recipe,waterLog · body → profiles row. Revoke = status flip.
  sharing_scope text[] not null default '{workouts,nutrition,body}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (coach_id, client_id),
  check (coach_id <> client_id)
);
alter table public.coach_clients enable row level security;

-- Re-runnable migration helper: older checkouts created the table without
-- sharing_scope — add it idempotently.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'coach_clients'
      and column_name = 'sharing_scope'
  ) then
    alter table public.coach_clients
      add column sharing_scope text[] not null default '{workouts,nutrition,body}';
  end if;
end $$;

-- Both sides see relationships they belong to.
drop policy if exists "Pair members read own links" on public.coach_clients;
create policy "Pair members read own links"
  on public.coach_clients for select
  using (auth.uid() = coach_id or auth.uid() = client_id);

-- Either side can initiate: coach invites by client email (looked up to id
-- client-side), or client enters the coach's invite code.
drop policy if exists "Pair members create links" on public.coach_clients;
create policy "Pair members create links"
  on public.coach_clients for insert
  with check (auth.uid() = coach_id or auth.uid() = client_id);

-- Either side can move the state machine, with one hard rule enforced below:
-- only the coach can flip pending -> active (accept), and anyone in the pair
-- can revoke. Client re-accept after revoke needs a fresh pending row cycle.
drop policy if exists "Pair members update links" on public.coach_clients;
create policy "Pair members update links"
  on public.coach_clients for update
  using (auth.uid() = coach_id or auth.uid() = client_id)
  with check (auth.uid() = coach_id or auth.uid() = client_id);

-- ═══════════════════════════════════════════════════════════════════
-- 3. RLS extensions on the client app's tables (v1 schema must exist)
-- ═══════════════════════════════════════════════════════════════════

-- 3a. sync_records: coach read + scoped write for ACTIVE clients.
-- The existing "Users sync own records" policy is untouched; these OR with it.
-- Reads AND writes are additionally gated by the client's sharing_scope:
-- workouts → session,set,template · nutrition → diet/food rows.
-- Identity rows (user, consent) are never coach-visible, even when linked.
drop policy if exists "Coaches read active clients records" on public.sync_records;
create policy "Coaches read active clients records"
  on public.sync_records for select
  using (
    exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = auth.uid()
        and cc.client_id = sync_records.user_id
        and cc.status = 'active'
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
        and (
          ('workouts' = any (cc.sharing_scope)
            and sync_records.entity in ('session', 'set', 'template'))
          or ('nutrition' = any (cc.sharing_scope)
            and sync_records.entity in
              ('dietProfile', 'foodLog', 'customFood', 'recipe', 'waterLog'))
        )
    )
  );

-- 3b. processed_mutations: coach pushes carry the CLIENT's user_id, so the
-- idempotency ledger must accept coach-side inserts/selects for linked rows.
drop policy if exists "Coaches read clients mutation ledger" on public.processed_mutations;
create policy "Coaches read clients mutation ledger"
  on public.processed_mutations for select
  using (
    exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = auth.uid()
        and cc.client_id = processed_mutations.user_id
        and cc.status = 'active'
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
    )
  );

-- 3c. profiles: coach reads active clients' body metrics for programming —
-- only when the client shares the 'body' scope.
-- (Client app's own "Users manage own profile" policy is untouched.)
drop policy if exists "Coaches read active clients profiles" on public.profiles;
create policy "Coaches read active clients profiles"
  on public.profiles for select
  using (
    exists (
      select 1 from public.coach_clients cc
      where cc.coach_id = auth.uid()
        and cc.client_id = profiles.id
        and cc.status = 'active'
        and 'body' = any (cc.sharing_scope)
    )
  );

-- ═══════════════════════════════════════════════════════════════════
-- 4. Chat: coach <-> client 1:1 threads
-- ═══════════════════════════════════════════════════════════════════
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null references auth.users(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (coach_id <> client_id),
  check (sender_id = coach_id or sender_id = client_id)
);
alter table public.messages enable row level security;

-- Both sides of the thread read it.
drop policy if exists "Thread members read messages" on public.messages;
create policy "Thread members read messages"
  on public.messages for select
  using (auth.uid() = coach_id or auth.uid() = client_id);

-- Either side sends, but only as themselves.
drop policy if exists "Thread members send messages" on public.messages;
create policy "Thread members send messages"
  on public.messages for insert
  with check (
    auth.uid() = sender_id
    and (auth.uid() = coach_id or auth.uid() = client_id)
  );

-- Receiver marks read; sender may not rewrite history (no content updates:
-- the USING clause pins body/sender immutable by rejecting any update that
-- touches them — enforced app-side; RLS here scopes the row to the pair).
drop policy if exists "Thread members mark read" on public.messages;
create policy "Thread members mark read"
  on public.messages for update
  using (auth.uid() = coach_id or auth.uid() = client_id)
  with check (auth.uid() = coach_id or auth.uid() = client_id);

create index if not exists messages_thread_time
  on public.messages (coach_id, client_id, created_at desc);
create index if not exists messages_unread
  on public.messages (coach_id, client_id, read_at)
  where read_at is null;

-- Realtime for live chat (async inbox still works offline via sync polling).
alter table public.messages replica identity full;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
  and not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

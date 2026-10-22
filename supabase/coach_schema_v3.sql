-- ═══════════════════════════════════════════════════════════════════
-- REPLOOP coach schema v3: coach-update system messages.
--
-- Lets the coach app post structured "your coach updated X" cards into the
-- existing 1:1 chat (public.messages) when it assigns a template, shares a
-- meal, or sets macro targets. No new tables, no RLS changes:
--   * kind='system' rows are still sent by the coach as themselves, so the
--     existing "Thread members send on active program" INSERT policy and the
--     sender CHECK constraint accept them unchanged.
--   * Coalescing rewrites a recent unread system card via UPDATE, which the
--     existing "Thread members mark read" policy (membership-scoped) allows.
--   * Realtime already uses replica identity full on messages, so the new
--     columns stream to subscribers with no publication change.
-- Apply after coach_schema_v2.sql.
-- ═══════════════════════════════════════════════════════════════════

alter table public.messages
  add column if not exists kind text not null default 'text'
    check (kind in ('text', 'system'));

alter table public.messages
  add column if not exists meta jsonb null;

-- Coalescing lookup: latest thread message. The existing
-- messages_thread_time index already covers (coach_id, client_id,
-- created_at desc); this partial index speeds the unread-system scan.
create index if not exists messages_system_unread
  on public.messages (coach_id, client_id, created_at desc)
  where kind = 'system' and read_at is null;

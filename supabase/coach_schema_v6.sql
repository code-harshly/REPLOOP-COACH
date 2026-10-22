-- ═══════════════════════════════════════════════════════════════════
-- REPLOOP coach schema v6: coach description.
--
-- Adds a free-text professional description to coach_profiles, separate
-- from the short bio — coaching style, who the coach works best with,
-- credentials, etc. Optional everywhere (defaults to ''), max 500 chars
-- enforced in app code. Existing rows read back '' so old listings render
-- fine without backfill. No RLS changes (same table/policies as bio).
-- Apply after coach_schema_v5.sql.
-- ═══════════════════════════════════════════════════════════════════

alter table public.coach_profiles
  add column if not exists description text not null default '';

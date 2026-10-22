-- ═══════════════════════════════════════════════════════════════════
-- REPLOOP coach schema v5: coach-chosen program duration.
--
-- Replaces the fixed 3-month program with a per-link duration the coach
-- picks at accept time (custom months input, 1–36). Renewals reuse the
-- stored duration automatically: renewLink rewrites activated_at and the
-- trigger below re-derives expires_at from program_months.
--
-- Existing rows keep program_months = 3, so current programs behave
-- exactly as before. No RLS changes (expiry predicates compare
-- expires_at, which the trigger keeps correct).
-- Apply after coach_schema_v4.sql.
-- ═══════════════════════════════════════════════════════════════════

alter table public.coach_clients
  add column if not exists program_months integer default 3 check (program_months between 1 and 36);

-- Same trigger name/timing (before insert or update of activated_at):
-- only the interval becomes per-link instead of fixed '3 months'.
create or replace function public.coach_link_refresh_expiry()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if NEW.activated_at is null then
    NEW.expires_at := null;
  else
    NEW.expires_at := NEW.activated_at + (coalesce(NEW.program_months, 3) || ' months')::interval;
  end if;
  return NEW;
end $$;

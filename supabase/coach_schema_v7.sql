-- Adds the public profile picture URL for coach listings.
-- Apply after coach_schema_v6.sql.

alter table public.coach_profiles
  add column if not exists avatar_url text;

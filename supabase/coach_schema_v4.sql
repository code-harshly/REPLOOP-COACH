-- ═══════════════════════════════════════════════════════════════════
-- REPLOOP coach schema v4: pairing-request details.
--
-- Lets the client attach contact info, goals, and a short message to its
-- pairing request so the coach sees them BEFORE accepting. Short message
-- reuses request_message (v2); this migration adds the name, WhatsApp
-- contact, and free-text goals the request form collects.
--
-- No RLS changes: the client writes these on its own link row (member
-- insert path, unchanged) and the coach already selects its own links.
-- coach_clients already has replica identity full + publication (v2 §7),
-- so the new columns stream over realtime with no further SQL.
-- Apply after coach_schema_v3.sql.
-- ═══════════════════════════════════════════════════════════════════

alter table public.coach_clients
  add column if not exists request_name text check (char_length(request_name) between 1 and 100);

alter table public.coach_clients
  add column if not exists request_contact text check (char_length(request_contact) between 1 and 200);

alter table public.coach_clients
  add column if not exists request_goals text check (char_length(request_goals) between 1 and 500);

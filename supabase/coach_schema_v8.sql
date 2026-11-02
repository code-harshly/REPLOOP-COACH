-- Consent-gated client data processing for the Coach AI assistant.
-- Apply after coach_schema_v7.sql in the shared Supabase project.

alter table public.coach_clients
  add column if not exists ai_data_processing_consent_at timestamptz;

-- Body measurements live in sync_records. Allow coaches to read them only
-- when the client has enabled body sharing and the link remains active.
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
          or ('body' = any (cc.sharing_scope)
            and sync_records.entity = 'bodyMeasurement')
        )
    )
  );

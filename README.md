# REPLOOP Coach — Coach-side companion app

Uber-driver model: a **separate app and Play Store listing** (`com.reploop.coach`)
that shares one Supabase backend with the REPLOOP client app
(`com.reploop.fitness`). Coaches sign up, build their profile, pair with
clients via invite code, then program training, set nutrition targets and
chat — all against the same `sync_records` ledger the client app syncs to.
The Coach also includes a separate, client-scoped AI conversation backed by
the existing CLIENTS API server and `GEMINI_API_KEY`; it only sends records
when the client has explicitly enabled Coach AI in My Coach sharing settings.

## Brand contract

Same brand, same feel: `src/theme/tokens.tsx` (dark-first monochrome),
`src/theme/spacing.ts`, and `src/components/ui/*` are verbatim copies of the
client app's design system. Do not invent new visual language here — new
components must be built from these tokens.

## Running the app

```bash
npm install
cp .env.example .env   # same Supabase project as the client app
# Set EXPO_PUBLIC_API_URL to the existing hosted CLIENTS API server
npm run expo:start
```

## Quality gates

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # eslint
npm test            # jest
```

## Project layout (grows with the build)

```
app/            Expo Router entry — tab shell (home / workout / diet / chat)
src/features/   Screens per tab + auth + chat
src/components/ Design system (copied from client app) + nav
src/db/         coachDb.ts — multi-client offline cache (per-client cursors)
src/sync/       Sync engine parameterized by client user_id
src/lib/        Pure helpers (copied from client app)
src/data/       Exercise library + food database (copied from client app)
supabase/       coach_schema.sql — coach_profiles, coach_clients, messages + RLS
```

Apply `coach_schema_v8.sql` after v7 to add client-controlled AI-processing
consent and body-measurement read access for scoped Coach AI. The app/API
require this migration for AI chat. For public profile pictures, apply
`coach_schema_v7.sql` after v6 and run
`CLIENTS/supabase/profile_pictures.sql` after both the client and coach schemas
have been applied in the shared Supabase project.

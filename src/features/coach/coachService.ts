import { ensureSupabaseSession } from '../auth/authService';
import type { CoachProfile, CoachClientLink, CoachReview, CoachStats, User } from '../../types';

export interface CoachProfileInput {
  name: string;
  avatarUrl?: string | null;
  gym: string;
  specialties: string[];
  bio: string;
  description: string;
}

export const COACH_DESCRIPTION_MAX_LENGTH = 500;

export const cleanDescription = (value: string | undefined | null): string =>
  (value ?? '').trim().slice(0, COACH_DESCRIPTION_MAX_LENGTH);

function toCoachProfile(row: any): CoachProfile {
  return {
    id: row.id,
    name: row.name ?? '',
    avatarUrl: row.avatar_url ?? null,
    gym: row.gym ?? '',
    specialties: Array.isArray(row.specialties) ? row.specialties : [],
    bio: row.bio ?? '',
    description: row.description ?? '',
    inviteCode: row.invite_code ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Fetch the signed-in coach's own profile row. Null = onboarding needed. */
export async function getCoachProfile(): Promise<CoachProfile | null> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) return null;
  const { data, error } = await (ctx.client as any)
    .from('coach_profiles')
    .select('*')
    .eq('id', ctx.userId)
    .maybeSingle();
  if (error || !data) return null;
  return toCoachProfile(data);
}

/**
 * Preflight: verify the coach backend migration has been applied.
 * Returns null when healthy, otherwise a human-readable diagnosis.
 * Auth working + this failing almost always means the coach migrations
 * (coach_schema.sql through coach_schema_v8.sql) were never run in the
 * Supabase SQL Editor.
 */
export async function checkCoachBackend(): Promise<string | null> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) return 'Not signed in. Please sign in again.';
  const { error } = await (ctx.client as any)
    .from('coach_profiles')
    .select('id', { count: 'exact', head: true });
  if (!error) return null;
  const msg = String(error.message || error);
  if (/relation .* does not exist|Could not find the table|schema cache/i.test(msg)) {
    return 'Coach backend tables are missing. Run COACH/supabase/coach_schema.sql through coach_schema_v8.sql in order in your Supabase project SQL Editor (after the client schema), then run CLIENTS/supabase/profile_pictures.sql, then retry.';
  }
  if (/row-level security|permission denied|not authorized|JWT/i.test(msg)) {
    return 'Cloud blocked the request (RLS/policy). Re-run COACH/supabase/coach_schema.sql so the coach policies are applied, then retry.';
  }
  if (/Failed to fetch|Network request failed/i.test(msg)) {
    return 'Network error reaching Supabase. Check your connection and retry.';
  }
  return `Cloud error: ${msg}`;
}

/**
 * Create the coach profile. The invite_code is generated server-side
 * (6-char default) — the returned row carries the coach's pairing code.
 */
export async function createCoachProfile(input: CoachProfileInput): Promise<CoachProfile> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const now = new Date().toISOString();
  const { data, error } = await (ctx.client as any)
    .from('coach_profiles')
    .insert({
      id: ctx.userId,
      name: input.name.trim(),
      gym: input.gym.trim(),
      specialties: input.specialties,
      bio: input.bio.trim(),
      description: cleanDescription(input.description),
      updated_at: now,
    })
    .select('*')
    .single();
  if (error || !data) throw new Error(error?.message || 'CREATE_FAILED');
  return toCoachProfile(data);
}

/** Update own listing (name, gym, specialties, bio, description — never the invite code). */
export async function updateCoachProfile(patch: Partial<CoachProfileInput>): Promise<CoachProfile> {  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const row: Record<string, any> = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) row.name = patch.name.trim();
  if (patch.avatarUrl !== undefined) row.avatar_url = patch.avatarUrl;
  if (patch.gym !== undefined) row.gym = patch.gym.trim();
  if (patch.specialties !== undefined) row.specialties = patch.specialties;
  if (patch.bio !== undefined) row.bio = patch.bio.trim();
  if (patch.description !== undefined) row.description = cleanDescription(patch.description);
  const { data, error } = await (ctx.client as any)
    .from('coach_profiles')
    .update(row)
    .eq('id', ctx.userId)
    .select('*')
    .single();
  if (error || !data) throw new Error(error?.message || 'UPDATE_FAILED');
  return toCoachProfile(data);
}

// ── Pairing (coach_clients) ─────────────────────────────────────

function toLink(row: any): CoachClientLink {
  return {
    coachId: row.coach_id,
    clientId: row.client_id,
    status: row.status,
    invitedBy: row.invited_by,
    sharingScope: Array.isArray(row.sharing_scope) ? row.sharing_scope : [],
    aiDataProcessing: row.ai_data_processing_consent_at != null,
    requestMessage: row.request_message ?? null,
    requestName: row.request_name ?? null,
    requestContact: row.request_contact ?? null,
    requestGoals: row.request_goals ?? null,
    programMonths: typeof row.program_months === 'number' ? row.program_months : null,
    activatedAt: row.activated_at ?? null,
    expiresAt: row.expires_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** All pairings this coach belongs to (pending requests + active + revoked). */
export async function fetchLinks(): Promise<CoachClientLink[]> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const { data, error } = await (ctx.client as any)
    .from('coach_clients')
    .select('*')
    .eq('coach_id', ctx.userId)
    .order('updated_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []).map(toLink);
}

/** Coach-chosen program length, clamped to the v5 column range (1–36 months). */
export function clampProgramMonths(months: number): number {
  if (!Number.isFinite(months)) return 3;
  return Math.min(36, Math.max(1, Math.round(months)));
}

/**
 * Accept a pending request (pending -> active) with the coach-chosen
 * duration. Starts the program clock; the v5 trigger derives expires_at
 * from program_months. An optional reply is posted into the 1:1 thread
 * AFTER the accept (the send policy needs an active link) — a reply
 * failure never fails the accept itself.
 */
export async function acceptLink(clientId: string, months: number = 3, reply?: string): Promise<void> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const now = new Date().toISOString();
  const { error } = await (ctx.client as any)
    .from('coach_clients')
    .update({ status: 'active', activated_at: now, program_months: clampProgramMonths(months), updated_at: now })
    .eq('coach_id', ctx.userId)
    .eq('client_id', clientId)
    .eq('status', 'pending');
  if (error) throw new Error(error.message);
  const text = (reply || '').trim().slice(0, 2000);
  if (!text) return;
  try {
    const { error: msgError } = await (ctx.client as any).from('messages').insert({
      coach_id: ctx.userId,
      client_id: clientId,
      sender_id: ctx.userId,
      body: text,
    });
    if (msgError) console.warn('[coach-pairs] accept reply not posted:', msgError.message);
  } catch (e: any) {
    console.warn('[coach-pairs] accept reply not posted:', e?.message || e);
  }
}

/**
 * Renew an expired program (coach-only direct action). Rewriting
 * activated_at makes the v5 trigger re-derive expires_at from the stored
 * program_months, so renewals keep the originally chosen duration.
 * Only expired links can be renewed — revoked stays terminal until the
 * client sends a fresh request.
 */
export async function renewLink(clientId: string): Promise<void> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const now = new Date().toISOString();
  const { error } = await (ctx.client as any)
    .from('coach_clients')
    .update({ status: 'active', activated_at: now, updated_at: now })
    .eq('coach_id', ctx.userId)
    .eq('client_id', clientId)
    .eq('status', 'expired');
  if (error) throw new Error(error.message);
}

/** Revoke a pairing (either direction ends at the same terminal state). */
export async function revokeLink(clientId: string): Promise<void> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const { error } = await (ctx.client as any)
    .from('coach_clients')
    .update({ status: 'revoked', updated_at: new Date().toISOString() })
    .eq('coach_id', ctx.userId)
    .eq('client_id', clientId);
  if (error) throw new Error(error.message);
}

/**
 * Live subscription for my pair rows (INSERT/UPDATE/DELETE) so the inbox
 * refreshes the moment a client connects, renews, or revokes. Requires
 * section 7 of coach_schema_v2.sql (realtime publication); failures are
 * swallowed because pull-to-refresh remains the fallback.
 */
export function subscribePairChanges(onChange: () => void): () => void {
  let channel: any = null;
  let cancelled = false;
  void (async () => {
    try {
      const ctx = await ensureSupabaseSession();
      if (!ctx || cancelled) return;
      const client: any = ctx.client;
      channel = client
        .channel('coach-pairs')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'coach_clients', filter: `coach_id=eq.${ctx.userId}` },
          () => onChange()
        )
        .subscribe();
    } catch { /* realtime unavailable — manual refresh covers it */ }
  })();
  return () => {
    cancelled = true;
    try {
      channel?.unsubscribe?.();
    } catch { /* ignore */ }
  };
}

/** My public aggregates (rating, reviews, followers, clients, success). */
export async function fetchMyStats(): Promise<CoachStats | null> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const { data, error } = await (ctx.client as any).rpc('get_coach_stats', {
    p_coach_id: ctx.userId,
  });
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;
  return {
    avgRating: row.avg_rating ?? null,
    reviewCount: Number(row.review_count ?? 0),
    followerCount: Number(row.follower_count ?? 0),
    activeClientCount: Number(row.active_client_count ?? 0),
    successRate: row.success_rate ?? null,
  };
}

export interface FollowerRow {
  clientId: string;
  createdAt: string;
}

const FOLLOWERS_CACHE_TTL_MS = 5 * 60 * 1000;
const followersCache = new Map<string, { rows: FollowerRow[]; cachedAt: number }>();
const followersRequests = new Map<string, Promise<FollowerRow[]>>();

/** Who follows me (ids + dates only — follower names stay private). */
export async function fetchMyFollowers(options: { force?: boolean } = {}): Promise<FollowerRow[]> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const cached = followersCache.get(ctx.userId);
  if (!options.force && cached && Date.now() - cached.cachedAt < FOLLOWERS_CACHE_TTL_MS) {
    return cached.rows;
  }
  const inFlight = followersRequests.get(ctx.userId);
  if (inFlight) return inFlight;

  const request = (async () => {
    const { data, error } = await (ctx.client as any)
      .from('coach_followers')
      .select('client_id,created_at')
      .eq('coach_id', ctx.userId)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    const rows = (data || []).map((r: any) => ({ clientId: r.client_id, createdAt: r.created_at }));
    followersCache.set(ctx.userId, { rows, cachedAt: Date.now() });
    return rows;
  })();
  followersRequests.set(ctx.userId, request);
  try {
    return await request;
  } finally {
    if (followersRequests.get(ctx.userId) === request) {
      followersRequests.delete(ctx.userId);
    }
  }
}

/** Reviews left on me (newest first). */
export async function fetchMyReviews(): Promise<CoachReview[]> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const { data, error } = await (ctx.client as any)
    .from('coach_reviews')
    .select('*')
    .eq('coach_id', ctx.userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return (data || []).map((r: any) => ({
    id: r.id,
    coachId: r.coach_id,
    clientId: r.client_id,
    rating: r.rating,
    body: r.body ?? '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

/** Read linked clients' profile rows (name + body metrics for programming). */
export async function fetchClientProfiles(clientIds: string[]): Promise<User[]> {
  if (clientIds.length === 0) return [];
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const { data, error } = await (ctx.client as any)
    .from('profiles')
    .select('*')
    .in('id', clientIds);
  if (error) throw new Error(error.message);
  // profiles table is the cloud mirror (snake_case); map to local User shape.
  return (data || []).map((r: any) => ({
    id: r.id,
    email: r.email ?? '',
    name: r.name ?? '',
    avatarUrl: r.avatar_url ?? null,
    dob: r.dob ?? '2000-01-01',
    sex: r.sex ?? 'male',
    heightCm: Number(r.height_cm ?? 0),
    weightKg: Number(r.weight_kg ?? 0),
    unitPrefs: { weight: 'kg', height: 'cm', water: 'ml' },
    createdAt: r.created_at,
    updatedAt: r.updated_at ?? r.created_at,
  } as User));
}

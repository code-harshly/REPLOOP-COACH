import { ensureSupabaseSession } from '../auth/authService';
import { safeStorage } from '../../storage/storageAdapter';
import { generateId } from '../../db/localDb';
import { coachDb } from '../../db/coachDb';
import type { ChatMessage, CoachUpdateMeta, DietProfile, Recipe, WorkoutTemplate } from '../../types';

export interface ChatThread {
  clientId: string;
  lastMessage: ChatMessage | null;
  unreadCount: number;
}

function toMessage(row: any): ChatMessage {
  return {
    id: row.id,
    coachId: row.coach_id,
    clientId: row.client_id,
    senderId: row.sender_id,
    body: row.body,
    createdAt: row.created_at,
    readAt: row.read_at ?? null,
    kind: row.kind === 'system' ? 'system' : 'text',
    meta: row.meta ?? null,
  };
}

function matchesOptimisticMessage(optimistic: ChatMessage, saved: ChatMessage): boolean {
  if (!optimistic.id.startsWith('temp_')) return false;
  if (optimistic.senderId !== saved.senderId || optimistic.body !== saved.body || optimistic.kind !== saved.kind) {
    return false;
  }
  const optimisticAt = Date.parse(optimistic.createdAt);
  const savedAt = Date.parse(saved.createdAt);
  return Number.isFinite(optimisticAt) && Number.isFinite(savedAt) &&
    Math.abs(optimisticAt - savedAt) <= 2 * 60 * 1000;
}

/** Replace an optimistic message with its server row, or append a new message. */
export function upsertThreadMessage(messages: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  const existingIndex = messages.findIndex((message) => message.id === incoming.id);
  if (existingIndex >= 0) {
    return messages.map((message, index) => index === existingIndex ? incoming : message);
  }
  const optimisticIndex = messages.findIndex((message) => matchesOptimisticMessage(message, incoming));
  if (optimisticIndex >= 0) {
    return messages.map((message, index) => index === optimisticIndex ? incoming : message);
  }
  return [...messages, incoming];
}

/** Keep in-flight optimistic sends while applying an authoritative server refresh. */
export function mergeThreadMessages(
  current: ChatMessage[],
  fetched: ChatMessage[]
): ChatMessage[] {
  let merged = fetched;
  for (const message of current) {
    if (!message.id.startsWith('temp_')) continue;
    if (merged.some((saved) => matchesOptimisticMessage(message, saved))) continue;
    merged = upsertThreadMessage(merged, message);
  }
  return merged;
}

/**
 * Pure grouping: latest message + unread count per client.
 * Unread = from the client (not me) and never marked read.
 */
export function groupThreads(messages: ChatMessage[], myId: string): ChatThread[] {
  const byClient = new Map<string, ChatMessage[]>();
  for (const m of messages) {
    const list = byClient.get(m.clientId) ?? [];
    list.push(m);
    byClient.set(m.clientId, list);
  }
  const threads: ChatThread[] = [];
  for (const [clientId, list] of byClient) {
    list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    threads.push({
      clientId,
      lastMessage: list[0] ?? null,
      unreadCount: list.filter((m) => m.senderId !== myId && !m.readAt).length,
    });
  }
  threads.sort((a, b) =>
    (a.lastMessage?.createdAt || '') < (b.lastMessage?.createdAt || '') ? 1 : -1
  );
  return threads;
}

/** All messages across my threads (newest first). RLS scopes to my pairs. */
export async function fetchAllMessages(limit = 300): Promise<{ messages: ChatMessage[]; myId: string }> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const { data, error } = await (ctx.client as any)
    .from('messages')
    .select('*')
    .eq('coach_id', ctx.userId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return { messages: (data || []).map(toMessage), myId: ctx.userId };
}

/** One thread, oldest first for rendering. */
export async function fetchThread(clientId: string, limit = 200): Promise<{ messages: ChatMessage[]; myId: string }> {  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const { data, error } = await (ctx.client as any)
    .from('messages')
    .select('*')
    .eq('coach_id', ctx.userId)
    .eq('client_id', clientId)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return { messages: (data || []).map(toMessage), myId: ctx.userId };
}

// ── Thread + threads-list snapshot cache ────────────────────────
// Chat screens unmount on every close, so without this each open replays
// the empty → fetch → paint cycle. Snapshots paint instantly (memory, then
// disk for cold starts) while the network refresh runs silently behind.
// Keys embed the owning coach id and payloads are validated on read — one
// coach's chats never leak into another's.

export interface ThreadSnapshot {
  userId: string;
  clientId: string;
  messages: ChatMessage[];
  myId: string;
  at: number;
}

export interface ThreadsSnapshot {
  userId: string;
  messages: ChatMessage[];
  myId: string;
  at: number;
}

const MAX_CACHED_MESSAGES = 200;

const threadSnapshots = new Map<string, ThreadSnapshot>();
let threadsSnapshot: ThreadsSnapshot | null = null;

function snapshotUserId(): string | null {
  return coachDb.getCoachId();
}

function threadSnapshotKey(userId: string, clientId: string): string {
  return `reploop_coach_chat:${userId}:${clientId}`;
}

function threadsSnapshotKey(userId: string): string {
  return `reploop_coach_threads:${userId}`;
}

/** Instant (memory-only) read for useState seeding. Null on miss. */
export function readThreadSnapshot(clientId: string): ThreadSnapshot | null {
  const uid = snapshotUserId();
  if (!uid) return null;
  return threadSnapshots.get(threadSnapshotKey(uid, clientId)) ?? null;
}

/** Fire-and-forget: memory + disk. Never throws. */
export function writeThreadSnapshot(clientId: string, messages: ChatMessage[], myId: string): void {
  const uid = snapshotUserId();
  if (!uid) return;
  const snap: ThreadSnapshot = {
    userId: uid,
    clientId,
    messages: messages.slice(-MAX_CACHED_MESSAGES),
    myId,
    at: Date.now(),
  };
  threadSnapshots.set(threadSnapshotKey(uid, clientId), snap);
  void safeStorage.setItem(threadSnapshotKey(uid, clientId), JSON.stringify(snap)).catch(() => {});
}

/** Disk read for cold starts (fills the memory map too). Null on any miss. */
export async function hydrateThreadSnapshot(clientId: string): Promise<ThreadSnapshot | null> {
  const uid = snapshotUserId();
  if (!uid) return null;
  const key = threadSnapshotKey(uid, clientId);
  const hit = threadSnapshots.get(key);
  if (hit) return hit;
  try {
    const raw = await safeStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ThreadSnapshot;
    if (!parsed || parsed.userId !== uid || parsed.clientId !== clientId || !Array.isArray(parsed.messages)) {
      return null;
    }
    threadSnapshots.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

/** Instant (memory-only) read of the last fetchAllMessages payload. */
export function readThreadsSnapshot(): ThreadsSnapshot | null {
  const uid = snapshotUserId();
  if (!uid || !threadsSnapshot || threadsSnapshot.userId !== uid) return null;
  return threadsSnapshot;
}

/** Fire-and-forget: memory + disk. Never throws. */
export function writeThreadsSnapshot(messages: ChatMessage[], myId: string): void {
  const uid = snapshotUserId();
  if (!uid) return;
  const snap: ThreadsSnapshot = {
    userId: uid,
    messages: messages.slice(-300),
    myId,
    at: Date.now(),
  };
  threadsSnapshot = snap;
  void safeStorage.setItem(threadsSnapshotKey(uid), JSON.stringify(snap)).catch(() => {});
}

/** Disk read for cold starts (fills memory too). Null on any miss. */
export async function hydrateThreadsSnapshot(): Promise<ThreadsSnapshot | null> {
  const uid = snapshotUserId();
  if (!uid) return null;
  if (threadsSnapshot && threadsSnapshot.userId === uid) return threadsSnapshot;
  try {
    const raw = await safeStorage.getItem(threadsSnapshotKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ThreadsSnapshot;
    if (!parsed || parsed.userId !== uid || !Array.isArray(parsed.messages)) return null;
    threadsSnapshot = parsed;
    return parsed;
  } catch {
    return null;
  }
}

export function clearChatSnapshots(): void {
  threadSnapshots.clear();
  threadsSnapshot = null;
}

export async function clearChatDataForCoach(coachId: string): Promise<void> {
  clearChatSnapshots();
  const threadPrefix = `reploop_coach_chat:${coachId}:`;
  const threadsKey = threadsSnapshotKey(coachId);
  const outboxKey = outboxKeyFor(coachId);
  const keys = await safeStorage.getAllKeys();
  await Promise.all(
    keys
      .filter((key) => key.startsWith(threadPrefix) || key === threadsKey || key === outboxKey)
      .map((key) => safeStorage.removeItem(key))
  );
}

/** Mark everything the client sent as read. */
export async function markThreadRead(clientId: string): Promise<void> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const { error } = await (ctx.client as any)
    .from('messages')
    .update({ read_at: new Date().toISOString() })
    .eq('coach_id', ctx.userId)
    .eq('client_id', clientId)
    .neq('sender_id', ctx.userId)
    .is('read_at', null);
  if (error) throw new Error(error.message);
}

/** Unread counts per client (for Home dots + tab badge). */
export async function fetchUnreadMap(): Promise<Record<string, number>> {
  try {
    const { messages, myId } = await fetchAllMessages();
    const map: Record<string, number> = {};
    for (const t of groupThreads(messages, myId)) {
      if (t.unreadCount > 0) map[t.clientId] = t.unreadCount;
    }
    return map;
  } catch {
    return {};
  }
}

// ── Offline outbox (messages are NOT sync_records rows) ────────────

export interface PendingMessage {
  id: string;
  clientId: string;
  body: string;
  createdAt: string;
}

const outboxKeyFor = (coachId: string) => `reploop_coach_chat_outbox:${coachId}`;

async function readOutbox(coachId: string): Promise<PendingMessage[]> {
  try {
    const raw = await safeStorage.getItem(outboxKeyFor(coachId));
    return raw ? (JSON.parse(raw) as PendingMessage[]) : [];
  } catch {
    return [];
  }
}

async function writeOutbox(coachId: string, items: PendingMessage[]): Promise<void> {
  try {
    await safeStorage.setItem(outboxKeyFor(coachId), JSON.stringify(items));
  } catch { /* ignore */ }
}

/**
 * Send a message. Online → straight insert. Offline/failed → queued in the
 * per-coach outbox and retried by flushOutbox() (app foreground, Chat open,
 * pull-to-refresh). Returns 'sent' or 'queued'.
 */
export async function sendMessage(clientId: string, body: string): Promise<'sent' | 'queued'> {
  const text = body.trim();
  if (!text) throw new Error('EMPTY');
  const ctx = await ensureSupabaseSession();
  if (!ctx) throw new Error('NO_SESSION');
  const { error } = await (ctx.client as any).from('messages').insert({
    coach_id: ctx.userId,
    client_id: clientId,
    sender_id: ctx.userId,
    body: text.slice(0, 2000),
  });
  if (!error) {
    await flushOutbox();
    return 'sent';
  }
  const pending: PendingMessage = {
    id: `pending_${generateId()}`,
    clientId,
    body: text.slice(0, 2000),
    createdAt: new Date().toISOString(),
  };
  const items = await readOutbox(ctx.userId);
  items.push(pending);
  await writeOutbox(ctx.userId, items);
  return 'queued';
}

export async function getPendingMessages(): Promise<PendingMessage[]> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) return [];
  return readOutbox(ctx.userId);
}

/** Retry every queued message, oldest first. Returns remaining count. */
export async function flushOutbox(): Promise<number> {
  const ctx = await ensureSupabaseSession();
  if (!ctx) return 0;
  const items = await readOutbox(ctx.userId);
  if (items.length === 0) return 0;
  const remaining: PendingMessage[] = [];
  for (const item of items) {
    try {
      const { error } = await (ctx.client as any).from('messages').insert({
        coach_id: ctx.userId,
        client_id: item.clientId,
        sender_id: ctx.userId,
        body: item.body,
      });
      if (error) remaining.push(item);
    } catch {
      remaining.push(item);
    }
  }
  await writeOutbox(ctx.userId, remaining);
  return remaining.length;
}

/** Live subscription for my threads (INSERT only). Caller unsubscribes. */
export function subscribeMyMessages(onInsert: (message: ChatMessage) => void): () => void {
  let channel: any = null;
  let cancelled = false;
  void (async () => {
    try {
      const ctx = await ensureSupabaseSession();
      if (!ctx || cancelled) return;
      const client: any = ctx.client;
      channel = client
        .channel('coach-messages')
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'messages', filter: `coach_id=eq.${ctx.userId}` },
          (payload: any) => {
            if (payload?.new) onInsert(toMessage(payload.new));
          }
        )
        .subscribe();
    } catch { /* realtime unavailable — polling covers it */ }
  })();
  return () => {
    cancelled = true;
    try {
      channel?.unsubscribe?.();
    } catch { /* ignore */ }
  };
}

// ── Coach-update system messages ─────────────────────────────
// When the coach assigns a template, shares a meal, or sets macro targets,
// post a structured card into the 1:1 thread so the client sees
// "your coach updated X" with a View button. The snapshot is frozen into
// messages.meta, so the card renders even if the content is edited or
// deleted later. Best-effort: failures only log — the content itself still
// syncs through the regular outbox path.

export type CoachUpdateKind = 'template' | 'recipe' | 'macros';

export interface CoachUpdateSnapshot {
  title: string;
  action: 'added' | 'updated';
  lines: string[];
  changes?: { label: string; before: string; after: string }[];
  refId?: string;
}

/** Rapid successive saves rewrite the pending card instead of spamming. */
export const COACH_UPDATE_COALESCE_MS = 10 * 60 * 1000;

const MAX_SNAPSHOT_LINES = 8;

export function coachUpdateHeadline(updateKind: CoachUpdateKind, snapshot: CoachUpdateSnapshot): string {
  switch (updateKind) {
    case 'template':
      return snapshot.action === 'updated'
        ? `Your coach updated your template: ${snapshot.title}`
        : `Your coach added a new template: ${snapshot.title}`;
    case 'recipe':
      return snapshot.action === 'updated'
        ? `Your coach updated your meal: ${snapshot.title}`
        : `Your coach added a new meal: ${snapshot.title}`;
    case 'macros':
      return 'Your coach updated your macros';
  }
}

function toStoredMeta(updateKind: CoachUpdateKind, snapshot: CoachUpdateSnapshot): CoachUpdateMeta {
  return {
    updateKind,
    action: snapshot.action,
    title: snapshot.title.slice(0, 120),
    lines: snapshot.lines.slice(0, MAX_SNAPSHOT_LINES).map((l) => l.slice(0, 200)),
    ...(snapshot.changes ? { changes: snapshot.changes.slice(0, 8) } : null),
    ...(snapshot.refId ? { refId: snapshot.refId } : null),
  };
}

/** Pure coalescing rule, tested directly: rewrite only my own recent unread card of the same kind. */
export function shouldCoalesceUpdate(
  latest: { kind: string; senderId: string; readAt?: string | null; createdAt: string; meta?: any } | null | undefined,
  myId: string,
  updateKind: CoachUpdateKind,
  nowMs: number = Date.now()
): boolean {
  if (!latest) return false;
  if (latest.kind !== 'system') return false;
  if (latest.senderId !== myId) return false;
  if (latest.readAt) return false;
  if (latest.meta?.updateKind !== updateKind) return false;
  const ageMs = nowMs - new Date(latest.createdAt).getTime();
  if (!Number.isFinite(ageMs) || ageMs < 0) return false;
  return ageMs < COACH_UPDATE_COALESCE_MS;
}

/** Snapshot for an assigned template. exerciseName resolves ids to names. */
export function buildTemplateSnapshot(
  tmpl: WorkoutTemplate,
  exerciseName?: (exerciseId: string) => string | undefined,
  action: 'added' | 'updated' = 'added'
): CoachUpdateSnapshot {
  const exercises = tmpl.exercises || [];
  const lines = exercises.slice(0, MAX_SNAPSHOT_LINES).map((te) => {
    const name = exerciseName?.(te.exerciseId) || 'Exercise';
    const scheme: string[] = [];
    if (te.plannedSets) scheme.push(`${te.plannedSets}×${te.plannedReps ?? '–'}`);
    if (te.plannedWeightKg) scheme.push(`${te.plannedWeightKg}kg`);
    return scheme.length > 0 ? `${name} — ${scheme.join(' · ')}` : name;
  });
  const extra = exercises.length - lines.length;
  if (extra > 0) lines.push(`+${extra} more exercise${extra === 1 ? '' : 's'}`);
  return { title: tmpl.name, action, lines };
}

/** Snapshot for a shared meal. isUpdate = the client already had this meal by name. */
export function buildRecipeSnapshot(recipe: Recipe, isUpdate: boolean): CoachUpdateSnapshot {
  const items = recipe.items || [];
  const lines = items.slice(0, MAX_SNAPSHOT_LINES).map(
    (it) => `${it.foodName} · ${it.grams}g`
  );
  const extra = items.length - lines.length;
  if (extra > 0) lines.push(`+${extra} more item${extra === 1 ? '' : 's'}`);
  lines.push(`${Math.round(recipe.totalKcal)} kcal · P ${Math.round(recipe.totalProteinG)}g · C ${Math.round(recipe.totalCarbsG)}g · F ${Math.round(recipe.totalFatG)}g`);
  return { title: recipe.name, action: isUpdate ? 'updated' : 'added', lines };
}

const fmtMacro = (v: number | null | undefined, unit: string): string =>
  v == null ? '—' : `${Math.round(v)}${unit}`;

/** Snapshot for a macro-target edit, with before → after rows. */
export function buildMacroSnapshot(
  before: Pick<DietProfile, 'calorieTarget' | 'proteinG' | 'carbsG' | 'fatG'> | null,
  after: { calorieTarget: number; proteinG: number; carbsG: number; fatG: number }
): CoachUpdateSnapshot {
  return {
    title: 'Daily macros',
    action: 'updated',
    lines: [],
    changes: [
      { label: 'Calories', before: fmtMacro(before?.calorieTarget, ''), after: `${Math.round(after.calorieTarget)}` },
      { label: 'Protein', before: fmtMacro(before?.proteinG, 'g'), after: `${Math.round(after.proteinG)}g` },
      { label: 'Carbs', before: fmtMacro(before?.carbsG, 'g'), after: `${Math.round(after.carbsG)}g` },
      { label: 'Fat', before: fmtMacro(before?.fatG, 'g'), after: `${Math.round(after.fatG)}g` },
    ],
  };
}

/** Delivery outcome for coach-update cards (surfaced in logs, never thrown). */
export type CoachUpdateDelivery = 'sent' | 'coalesced' | 'failed';

/** True when an error means messages.kind/meta columns are unknown (migration or schema cache). */
function isMissingUpdateColumns(error: any): boolean {
  const msg = error?.message || String(error || '');
  return /column .* does not exist|not.*in.*schema cache|could not find .* column/i.test(msg);
}

/**
 * Post (or coalesce) a coach-update card into the client's thread.
 * Never throws — content sync is independent of this message. When the v3
 * columns are unavailable, falls back to a plain text row so the client
 * still sees the headline on any app version.
 */
export async function notifyClientOfUpdate(
  clientId: string,
  updateKind: CoachUpdateKind,
  snapshot: CoachUpdateSnapshot
): Promise<CoachUpdateDelivery> {
  let ctx: Awaited<ReturnType<typeof ensureSupabaseSession>>;
  try {
    ctx = await ensureSupabaseSession();
  } catch (e: any) {
    console.warn('[coach-updates] skipped, no session:', e?.message || e);
    return 'failed';
  }
  if (!ctx) {
    console.warn('[coach-updates] skipped, no session');
    return 'failed';
  }
  try {
    const client: any = ctx.client;
    const body = coachUpdateHeadline(updateKind, snapshot).slice(0, 2000);
    const meta = toStoredMeta(updateKind, snapshot);
    const { data } = await client
      .from('messages')
      .select('*')
      .eq('coach_id', ctx.userId)
      .eq('client_id', clientId)
      .order('created_at', { ascending: false })
      .limit(1);
    const latest = (data || [])[0];
    if (latest && shouldCoalesceUpdate(toMessage(latest), ctx.userId, updateKind)) {
      const { error } = await client
        .from('messages')
        .update({ body, meta })
        .eq('id', latest.id);
      if (!error) return 'coalesced';
      console.warn('[coach-updates] coalesce update failed:', error.message);
    }
    const { error } = await client.from('messages').insert({
      coach_id: ctx.userId,
      client_id: clientId,
      sender_id: ctx.userId,
      body,
      kind: 'system',
      meta,
    });
    if (!error) return 'sent';
    if (isMissingUpdateColumns(error)) {
      console.warn('[coach-updates] kind/meta columns missing — run coach_schema_v3.sql and wait for schema-cache reload; posting text fallback');
      const { error: fallbackError } = await client.from('messages').insert({
        coach_id: ctx.userId,
        client_id: clientId,
        sender_id: ctx.userId,
        body,
      });
      return fallbackError ? 'failed' : 'sent';
    }
    console.warn('[coach-updates] message not posted:', error.message);
    return 'failed';
  } catch (e: any) {
    console.warn('[coach-updates] message not posted:', e?.message || e);
    return 'failed';
  }
}

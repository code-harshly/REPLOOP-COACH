import { AppState } from 'react-native';
import {
  User,
  WorkoutTemplate,
  WorkoutSession,
  LoggedSet,
  DietProfile,
  DietPreset,
  CustomFood,
  Recipe,
  FoodLog,
  WaterLog,
  BodyMeasurement,
  SyncMutation,
  CoachClientLink,
  CoachProfile,
  isLinkLive,
} from '../types';
import { safeStorage } from '../storage/storageAdapter';
import { generateId } from './localDb';

/**
 * Per-client cached copy of one athlete's synced data.
 * The client app remains the source of truth; this is a coach-side mirror
 * kept convergent by the same LWW + deletes-win rules as localDb.
 */
export interface ClientCache {
  profile: User | null;
  sessions: WorkoutSession[];
  sets: LoggedSet[];
  templates: WorkoutTemplate[];
  dietProfile: DietProfile | null;
  customFoods: CustomFood[];
  recipes: Recipe[];
  foodLogs: FoodLog[];
  waterLogs: WaterLog[];
  measurements: BodyMeasurement[];
  cursor: number;
  lastSyncAt: string | null;
}

interface CoachDbState {
  coachId: string | null;
  /** The coach's own profile (name/gym/bio/invite) — cached so boot never
   * waits on the network. Refreshed in the background after every open. */
  coachProfile: CoachProfile | null;
  links: CoachClientLink[];
  clients: Record<string, ClientCache>;
  outbox: SyncMutation[]; // every mutation carries ownerId (client or self)
  /**
   * Named macro presets (e.g. "Fat Loss 2000"). Device-local: tiny,
   * coach-specific, and not an entity the client app understands — so unlike
   * templates/recipes they are persisted but never synced.
   */
  dietPresets: DietPreset[];
}

const STORAGE_KEY = 'reploop_coach_db_v1';
const PERSIST_DEBOUNCE_MS = 300;

function storageKeyFor(coachId: string | null | undefined): string {
  return coachId ? `${STORAGE_KEY}:${coachId}` : STORAGE_KEY;
}

function emptyClientCache(): ClientCache {
  return {
    profile: null,
    sessions: [],
    sets: [],
    templates: [],
    dietProfile: null,
    customFoods: [],
    recipes: [],
    foodLogs: [],
    waterLogs: [],
    measurements: [],
    cursor: 0,
    lastSyncAt: null,
  };
}

/**
 * Backfill list fields on caches persisted before they existed. Without
 * this, a merge like `cache.measurements.findIndex` throws on an old blob —
 * and applyPullRows swallows per-row errors, so those rows vanish silently
 * (exactly how weight history went missing after the field shipped).
 */
function migrateCache(cache: ClientCache): ClientCache {
  const lists: (keyof Pick<ClientCache, 'sessions' | 'sets' | 'templates' | 'customFoods' | 'recipes' | 'foodLogs' | 'waterLogs' | 'measurements'>)[] = [
    'sessions', 'sets', 'templates', 'customFoods', 'recipes', 'foodLogs', 'waterLogs', 'measurements',
  ];
  for (const key of lists) {
    if (!Array.isArray((cache as any)[key])) (cache as any)[key] = [];
  }
  return cache;
}

class CoachDb {
  private state: CoachDbState = { coachId: null, coachProfile: null, links: [], clients: {}, outbox: [], dietPresets: [] };
  private listeners: Set<() => void> = new Set();
  private initPromise: Promise<void> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private bgSub: { remove: () => void } | null = null;

  // ── lifecycle ────────────────────────────────────────────────
  public init(coachId: string): Promise<void> {
    if (!this.initPromise || this.state.coachId !== coachId) {
      this.initPromise = this.doInit(coachId);
    }
    return this.initPromise;
  }

  private async doInit(coachId: string): Promise<void> {
    try {
      const raw = await safeStorage.getItem(storageKeyFor(coachId));
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CoachDbState>;
        this.state = {
          coachId,
          coachProfile: parsed.coachProfile ?? null,
          links: parsed.links ?? [],
          clients: parsed.clients ?? {},
          outbox: parsed.outbox ?? [],
          dietPresets: parsed.dietPresets ?? [],
        };
      } else {
        this.state = { coachId, links: [], clients: {}, outbox: [], dietPresets: [], coachProfile: null };
      }
    } catch {
      this.state = { coachId, links: [], clients: {}, outbox: [], dietPresets: [], coachProfile: null };
    }
    this.registerBackgroundFlush();
    this.notify();
  }

  private registerBackgroundFlush() {
    try {
      this.bgSub?.remove();
      this.bgSub = AppState.addEventListener('change', (s) => {
        if (s === 'background') void this.flush();
      });
    } catch { /* ignore */ }
  }

  private persist() {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.writeToDisk();
    }, PERSIST_DEBOUNCE_MS);
  }

  private async writeToDisk(): Promise<void> {
    const { coachId } = this.state;
    if (!coachId) return;
    try {
      await safeStorage.setItem(storageKeyFor(coachId), JSON.stringify(this.state));
    } catch { /* ignore — memory state still serves reads */ }
  }

  public async flush(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    await this.writeToDisk();
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private notify() {
    this.listeners.forEach((fn) => fn());
  }

  public async wipe(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    try {
      if (this.state.coachId) await safeStorage.removeItem(storageKeyFor(this.state.coachId));
    } catch { /* ignore */ }
    this.state = { coachId: null, coachProfile: null, links: [], clients: {}, outbox: [], dietPresets: [] };
    this.notify();
  }

  // ── links ────────────────────────────────────────────────────
  public setLinks(links: CoachClientLink[]) {
    this.state.links = links;
    // Drop caches for clients no longer linked (revoked AND expired pairs
    // stay on disk only via tombstones, never as readable data — RLS denies
    // fresh rows either way). The coach's own library cache is preserved.
    const linked = new Set(
      links.filter((l) => isLinkLive(l)).map((l) => l.clientId)
    );
    if (this.state.coachId) linked.add(this.state.coachId);
    for (const id of Object.keys(this.state.clients)) {
      if (!linked.has(id)) delete this.state.clients[id];
    }
    // Keep outbox only for still-linked owners (clients + self).
    this.state.outbox = this.state.outbox.filter((m) => m.ownerId && linked.has(m.ownerId));
    this.persist();
    this.notify();
  }

  public getLinks(): CoachClientLink[] {
    return this.state.links;
  }

  /** The signed-in coach's own id (owner of library rows). */
  public getCoachId(): string | null {
    return this.state.coachId;
  }

  /** Cached own profile (see state comment). Null until ever fetched. */
  public getCoachProfile(): CoachProfile | null {
    return this.state.coachProfile;
  }

  public setCoachProfile(profile: CoachProfile | null): void {
    this.state.coachProfile = profile;
    this.persist();
    this.notify();
  }

  /** Live program ids (active AND unexpired) — the only readable clients. */
  public getActiveClientIds(): string[] {
    return this.state.links.filter((l) => isLinkLive(l)).map((l) => l.clientId);
  }

  // ── per-client cache access ──────────────────────────────────
  private cacheFor(clientId: string): ClientCache {
    let cache = this.state.clients[clientId];
    if (!cache) {
      cache = emptyClientCache();
      this.state.clients[clientId] = cache;
    }
    return migrateCache(cache);
  }

  public setClientProfile(clientId: string, profile: User | null) {
    this.cacheFor(clientId).profile = profile;
    this.persist();
    this.notify();
  }

  public getClientProfile(clientId: string): User | null {
    return this.state.clients[clientId]?.profile ?? null;
  }

  public getSessions(clientId: string): WorkoutSession[] {
    return this.state.clients[clientId]?.sessions ?? [];
  }

  public getSets(clientId: string, sessionId?: string): LoggedSet[] {
    const sets = this.state.clients[clientId]?.sets ?? [];
    return sessionId ? sets.filter((s) => s.sessionId === sessionId) : sets;
  }

  public getTemplates(clientId: string): WorkoutTemplate[] {
    return this.state.clients[clientId]?.templates ?? [];
  }

  public getDietProfile(clientId: string): DietProfile | null {
    return this.state.clients[clientId]?.dietProfile ?? null;
  }

  public getCustomFoods(clientId: string): CustomFood[] {
    return this.state.clients[clientId]?.customFoods ?? [];
  }

  public getRecipes(clientId: string): Recipe[] {
    return this.state.clients[clientId]?.recipes ?? [];
  }

  public getFoodLogs(clientId: string, date?: string): FoodLog[] {
    const logs = this.state.clients[clientId]?.foodLogs ?? [];
    return date ? logs.filter((l) => l.date === date) : logs;
  }

  public getWaterTotal(clientId: string, date: string): number {
    const logs = this.state.clients[clientId]?.waterLogs ?? [];
    return logs.filter((l) => l.date === date && !l.deletedAt)
      .reduce((sum, l) => sum + l.amountMl, 0);
  }

  public getBodyMeasurements(clientId: string): BodyMeasurement[] {
    return (this.state.clients[clientId]?.measurements ?? []).filter((m) => !m.deletedAt);
  }

  public getCursor(clientId: string): number {
    return this.state.clients[clientId]?.cursor ?? 0;
  }

  public setSyncResult(clientId: string, lastSyncAt: string, cursor: number) {
    const cache = this.cacheFor(clientId);
    cache.lastSyncAt = lastSyncAt;
    cache.cursor = cursor;
    this.persist();
  }

  /**
   * Rewind a client's pull cursor so the next sync re-reads everything.
   * Recovery for rows the cursor skipped while they were invisible (e.g.
   * RLS denied them before a migration, then allowed them later — the
   * cursor had already advanced past them). Re-delivered rows re-merge via
   * the same LWW rules, so this is always safe.
   */
  public resetCursor(clientId: string): void {
    const cache = this.cacheFor(clientId);
    cache.cursor = 0;
    this.persist();
    this.notify();
  }

  // ── coach writes (owned by the client, tagged assignedBy) ────
  private coachStamp<T extends { updatedAt: string }>(clientId: string, row: T): T {
    return {
      ...row,
      userId: clientId,
      assignedBy: this.state.coachId,
      updatedAt: new Date().toISOString(),
    } as T;
  }

  private enqueueMutation(ownerId: string, entity: SyncMutation['entity'], entityId: string, op: 'upsert' | 'delete', payload: any) {
    const mutation: SyncMutation = {
      mutationId: generateId(),
      entity,
      entityId,
      op,
      payload,
      createdAt: new Date().toISOString(),
      attempts: 0,
      ownerId,
    };
    this.state.outbox.push(mutation);
    // Bounded by distinct (owner, row): superseded mutations are dead weight.
    const newest = new Map<string, SyncMutation>();
    for (const m of this.state.outbox) newest.set(`${m.ownerId}:${m.entity}:${m.entityId}`, m);
    this.state.outbox = [...newest.values()];
  }

  private commit() {
    this.persist();
    this.notify();
  }

  public upsertTemplate(clientId: string, template: WorkoutTemplate) {
    const cache = this.cacheFor(clientId);
    const row = this.coachStamp(clientId, template);
    const idx = cache.templates.findIndex((t) => t.id === row.id);
    if (idx >= 0) cache.templates[idx] = row;
    else cache.templates.push(row);
    this.enqueueMutation(clientId, 'template', row.id, 'upsert', row);
    this.commit();
  }

  public deleteTemplate(clientId: string, templateId: string) {
    const cache = this.cacheFor(clientId);
    const idx = cache.templates.findIndex((t) => t.id === templateId);
    const now = new Date().toISOString();
    if (idx >= 0) {
      cache.templates[idx] = { ...cache.templates[idx], deletedAt: now, updatedAt: now };
      this.enqueueMutation(clientId, 'template', templateId, 'delete', cache.templates[idx]);
    }
    this.commit();
  }

  public saveDietProfile(clientId: string, profile: DietProfile) {
    const cache = this.cacheFor(clientId);
    const row = this.coachStamp(clientId, profile);
    cache.dietProfile = row;
    this.enqueueMutation(clientId, 'dietProfile', row.id, 'upsert', row);
    this.commit();
  }

  public upsertFoodLog(clientId: string, log: FoodLog) {
    const cache = this.cacheFor(clientId);
    const row = this.coachStamp(clientId, log);
    const idx = cache.foodLogs.findIndex((f) => f.id === row.id);
    if (idx >= 0) cache.foodLogs[idx] = row;
    else cache.foodLogs.push(row);
    this.enqueueMutation(clientId, 'foodLog', row.id, 'upsert', row);
    this.commit();
  }

  public deleteFoodLog(clientId: string, logId: string) {
    const cache = this.cacheFor(clientId);
    const idx = cache.foodLogs.findIndex((f) => f.id === logId);
    const now = new Date().toISOString();
    if (idx >= 0) {
      cache.foodLogs[idx] = { ...cache.foodLogs[idx], deletedAt: now, updatedAt: now };
      this.enqueueMutation(clientId, 'foodLog', logId, 'delete', cache.foodLogs[idx]);
    }
    this.commit();
  }

  public upsertCustomFood(clientId: string, food: CustomFood) {
    const cache = this.cacheFor(clientId);
    const row = this.coachStamp(clientId, food);
    const idx = cache.customFoods.findIndex((f) => f.id === row.id);
    if (idx >= 0) cache.customFoods[idx] = row;
    else cache.customFoods.push(row);
    this.enqueueMutation(clientId, 'customFood', row.id, 'upsert', row);
    this.commit();
  }

  public upsertRecipe(clientId: string, recipe: Recipe) {
    const cache = this.cacheFor(clientId);
    const row = this.coachStamp(clientId, recipe);
    const idx = cache.recipes.findIndex((r) => r.id === row.id);
    if (idx >= 0) cache.recipes[idx] = row;
    else cache.recipes.push(row);
    this.enqueueMutation(clientId, 'recipe', row.id, 'upsert', row);
    this.commit();
  }

  public deleteRecipe(clientId: string, recipeId: string) {
    const cache = this.cacheFor(clientId);
    const idx = cache.recipes.findIndex((r) => r.id === recipeId);
    const now = new Date().toISOString();
    if (idx >= 0) {
      cache.recipes[idx] = { ...cache.recipes[idx], deletedAt: now, updatedAt: now };
      this.enqueueMutation(clientId, 'recipe', recipeId, 'delete', cache.recipes[idx]);
    }
    this.commit();
  }

  public deleteCustomFood(clientId: string, foodId: string) {
    const cache = this.cacheFor(clientId);
    const idx = cache.customFoods.findIndex((f) => f.id === foodId);
    const now = new Date().toISOString();
    if (idx >= 0) {
      cache.customFoods[idx] = { ...cache.customFoods[idx], deletedAt: now, updatedAt: now };
      this.enqueueMutation(clientId, 'customFood', foodId, 'delete', cache.customFoods[idx]);
    }
    this.commit();
  }

  public upsertSession(clientId: string, session: WorkoutSession) {
    const cache = this.cacheFor(clientId);
    const row = this.coachStamp(clientId, session);
    const idx = cache.sessions.findIndex((s) => s.id === row.id);
    if (idx >= 0) cache.sessions[idx] = row;
    else cache.sessions.unshift(row);
    this.enqueueMutation(clientId, 'session', row.id, 'upsert', row);
    this.commit();
  }

  public upsertSet(clientId: string, set: LoggedSet) {
    const cache = this.cacheFor(clientId);
    const row = this.coachStamp(clientId, set);
    const idx = cache.sets.findIndex((s) => s.id === row.id);
    if (idx >= 0) cache.sets[idx] = row;
    else cache.sets.push(row);
    this.enqueueMutation(clientId, 'set', row.id, 'upsert', row);
    this.commit();
  }

  // ── outbox ───────────────────────────────────────────────────

  // ── Coach library (reusable, owned by the coach) ─────────────
  // Library rows live under the COACH's own user_id, so they sync across the
  // coach's devices through the normal own-row RLS policy and can never leak
  // into a client's pull (clients only read their own user_id). Sharing
  // clones a row into the client's namespace with assignedBy stamped.

  private selfId(): string {
    if (!this.state.coachId) throw new Error('NO_COACH');
    return this.state.coachId;
  }

  /** Library cache = the coach's own per-user cache slot. */
  private library(): ClientCache {
    return this.cacheFor(this.selfId());
  }

  private libraryStamp<T extends { updatedAt: string }>(row: T): T {
    const stamped = {
      ...row,
      userId: this.selfId(),
      updatedAt: new Date().toISOString(),
    } as T & { assignedBy?: string };
    delete stamped.assignedBy;
    return stamped;
  }

  public getLibraryTemplates(): WorkoutTemplate[] {
    try {
      return this.library().templates.filter((t) => !t.deletedAt);
    } catch {
      return [];
    }
  }

  public getLibraryRecipes(): Recipe[] {
    try {
      return this.library().recipes.filter((r) => !r.deletedAt);
    } catch {
      return [];
    }
  }

  public getLibraryFoods(): CustomFood[] {
    try {
      return this.library().customFoods.filter((f) => !f.deletedAt);
    } catch {
      return [];
    }
  }

  public upsertLibraryTemplate(template: WorkoutTemplate) {
    const self = this.selfId();
    const cache = this.library();
    const row = this.libraryStamp(template);
    const idx = cache.templates.findIndex((t) => t.id === row.id);
    if (idx >= 0) cache.templates[idx] = row;
    else cache.templates.push(row);
    this.enqueueMutation(self, 'template', row.id, 'upsert', row);
    this.commit();
  }

  public deleteLibraryTemplate(templateId: string) {
    const self = this.selfId();
    const cache = this.library();
    const idx = cache.templates.findIndex((t) => t.id === templateId);
    const now = new Date().toISOString();
    if (idx >= 0) {
      cache.templates[idx] = { ...cache.templates[idx], deletedAt: now, updatedAt: now };
      this.enqueueMutation(self, 'template', templateId, 'delete', cache.templates[idx]);
    }
    this.commit();
  }

  /**
   * Duplicate a library template (new ids throughout) so coaches can spin
   * variants without rebuilding exercise lists from scratch.
   */
  public duplicateLibraryTemplate(templateId: string): void {
    const src = this.getLibraryTemplates().find((t) => t.id === templateId);
    if (!src) throw new Error('NOT_FOUND');
    const now = new Date().toISOString();
    const newId = generateId();
    this.upsertLibraryTemplate({
      ...src,
      id: newId,
      name: `${src.name} copy`,
      exercises: src.exercises.map((te, i) => ({ ...te, id: generateId(), templateId: newId, sortOrder: i })),
      createdAt: now,
      updatedAt: now,
    });
  }

  public upsertLibraryRecipe(recipe: Recipe) {
    const self = this.selfId();
    const cache = this.library();
    const row = this.libraryStamp(recipe);
    const idx = cache.recipes.findIndex((r) => r.id === row.id);
    if (idx >= 0) cache.recipes[idx] = row;
    else cache.recipes.push(row);
    this.enqueueMutation(self, 'recipe', row.id, 'upsert', row);
    this.commit();
  }

  public deleteLibraryRecipe(recipeId: string) {
    const self = this.selfId();
    const cache = this.library();
    const idx = cache.recipes.findIndex((r) => r.id === recipeId);
    const now = new Date().toISOString();
    if (idx >= 0) {
      cache.recipes[idx] = { ...cache.recipes[idx], deletedAt: now, updatedAt: now };
      this.enqueueMutation(self, 'recipe', recipeId, 'delete', cache.recipes[idx]);
    }
    this.commit();
  }

  public upsertLibraryFood(food: CustomFood) {
    const self = this.selfId();
    const cache = this.library();
    const row = this.libraryStamp(food);
    const idx = cache.customFoods.findIndex((f) => f.id === row.id);
    if (idx >= 0) cache.customFoods[idx] = row;
    else cache.customFoods.push(row);
    this.enqueueMutation(self, 'customFood', row.id, 'upsert', row);
    this.commit();
  }

  public deleteLibraryFood(foodId: string) {
    const self = this.selfId();
    const cache = this.library();
    const idx = cache.customFoods.findIndex((f) => f.id === foodId);
    const now = new Date().toISOString();
    if (idx >= 0) {
      cache.customFoods[idx] = { ...cache.customFoods[idx], deletedAt: now, updatedAt: now };
      this.enqueueMutation(self, 'customFood', foodId, 'delete', cache.customFoods[idx]);
    }
    this.commit();
  }

  /** Clone a library template into a client's rows (new id, assignedBy set). */
  public shareTemplateToClient(templateId: string, clientId: string) {
    const src = this.getLibraryTemplates().find((t) => t.id === templateId);
    if (!src) throw new Error('NOT_FOUND');
    const now = new Date().toISOString();
    const newId = generateId();
    this.upsertTemplate(clientId, {
      ...src,
      id: newId,
      userId: clientId,
      exercises: (src.exercises || []).map((te) => ({ ...te, id: generateId(), templateId: newId })),
      createdAt: now,
      updatedAt: now,
    });
  }

  /**
   * Overwrite the client's same-named copy with current library content.
   * Keeps the assigned row id so client history links (templateId) hold, and
   * re-enqueues the mutation so the update syncs. Returns the updated row,
   * or null when the client has no live copy of that template.
   */
  public updateAssignedTemplateCopy(templateId: string, clientId: string): WorkoutTemplate | null {
    const src = this.getLibraryTemplates().find((t) => t.id === templateId);
    if (!src) throw new Error('NOT_FOUND');
    const existing = this.getTemplates(clientId).find(
      (t) => !t.deletedAt && t.name.trim().toLowerCase() === src.name.trim().toLowerCase()
    );
    if (!existing) return null;
    const now = new Date().toISOString();
    const updated: WorkoutTemplate = {
      ...src,
      id: existing.id,
      userId: clientId,
      exercises: (src.exercises || []).map((te) => ({ ...te, id: generateId(), templateId: existing.id })),
      createdAt: existing.createdAt,
      updatedAt: now,
      deletedAt: null,
    };
    this.upsertTemplate(clientId, updated);
    return updated;
  }

  /** Clone a library recipe into a client's rows. */
  public shareRecipeToClient(recipeId: string, clientId: string) {
    const src = this.getLibraryRecipes().find((r) => r.id === recipeId);
    if (!src) throw new Error('NOT_FOUND');
    const now = new Date().toISOString();
    const newId = generateId();
    this.upsertRecipe(clientId, {
      ...src,
      id: newId,
      userId: clientId,
      items: src.items.map((it, idx) => ({ ...it, id: generateId(), recipeId: newId, sortOrder: idx })),
      createdAt: now,
      updatedAt: now,
    });
  }

  /** Clone a library food into a client's rows. */
  public shareFoodToClient(foodId: string, clientId: string) {
    const src = this.getLibraryFoods().find((f) => f.id === foodId);
    if (!src) throw new Error('NOT_FOUND');
    const now = new Date().toISOString();
    this.upsertCustomFood(clientId, {
      ...src,
      id: generateId(),
      userId: clientId,
      createdAt: now,
      updatedAt: now,
    });
  }

  // ── Diet presets (device-local named macro sets) ─────────────

  public getDietPresets(): DietPreset[] {
    return [...(this.state.dietPresets || [])].sort((a, b) =>
      (a.name < b.name ? -1 : 1)
    );
  }

  public saveDietPreset(preset: DietPreset) {
    const list = this.state.dietPresets || [];
    const idx = list.findIndex((p) => p.id === preset.id);
    if (idx >= 0) list[idx] = preset;
    else list.push(preset);
    this.state.dietPresets = list;
    this.commit();
  }

  public deleteDietPreset(presetId: string) {
    this.state.dietPresets = (this.state.dietPresets || []).filter((p) => p.id !== presetId);
    this.commit();
  }

  /** Apply a preset as the client's diet targets (assignedBy stamped). */
  public applyDietPreset(clientId: string, presetId: string) {
    const preset = this.getDietPresets().find((p) => p.id === presetId);
    if (!preset) throw new Error('NOT_FOUND');
    const existing = this.getDietProfile(clientId);
    const now = new Date().toISOString();
    this.saveDietProfile(clientId, {
      id: existing?.id || generateId(),
      userId: clientId,
      goal: existing?.goal || 'maintenance',
      activityLevel: existing?.activityLevel || 3,
      calorieTarget: preset.calorieTarget,
      proteinG: preset.proteinG,
      carbsG: preset.carbsG,
      fatG: preset.fatG,
      isManualOverride: true,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });
  }
  public getOutbox(): SyncMutation[] {
    return this.state.outbox;
  }

  public removeAckedMutations(mutationIds: string[]) {
    const idSet = new Set(mutationIds);
    this.state.outbox = this.state.outbox.filter((m) => !idSet.has(m.mutationId));
    this.persist();
  }

  public noteSyncFailure() {
    this.state.outbox.forEach((m) => { m.attempts = (m.attempts || 0) + 1; });
    this.persist();
  }

  /**
   * Apply pulled server rows for one client. Same LWW + deletes-win +
   * session→sets cascade as the client app, so both sides converge.
   * Coach-assigned rows keep their assignedBy tag from the payload.
   */
  public applyPullRows(
    clientId: string,
    rows: { entity: string; data: any; serverSeq: number; deletedAt?: string | null }[]
  ) {
    if (!rows || rows.length === 0) return;
    const cache = this.cacheFor(clientId);
    for (const row of rows) {
      const data = row.data || {};
      const id: string | undefined = data.id || row.data?.entityId;
      const deletedAt: string | null | undefined = row.deletedAt || data.deletedAt || null;
      const updatedAt: string | undefined = data.updatedAt;
      try {
        switch (row.entity) {
          case 'session': {
            if (!id) break;
            const idx = cache.sessions.findIndex((s) => s.id === id);
            if (deletedAt) {
              if (idx >= 0) {
                const cur = cache.sessions[idx];
                if (!cur.deletedAt || (updatedAt && updatedAt >= (cur.updatedAt || ''))) {
                  cache.sessions[idx] = { ...cur, ...data, deletedAt, updatedAt: updatedAt || cur.updatedAt };
                }
              }
              cache.sets.forEach((st) => {
                if (st.sessionId === id && !st.deletedAt) {
                  st.deletedAt = deletedAt;
                  st.updatedAt = updatedAt || st.updatedAt;
                }
              });
            } else if (idx >= 0) {
              const cur = cache.sessions[idx];
              if (!updatedAt || updatedAt >= (cur.updatedAt || '')) cache.sessions[idx] = { ...cur, ...data };
            } else {
              cache.sessions.unshift(data);
            }
            break;
          }
          case 'set': {
            if (!id) break;
            const idx = cache.sets.findIndex((s) => s.id === id);
            if (deletedAt) {
              if (idx >= 0) cache.sets[idx] = { ...cache.sets[idx], ...data, deletedAt };
            } else if (idx >= 0) {
              const cur = cache.sets[idx];
              if (!updatedAt || updatedAt >= (cur.updatedAt || '')) cache.sets[idx] = { ...cur, ...data };
            } else {
              cache.sets.push(data);
            }
            break;
          }
          case 'template': {
            if (!id) break;
            const idx = cache.templates.findIndex((t) => t.id === id);
            if (deletedAt) {
              if (idx >= 0) cache.templates[idx] = { ...cache.templates[idx], ...data, deletedAt };
            } else if (idx >= 0) {
              const cur = cache.templates[idx];
              if (!updatedAt || updatedAt >= (cur.updatedAt || '')) cache.templates[idx] = { ...cur, ...data };
            } else {
              cache.templates.push(data);
            }
            break;
          }
          case 'foodLog': {
            if (!id) break;
            const idx = cache.foodLogs.findIndex((f) => f.id === id);
            if (deletedAt) {
              if (idx >= 0) cache.foodLogs[idx] = { ...cache.foodLogs[idx], ...data, deletedAt };
            } else if (idx >= 0) {
              const cur = cache.foodLogs[idx];
              if (!updatedAt || updatedAt >= (cur.updatedAt || '')) cache.foodLogs[idx] = { ...cur, ...data };
            } else {
              cache.foodLogs.push(data);
            }
            break;
          }
          case 'waterLog': {
            if (!id) break;
            const idx = cache.waterLogs.findIndex((w) => w.id === id);
            if (deletedAt) {
              if (idx >= 0) cache.waterLogs[idx] = { ...cache.waterLogs[idx], ...data, deletedAt };
            } else if (idx >= 0) {
              const cur = cache.waterLogs[idx];
              if (!updatedAt || updatedAt >= (cur.updatedAt || '')) cache.waterLogs[idx] = { ...cur, ...data };
            } else {
              cache.waterLogs.push(data);
            }
            break;
          }
          case 'customFood': {
            if (!id) break;
            const idx = cache.customFoods.findIndex((f) => f.id === id);
            if (deletedAt) {
              if (idx >= 0) cache.customFoods[idx] = { ...cache.customFoods[idx], ...data, deletedAt };
            } else if (idx >= 0) {
              const cur = cache.customFoods[idx];
              if (!updatedAt || updatedAt >= (cur.updatedAt || '')) cache.customFoods[idx] = { ...cur, ...data };
            } else {
              cache.customFoods.push(data);
            }
            break;
          }
          case 'recipe': {
            if (!id) break;
            const idx = cache.recipes.findIndex((r) => r.id === id);
            if (deletedAt) {
              if (idx >= 0) cache.recipes[idx] = { ...cache.recipes[idx], ...data, deletedAt };
            } else if (idx >= 0) {
              const cur = cache.recipes[idx];
              if (!updatedAt || updatedAt >= (cur.updatedAt || '')) cache.recipes[idx] = { ...cur, ...data };
            } else {
              cache.recipes.push(data);
            }
            break;
          }
          case 'dietProfile': {
            if (deletedAt) {
              if (cache.dietProfile && cache.dietProfile.id === id) cache.dietProfile = null;
            } else {
              cache.dietProfile = { ...cache.dietProfile, ...data };
            }
            break;
          }
          case 'bodyMeasurement': {
            if (!id) break;
            const idx = cache.measurements.findIndex((m) => m.id === id);
            if (deletedAt) {
              if (idx >= 0) cache.measurements[idx] = { ...cache.measurements[idx], ...data, deletedAt };
            } else if (idx >= 0) {
              const cur = cache.measurements[idx];
              if (!updatedAt || updatedAt >= (cur.updatedAt || '')) cache.measurements[idx] = { ...cur, ...data };
            } else {
              cache.measurements.push(data);
            }
            break;
          }
          default:
            break;
        }
      } catch { /* ignore malformed rows */ }
    }
    this.persist();
    this.notify();
  }
}

export const coachDb = new CoachDb();

import { coachDb } from './coachDb';
import { safeStorage } from '../storage/storageAdapter';
import type { WorkoutSession, WorkoutTemplate, DietPreset } from '../types';

const session = (over: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: 'sess_1',
  userId: 'client_1',
  name: 'Push',
  startedAt: '2026-09-20T10:00:00.000Z',
  durationSeconds: 3600,
  status: 'completed',
  createdAt: '2026-09-20T10:00:00.000Z',
  updatedAt: '2026-09-20T11:00:00.000Z',
  ...over,
});

const template = (over: Partial<WorkoutTemplate> = {}): WorkoutTemplate => ({
  id: 'tmpl_1',
  userId: 'client_1',
  name: 'Push',
  sortOrder: 0,
  exercises: [],
  createdAt: '2026-09-20T10:00:00.000Z',
  updatedAt: '2026-09-20T10:00:00.000Z',
  ...over,
});

beforeEach(async () => {
  await coachDb.wipe();
  await coachDb.init('coach_1');
});

describe('coachDb merge rules (mirror client LWW + deletes-win)', () => {
  it('older pulled rows do not overwrite newer cached rows', () => {
    coachDb.upsertSession('client_1', session({ updatedAt: '2026-09-21T00:00:00.000Z' }));
    coachDb.applyPullRows('client_1', [
      { entity: 'session', data: session({ name: 'Stale', updatedAt: '2026-09-19T00:00:00.000Z' }), serverSeq: 1, deletedAt: null },
    ]);
    expect(coachDb.getSessions('client_1')[0].name).toBe('Push');
  });

  it('newer pulled rows win over cached rows', () => {
    coachDb.applyPullRows('client_1', [
      { entity: 'session', data: session({ name: 'Old', updatedAt: '2026-09-19T00:00:00.000Z' }), serverSeq: 1, deletedAt: null },
    ]);
    coachDb.applyPullRows('client_1', [
      { entity: 'session', data: session({ name: 'Client Edit', updatedAt: '2026-09-22T00:00:00.000Z' }), serverSeq: 2, deletedAt: null },
    ]);
    expect(coachDb.getSessions('client_1')).toHaveLength(1);
    expect(coachDb.getSessions('client_1')[0].name).toBe('Client Edit');
  });

  it('deletes win and cascade to sets', () => {
    coachDb.upsertSession('client_1', session());
    coachDb.upsertSet('client_1', {
      id: 'set_1', userId: 'client_1', sessionId: 'sess_1', exerciseId: 'ex_bb_bench',
      setIndex: 1, weightKg: 80, reps: 8, type: 'working',
      performedAt: '2026-09-20T10:30:00.000Z',
      createdAt: '2026-09-20T10:30:00.000Z', updatedAt: '2026-09-20T10:30:00.000Z',
    });
    coachDb.applyPullRows('client_1', [
      { entity: 'session', data: { id: 'sess_1', updatedAt: '2026-09-23T00:00:00.000Z' }, serverSeq: 3, deletedAt: '2026-09-23T00:00:00.000Z' },
    ]);
    expect(coachDb.getSessions('client_1')[0].deletedAt).toBe('2026-09-23T00:00:00.000Z');
    expect(coachDb.getSets('client_1')[0].deletedAt).toBe('2026-09-23T00:00:00.000Z');
  });

  it('coach writes stamp owner + assignedBy and enqueue per-owner outbox', () => {
    coachDb.upsertTemplate('client_1', template());
    coachDb.upsertTemplate('client_2', template({ id: 'tmpl_2' }));
    const cached = coachDb.getTemplates('client_1')[0] as any;
    expect(cached.userId).toBe('client_1');
    expect(cached.assignedBy).toBe('coach_1');
    const outbox = coachDb.getOutbox();
    expect(outbox).toHaveLength(2);
    expect(new Set(outbox.map((m) => m.ownerId))).toEqual(new Set(['client_1', 'client_2']));
  });

  it('revoked clients lose cache + outbox via setLinks', () => {
    coachDb.upsertTemplate('client_1', template());
    coachDb.setLinks([
      { coachId: 'coach_1', clientId: 'client_1', status: 'revoked', invitedBy: 'client', sharingScope: [], aiDataProcessing: false, createdAt: '', updatedAt: '' },
    ]);
    expect(coachDb.getTemplates('client_1')).toHaveLength(0);
    expect(coachDb.getOutbox()).toHaveLength(0);
    expect(coachDb.getActiveClientIds()).toHaveLength(0);
  });
});

describe('coach library (owned by coach, shareable to clients)', () => {
  it('library rows stamp the coach as owner with no assignedBy', () => {
    coachDb.upsertLibraryTemplate(template({ id: 'lib_1' }));
    const rows = coachDb.getLibraryTemplates();
    expect(rows).toHaveLength(1);
    expect((rows[0] as any).userId).toBe('coach_1');
    expect((rows[0] as any).assignedBy).toBeUndefined();
    const outbox = coachDb.getOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].ownerId).toBe('coach_1');
  });

  it('sharing clones into the client namespace with assignedBy set', () => {
    coachDb.upsertLibraryTemplate(template({ id: 'lib_1', name: 'Library Push' }));
    coachDb.shareTemplateToClient('lib_1', 'client_9');
    const shared = coachDb.getTemplates('client_9');
    expect(shared).toHaveLength(1);
    expect(shared[0].id).not.toBe('lib_1');
    expect(shared[0].name).toBe('Library Push');
    expect((shared[0] as any).userId).toBe('client_9');
    expect((shared[0] as any).assignedBy).toBe('coach_1');
    // Library original untouched.
    expect(coachDb.getLibraryTemplates()).toHaveLength(1);
  });

  it('sharing preserves reps/weight/note prescriptions', () => {
    coachDb.upsertLibraryTemplate(template({
      id: 'lib_1',
      exercises: [{
        id: 'te_1', templateId: 'lib_1', exerciseId: 'ex_bb_bench',
        plannedSets: 4, plannedReps: 8, plannedWeightKg: 60,
        note: 'Pause at chest', sortOrder: 0,
      }],
    }));
    coachDb.shareTemplateToClient('lib_1', 'client_9');
    const shared = coachDb.getTemplates('client_9')[0];
    expect(shared.exercises).toHaveLength(1);
    expect(shared.exercises[0].plannedSets).toBe(4);
    expect(shared.exercises[0].plannedReps).toBe(8);
    expect(shared.exercises[0].plannedWeightKg).toBe(60);
    expect(shared.exercises[0].note).toBe('Pause at chest');
    expect(shared.exercises[0].templateId).toBe(shared.id);
  });

  // The sync ledger is JSON: whatever does not survive stringify never
  // reaches the client, no matter what the store holds.
  it('shared prescriptions survive a JSON round-trip like the sync ledger', () => {
    coachDb.upsertLibraryTemplate(template({
      id: 'lib_1',
      exercises: [{
        id: 'te_1', templateId: 'lib_1', exerciseId: 'ex_bb_bench',
        plannedSets: 4, plannedReps: 8, plannedWeightKg: 60,
        note: 'Pause at chest', sortOrder: 0,
      }],
    }));
    coachDb.shareTemplateToClient('lib_1', 'client_9');
    const overTheWire = JSON.parse(JSON.stringify(coachDb.getTemplates('client_9')[0]));
    const te = overTheWire.exercises[0];
    expect(te.plannedSets).toBe(4);
    expect(te.plannedReps).toBe(8);
    expect(te.plannedWeightKg).toBe(60);
    expect(te.note).toBe('Pause at chest');
  });

  it('setLinks preserves the self (library) cache while purging clients', () => {
    coachDb.upsertLibraryTemplate(template({ id: 'lib_1' }));
    coachDb.upsertTemplate('client_1', template({ id: 'tmpl_x' }));
    coachDb.setLinks([
      { coachId: 'coach_1', clientId: 'client_1', status: 'revoked', invitedBy: 'client', sharingScope: [], aiDataProcessing: false, createdAt: '', updatedAt: '' },
    ]);
    expect(coachDb.getLibraryTemplates()).toHaveLength(1);
    expect(coachDb.getTemplates('client_1')).toHaveLength(0);
  });

  it('updateAssignedTemplateCopy refreshes the live copy keeping its id', () => {
    coachDb.upsertLibraryTemplate(template({ id: 'lib_1', name: 'Push' }));
    coachDb.shareTemplateToClient('lib_1', 'client_9');
    const copyId = coachDb.getTemplates('client_9')[0].id;
    // Coach edits the library version, then re-assigns.
    coachDb.upsertLibraryTemplate(template({
      id: 'lib_1',
      name: 'Push',
      exercises: [{
        id: 'te_new', templateId: 'lib_1', exerciseId: 'ex_bb_squat',
        plannedSets: 5, plannedReps: 5, sortOrder: 0,
      }],
    }));
    const updated = coachDb.updateAssignedTemplateCopy('lib_1', 'client_9');
    expect(updated).not.toBeNull();
    const rows = coachDb.getTemplates('client_9');
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(copyId);
    expect(rows[0].exercises).toHaveLength(1);
    expect(rows[0].exercises[0].exerciseId).toBe('ex_bb_squat');
    expect(rows[0].exercises[0].templateId).toBe(copyId);
    expect((rows[0] as any).assignedBy).toBe('coach_1');
    // Re-enqueued so the update syncs to the client.
    expect(coachDb.getOutbox().some((m) => m.entity === 'template' && m.entityId === copyId)).toBe(true);
  });

  it('updateAssignedTemplateCopy returns null with no live copy and throws on unknown library id', () => {
    coachDb.upsertLibraryTemplate(template({ id: 'lib_1', name: 'Push' }));
    expect(coachDb.updateAssignedTemplateCopy('lib_1', 'client_9')).toBeNull();
    expect(() => coachDb.updateAssignedTemplateCopy('missing', 'client_9')).toThrow('NOT_FOUND');
  });

  it('diet presets CRUD + apply stamps a client diet profile', () => {
    const preset: DietPreset = {
      id: 'dp_1', name: 'Fat Loss 2000',
      calorieTarget: 2000, proteinG: 170, carbsG: 200, fatG: 60,
      createdAt: '2026-09-27T00:00:00.000Z', updatedAt: '2026-09-27T00:00:00.000Z',
    };
    coachDb.saveDietPreset(preset);
    expect(coachDb.getDietPresets()).toHaveLength(1);
    coachDb.applyDietPreset('client_1', 'dp_1');
    const profile = coachDb.getDietProfile('client_1');
    expect(profile?.calorieTarget).toBe(2000);
    expect(profile?.proteinG).toBe(170);
    expect((profile as any)?.assignedBy).toBe('coach_1');
    coachDb.deleteDietPreset('dp_1');
    expect(coachDb.getDietPresets()).toHaveLength(0);
  });

  it('unassign tombstones the client clone and queues an owner-scoped delete', () => {
    coachDb.upsertLibraryTemplate(template({ id: 'lib_1', name: 'Library Push' }));
    coachDb.shareTemplateToClient('lib_1', 'client_9');
    const cloneId = coachDb.getTemplates('client_9')[0].id;

    coachDb.deleteTemplate('client_9', cloneId);

    const tombstoned = coachDb.getTemplates('client_9').find((t) => t.id === cloneId);
    expect(tombstoned?.deletedAt).toBeTruthy();
    // Library source untouched — unassign never deletes the reusable original.
    expect(coachDb.getLibraryTemplates()).toHaveLength(1);
    const deletes = coachDb.getOutbox().filter((m) => m.op === 'delete');
    expect(deletes).toHaveLength(1);
    expect(deletes[0].ownerId).toBe('client_9');
    expect(deletes[0].entityId).toBe(cloneId);
  });

  it('sharing twice clones twice (UI must guard — store stays dumb)', () => {
    coachDb.upsertLibraryTemplate(template({ id: 'lib_1', name: 'Chest' }));
    coachDb.shareTemplateToClient('lib_1', 'client_9');
    coachDb.shareTemplateToClient('lib_1', 'client_9');
    // Same name, distinct ids: this is the duplicate-manufacturing footgun
    // the Assign button's Assigned state exists to prevent.
    const clones = coachDb.getTemplates('client_9');
    expect(clones).toHaveLength(2);
    expect(clones[0].id).not.toBe(clones[1].id);
    expect(clones[0].name).toBe(clones[1].name);
  });

  it('sharing an unknown library id throws without touching the outbox', () => {
    expect(() => coachDb.shareTemplateToClient('nope', 'client_9')).toThrow('NOT_FOUND');
    expect(coachDb.getOutbox()).toHaveLength(0);
  });

  it('duplicates a library template with fresh ids and a copied name', () => {
    coachDb.upsertLibraryTemplate(template({
      id: 'lib_1',
      name: 'Push',
      exercises: [{ id: 'te_1', templateId: 'lib_1', exerciseId: 'ex_bb_bench', plannedSets: 4, sortOrder: 0 }],
    }));
    coachDb.duplicateLibraryTemplate('lib_1');
    const rows = coachDb.getLibraryTemplates();
    expect(rows).toHaveLength(2);
    const copy = rows.find((t) => t.id !== 'lib_1')!;
    expect(copy.name).toBe('Push copy');
    expect(copy.exercises).toHaveLength(1);
    expect(copy.exercises[0].id).not.toBe('te_1');
    expect(copy.exercises[0].templateId).toBe(copy.id);
    expect(copy.exercises[0].exerciseId).toBe('ex_bb_bench');
  });

  it('duplicating an unknown id throws', () => {
    expect(() => coachDb.duplicateLibraryTemplate('nope')).toThrow('NOT_FOUND');
  });
});

describe('body measurements (client weight graph)', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'bm_client_1_2026-09-20',
    userId: 'client_1',
    date: '2026-09-20',
    weightKg: 80,
    createdAt: '2026-09-20T00:00:00.000Z',
    updatedAt: '2026-09-20T00:00:00.000Z',
    ...over,
  });

  it('starts empty and merges pulled points with last-write-wins', () => {
    expect(coachDb.getBodyMeasurements('client_1')).toEqual([]);
    coachDb.applyPullRows('client_1', [
      { entity: 'bodyMeasurement', data: row(), serverSeq: 1, deletedAt: null },
      { entity: 'bodyMeasurement', data: row({ id: 'bm_client_1_2026-09-21', date: '2026-09-21', weightKg: 79.5, updatedAt: '2026-09-21T00:00:00.000Z' }), serverSeq: 2, deletedAt: null },
    ]);
    expect(coachDb.getBodyMeasurements('client_1')).toHaveLength(2);
    // Stale re-delivery does not overwrite.
    coachDb.applyPullRows('client_1', [
      { entity: 'bodyMeasurement', data: row({ weightKg: 70, updatedAt: '2020-01-01T00:00:00.000Z' }), serverSeq: 3, deletedAt: null },
    ]);
    expect(coachDb.getBodyMeasurements('client_1').find((m) => m.id === 'bm_client_1_2026-09-20')?.weightKg).toBe(80);
  });

  it('applies tombstones', () => {
    coachDb.applyPullRows('client_1', [
      { entity: 'bodyMeasurement', data: row(), serverSeq: 1, deletedAt: null },
    ]);
    coachDb.applyPullRows('client_1', [
      { entity: 'bodyMeasurement', data: row(), serverSeq: 2, deletedAt: '2026-09-22T00:00:00.000Z' },
    ]);
    expect(coachDb.getBodyMeasurements('client_1')).toHaveLength(0);
  });

  it('resetCursor rewinds the pull cursor without touching cached rows', () => {
    coachDb.applyPullRows('client_1', [
      { entity: 'bodyMeasurement', data: row(), serverSeq: 41, deletedAt: null },
    ]);
    coachDb.setSyncResult('client_1', '2026-09-28T00:00:00.000Z', 41);
    expect(coachDb.getCursor('client_1')).toBe(41);

    coachDb.resetCursor('client_1');

    expect(coachDb.getCursor('client_1')).toBe(0);
    expect(coachDb.getBodyMeasurements('client_1')).toHaveLength(1);
  });

  // Caches persisted before the measurements field shipped have no array —
  // merging into them used to throw inside the swallowed per-row try/catch,
  // so weight rows vanished with no trace after a pull claimed success.
  it('migrates legacy on-disk caches missing new list fields', async () => {
    const legacyCache = {
      profile: null,
      sessions: [],
      sets: [],
      templates: [],
      dietProfile: null,
      customFoods: [],
      recipes: [],
      foodLogs: [],
      waterLogs: [],
      cursor: 41,
      lastSyncAt: null,
    };
    await safeStorage.setItem(
      'reploop_coach_db_v1:coach_legacy',
      JSON.stringify({ coachId: 'coach_legacy', links: [], clients: { client_1: legacyCache }, outbox: [], dietPresets: [] })
    );
    jest.resetModules();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fresh = require('./coachDb').coachDb as typeof import('./coachDb').coachDb;
    await fresh.init('coach_legacy');

    fresh.applyPullRows('client_1', [
      { entity: 'bodyMeasurement', data: row(), serverSeq: 42, deletedAt: null },
    ]);

    expect(fresh.getBodyMeasurements('client_1')).toHaveLength(1);
    expect(fresh.getCursor('client_1')).toBe(41);
    await fresh.wipe();
  });
});

describe('coach profile cache (instant boot, background refresh)', () => {
  const profile = {
    id: 'coach_1',
    name: 'Alex Morgan',
    gym: 'Iron Works',
    specialties: ['Strength'],
    bio: 'Ten years coaching.',
    description: '',
    inviteCode: 'ABC123',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  it('starts empty and round-trips through set/get', () => {
    expect(coachDb.getCoachProfile()).toBeNull();
    coachDb.setCoachProfile(profile);
    expect(coachDb.getCoachProfile()).toEqual(profile);
  });

  it('persists the profile to disk for the next boot', async () => {
    coachDb.setCoachProfile(profile);
    await coachDb.flush();
    const raw = await safeStorage.getItem('reploop_coach_db_v1:coach_1');
    expect(raw).toBeTruthy();
    expect((JSON.parse(raw!) as any).coachProfile).toEqual(profile);
  });

  it('hydrates the cached profile on init', async () => {
    coachDb.setCoachProfile(profile);
    await coachDb.flush();
    jest.resetModules();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fresh = require('./coachDb').coachDb as typeof import('./coachDb').coachDb;
    await fresh.init('coach_1');
    expect(fresh.getCoachProfile()).toEqual(profile);
    await fresh.wipe();
  });

  it('reads legacy blobs without the field as null', async () => {
    await safeStorage.setItem(
      'reploop_coach_db_v1:coach_noprofile',
      JSON.stringify({ coachId: 'coach_noprofile', links: [], clients: {}, outbox: [], dietPresets: [] })
    );
    jest.resetModules();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fresh = require('./coachDb').coachDb as typeof import('./coachDb').coachDb;
    await fresh.init('coach_noprofile');
    expect(fresh.getCoachProfile()).toBeNull();
    await fresh.wipe();
  });

  it('wipe clears the cached profile', async () => {
    coachDb.setCoachProfile(profile);
    await coachDb.wipe();
    expect(coachDb.getCoachProfile()).toBeNull();
  });
});

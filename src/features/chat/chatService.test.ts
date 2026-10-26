import {
  groupThreads,
  coachUpdateHeadline,
  shouldCoalesceUpdate,
  buildTemplateSnapshot,
  buildRecipeSnapshot,
  buildMacroSnapshot,
  readThreadSnapshot,
  writeThreadSnapshot,
  hydrateThreadSnapshot,
  readThreadsSnapshot,
  writeThreadsSnapshot,
  hydrateThreadsSnapshot,
  clearChatSnapshots,
  COACH_UPDATE_COALESCE_MS,
  mergeThreadMessages,
  upsertThreadMessage,
} from './chatService';
import { coachDb } from '../../db/coachDb';
import { safeStorage } from '../../storage/storageAdapter';
import type { ChatMessage } from '../../types';

const msg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: Math.random().toString(36).slice(2),
  coachId: 'coach_1',
  clientId: 'client_1',
  senderId: 'client_1',
  body: 'hello',
  createdAt: '2026-09-27T10:00:00.000Z',
  readAt: null,
  kind: 'text',
  meta: null,
  ...over,
});

describe('groupThreads', () => {
  it('groups by client with latest message first', () => {
    const threads = groupThreads(
      [
        msg({ clientId: 'a', createdAt: '2026-09-27T09:00:00.000Z', body: 'old' }),
        msg({ clientId: 'a', createdAt: '2026-09-27T11:00:00.000Z', body: 'new' }),
        msg({ clientId: 'b', createdAt: '2026-09-27T10:00:00.000Z', body: 'b-msg' }),
      ],
      'coach_1'
    );
    expect(threads).toHaveLength(2);
    expect(threads[0].clientId).toBe('a');
    expect(threads[0].lastMessage?.body).toBe('new');
  });

  it('counts only unread inbound messages', () => {
    const threads = groupThreads(
      [
        msg({ clientId: 'a', senderId: 'client_1', readAt: null }),
        msg({ clientId: 'a', senderId: 'client_1', readAt: '2026-09-27T12:00:00.000Z' }),
        msg({ clientId: 'a', senderId: 'coach_1', readAt: null }),
      ],
      'coach_1'
    );
    expect(threads[0].unreadCount).toBe(1);
  });

  it('returns no threads for no messages', () => {
    expect(groupThreads([], 'coach_1')).toEqual([]);
  });
});

describe('chat snapshots', () => {
  beforeEach(async () => {
    clearChatSnapshots();
    await coachDb.wipe();
    await coachDb.init('coach_1');
  });

  it('round-trips a thread per client and isolates clients', async () => {
    expect(readThreadSnapshot('client_1')).toBeNull();
    writeThreadSnapshot('client_1', [msg({ id: 'm1' })], 'coach_1');
    expect(readThreadSnapshot('client_1')?.messages.map((m) => m.id)).toEqual(['m1']);
    expect(readThreadSnapshot('client_2')).toBeNull();
    // Cold start: memory cleared, disk refills.
    clearChatSnapshots();
    expect(readThreadSnapshot('client_1')).toBeNull();
    const snap = await hydrateThreadSnapshot('client_1');
    expect(snap?.messages.map((m) => m.id)).toEqual(['m1']);
  });

  it('ignores writes and reads with no coach session', async () => {
    await coachDb.wipe();
    writeThreadSnapshot('client_1', [msg({ id: 'm1' })], 'coach_1');
    expect(readThreadSnapshot('client_1')).toBeNull();
    expect(await hydrateThreadSnapshot('client_1')).toBeNull();
    expect(readThreadsSnapshot()).toBeNull();
  });

  it('rejects corrupt payloads and caps stored messages', async () => {
    await safeStorage.setItem('reploop_coach_chat:coach_1:client_Z', 'not-json{{{');
    expect(await hydrateThreadSnapshot('client_Z')).toBeNull();
    const many = Array.from({ length: 250 }, (_, i) => msg({ id: `m${i}` }));
    writeThreadSnapshot('client_Y', many, 'coach_1');
    expect(readThreadSnapshot('client_Y')?.messages).toHaveLength(200);
  });

  it('round-trips the threads list and scopes it per coach', async () => {
    expect(readThreadsSnapshot()).toBeNull();
    writeThreadsSnapshot([msg({ id: 'm1', clientId: 'a' }), msg({ id: 'm2', clientId: 'b' })], 'coach_1');
    expect(readThreadsSnapshot()?.messages).toHaveLength(2);
    clearChatSnapshots();
    const snap = await hydrateThreadsSnapshot();
    expect(snap?.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
    // Another coach never sees these threads.
    await coachDb.wipe();
    await coachDb.init('coach_2');
    expect(readThreadsSnapshot()).toBeNull();
    expect(readThreadSnapshot('client_1')).toBeNull();
  });
});

describe('thread message reconciliation', () => {
  it('replaces the optimistic bubble when realtime supplies its saved row', () => {
    const pending = msg({
      id: 'temp_1',
      senderId: 'coach_1',
      body: 'hello',
      createdAt: '2026-09-27T10:00:00.000Z',
    });
    const saved = msg({
      id: 'server_1',
      senderId: 'coach_1',
      body: 'hello',
      createdAt: '2026-09-27T10:00:01.000Z',
    });
    expect(upsertThreadMessage([pending], saved)).toEqual([saved]);
  });

  it('keeps an in-flight optimistic message through a stale refresh and reconciles later', () => {
    const pending = msg({
      id: 'temp_1',
      senderId: 'coach_1',
      body: 'hello',
      createdAt: '2026-09-27T10:00:00.000Z',
    });
    const fetched = msg({
      id: 'server_1',
      senderId: 'coach_1',
      body: 'hello',
      createdAt: '2026-09-27T10:00:01.000Z',
    });
    expect(mergeThreadMessages([pending], [])).toEqual([pending]);
    expect(mergeThreadMessages([pending], [fetched])).toEqual([fetched]);
  });

  it('does not collapse a different message with the same sender', () => {
    const pending = msg({
      id: 'temp_1',
      senderId: 'coach_1',
      body: 'hello',
      createdAt: '2026-09-27T10:00:00.000Z',
    });
    const other = msg({
      id: 'server_1',
      senderId: 'coach_1',
      body: 'hello again',
      createdAt: '2026-09-27T10:00:01.000Z',
    });
    expect(upsertThreadMessage([pending], other)).toHaveLength(2);
  });
});

describe('coachUpdateHeadline', () => {
  it('covers all four requested wordings', () => {
    expect(coachUpdateHeadline('template', { title: 'Push Day', action: 'added', lines: [] }))
      .toBe('Your coach added a new template: Push Day');
    expect(coachUpdateHeadline('template', { title: 'Push Day', action: 'updated', lines: [] }))
      .toBe('Your coach updated your template: Push Day');
    expect(coachUpdateHeadline('recipe', { title: 'Bowl', action: 'added', lines: [] }))
      .toBe('Your coach added a new meal: Bowl');
    expect(coachUpdateHeadline('recipe', { title: 'Bowl', action: 'updated', lines: [] }))
      .toBe('Your coach updated your meal: Bowl');
    expect(coachUpdateHeadline('macros', { title: 'Daily macros', action: 'updated', lines: [] }))
      .toBe('Your coach updated your macros');
  });
});

describe('shouldCoalesceUpdate', () => {
  const base = {
    kind: 'system',
    senderId: 'coach_1',
    readAt: null,
    createdAt: '2026-09-27T10:00:00.000Z',
    meta: { updateKind: 'macros', action: 'updated', title: 'Daily macros', lines: [] },
  } as const;
  const now = new Date('2026-09-27T10:05:00.000Z').getTime();

  it('coalesces a recent unread card of the same kind', () => {
    expect(shouldCoalesceUpdate({ ...base }, 'coach_1', 'macros', now)).toBe(true);
  });

  it('does not coalesce across kinds, readers, senders, or age', () => {
    expect(shouldCoalesceUpdate({ ...base, meta: { ...base.meta, updateKind: 'recipe' } }, 'coach_1', 'macros', now)).toBe(false);
    expect(shouldCoalesceUpdate({ ...base, readAt: '2026-09-27T10:01:00.000Z' }, 'coach_1', 'macros', now)).toBe(false);
    expect(shouldCoalesceUpdate({ ...base, senderId: 'client_1' }, 'coach_1', 'macros', now)).toBe(false);
    expect(shouldCoalesceUpdate({ ...base, kind: 'text' }, 'coach_1', 'macros', now)).toBe(false);
    expect(shouldCoalesceUpdate({ ...base }, 'coach_1', 'macros', now + COACH_UPDATE_COALESCE_MS)).toBe(false);
    expect(shouldCoalesceUpdate(null, 'coach_1', 'macros', now)).toBe(false);
  });
});

describe('snapshot builders', () => {
  it('builds a capped template snapshot with set schemes', () => {
    const snap = buildTemplateSnapshot(
      {
        id: 't1', userId: 'coach', name: 'Push Day', sortOrder: 0,
        exercises: [
          { id: 'te1', templateId: 't1', exerciseId: 'bench', plannedSets: 4, plannedReps: 8, sortOrder: 0 },
          { id: 'te2', templateId: 't1', exerciseId: 'unknown', plannedSets: 3, sortOrder: 1 },
        ],
        createdAt: '', updatedAt: '',
      },
      (id) => (id === 'bench' ? 'Bench Press' : undefined)
    );
    expect(snap).toEqual({
      title: 'Push Day',
      action: 'added',
      lines: ['Bench Press — 4×8', 'Exercise — 3×–'],
    });
  });

  it('builds a recipe snapshot with totals and update action', () => {
    const snap = buildRecipeSnapshot(
      {
        id: 'r1', userId: 'coach', name: 'Bowl', totalGrams: 300, totalKcal: 520,
        totalProteinG: 40, totalCarbsG: 50, totalFatG: 15,
        items: [{ id: 'i1', recipeId: 'r1', foodName: 'Chicken', grams: 150, kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6, sortOrder: 0 }],
        createdAt: '', updatedAt: '',
      },
      true
    );
    expect(snap.action).toBe('updated');
    expect(snap.lines).toEqual(['Chicken · 150g', '520 kcal · P 40g · C 50g · F 15g']);
  });

  it('tolerates missing exercise/item arrays', () => {
    const t = buildTemplateSnapshot({ id: 't', userId: 'c', name: 'X', sortOrder: 0, exercises: undefined as any, createdAt: '', updatedAt: '' });
    expect(t.lines).toEqual([]);
    const r = buildRecipeSnapshot({ id: 'r', userId: 'c', name: 'Y', totalGrams: 0, totalKcal: 100, totalProteinG: 10, totalCarbsG: 10, totalFatG: 2, items: undefined as any, createdAt: '', updatedAt: '' }, false);
    expect(r.lines).toEqual(['100 kcal · P 10g · C 10g · F 2g']);
  });

  it('builds macro rows with dashes for first-time targets', () => {
    const snap = buildMacroSnapshot(null, { calorieTarget: 2400, proteinG: 160, carbsG: 240, fatG: 65 });
    expect(snap.changes).toEqual([
      { label: 'Calories', before: '—', after: '2400' },
      { label: 'Protein', before: '—', after: '160g' },
      { label: 'Carbs', before: '—', after: '240g' },
      { label: 'Fat', before: '—', after: '65g' },
    ]);
    const snap2 = buildMacroSnapshot(
      { calorieTarget: 2200, proteinG: 150, carbsG: 200, fatG: 60 },
      { calorieTarget: 2400, proteinG: 160, carbsG: 240, fatG: 65 }
    );
    expect(snap2.changes?.[0]).toEqual({ label: 'Calories', before: '2200', after: '2400' });
  });
});

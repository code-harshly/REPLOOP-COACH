import { create, act } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../../theme/tokens';
import { ClientDetailScreen } from './ClientDetailScreen';
import { GlassToggle } from '../../components/ui/GlassToggle';
import { Button } from '../../components/ui/BasicComponents';
import { coachDb } from '../../db/coachDb';
import { coachSync } from '../../sync/coachSync';
import { fetchLinks } from '../../features/coach/coachService';
import type { CoachClientLink, FoodLog, Recipe, WorkoutSession, WorkoutTemplate } from '../../types';

// Network + live sync stay out of unit tests: the screen only needs the
// initial pull to resolve and a triggerable sync afterwards.
jest.mock('../../sync/coachSync', () => ({
  coachSync: {
    subscribe: jest.fn(() => () => {}),
    syncNow: jest.fn(() => Promise.resolve({ success: true, syncedCount: 0 })),
    triggerSync: jest.fn(() => Promise.resolve({ success: true, syncedCount: 0 })),
  },
}));
jest.mock('../../features/coach/coachService', () => ({
  fetchLinks: jest.fn(),
}));

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const now = '2026-09-20T10:00:00.000Z';

function template(over: Partial<WorkoutTemplate> = {}): WorkoutTemplate {
  return {
    id: 'tmpl_1',
    userId: 'c1',
    name: 'Push',
    sortOrder: 0,
    exercises: [],
    createdAt: now,
    updatedAt: now,
    ...over,
  };
}

function clientLink(aiDataProcessing: boolean): CoachClientLink {
  return {
    coachId: 'coach_1',
    clientId: 'c1',
    status: 'active',
    invitedBy: 'client',
    sharingScope: ['workouts', 'nutrition', 'body'],
    aiDataProcessing,
    activatedAt: now,
    expiresAt: '2999-01-01T00:00:00.000Z',
    createdAt: now,
    updatedAt: now,
  };
}

function recipe(over: Partial<Recipe> = {}): Recipe {
  return {
    id: 'rec_1',
    userId: 'c1',
    name: 'Power Bowl',
    totalGrams: 400,
    totalKcal: 600,
    totalProteinG: 40,
    totalCarbsG: 60,
    totalFatG: 20,
    items: [],
    createdAt: now,
    updatedAt: now,
    ...over,
  };
}

function session(i: number, over: Partial<WorkoutSession> = {}): WorkoutSession {
  const day = `2026-09-${String(20 - i).padStart(2, '0')}`;
  return {
    id: `sess_${i}`,
    userId: 'c1',
    name: `Workout ${i}`,
    startedAt: `${day}T10:00:00.000Z`,
    durationSeconds: 3600,
    status: 'completed',
    createdAt: `${day}T10:00:00.000Z`,
    updatedAt: `${day}T11:00:00.000Z`,
    ...over,
  };
}

function foodLog(id: string, date: string): FoodLog {
  return {
    id,
    userId: 'c1',
    date,
    mealSlot: 'lunch',
    name: `Meal ${id}`,
    sourceType: 'recipe',
    kcal: 500,
    proteinG: 30,
    carbsG: 50,
    fatG: 15,
    loggedAt: `${date}T12:00:00.000Z`,
    createdAt: `${date}T12:00:00.000Z`,
    updatedAt: `${date}T12:00:00.000Z`,
  };
}

function mountScreen(onOpenAi: (clientId: string) => void = () => {}): ReturnType<typeof create> {
  let tree: ReturnType<typeof create> | undefined;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <ClientDetailScreen clientId="c1" onBack={() => {}} onOpenChat={() => {}} onOpenAi={onOpenAi} />
        </ThemeProvider>
      </SafeAreaProvider>
    );
  });
  return tree!;
}

/** Collect rendered strings without JSON cycles (theme context props loop). */
function textOf(tree: ReturnType<typeof create>): string {
  const out: string[] = [];
  const seen = new Set<unknown>();
  const walk = (node: unknown) => {
    if (typeof node === 'string') {
      out.push(node);
      return;
    }
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'Provider' || k === '_owner' || k === '_store') continue;
      walk(v);
    }
  };
  walk(tree.toJSON());
  return out.join(' ');
}

function switchToDiet(tree: ReturnType<typeof create>) {
  act(() => {
    tree.root.findByType(GlassToggle).props.onChange('diet');
  });
}

beforeEach(async () => {
  await coachDb.wipe();
  await coachDb.init('coach_1');
  jest.mocked(fetchLinks).mockImplementation(() => Promise.resolve(coachDb.getLinks()));
  jest.clearAllMocks();
});

it('only offers client AI when the linked client has consented', () => {
  coachDb.setLinks([clientLink(false)]);
  const disabledTree = mountScreen();
  expect(textOf(disabledTree)).toContain('The client must enable Coach AI');
  expect(textOf(disabledTree)).not.toContain('Ask AI about Athlete');
  act(() => disabledTree.unmount());

  coachDb.setLinks([clientLink(true)]);
  const onOpenAi = jest.fn();
  const enabledTree = mountScreen(onOpenAi);
  expect(textOf(enabledTree)).toMatch(/Ask AI about\s+Athlete/);
  const buttons = enabledTree.root.findAllByType(Button);
  act(() => buttons[buttons.length - 1].props.onPress());
  expect(onOpenAi).toHaveBeenCalledWith('c1');
  act(() => enabledTree.unmount());
});

describe('ClientDetailScreen assigned toggle', () => {
  it('shows assigned templates with counts and hides foreign and deleted rows', () => {
    coachDb.upsertTemplate('c1', template({ id: 't_mine', name: 'My Push' }));
    coachDb.upsertTemplate('c1', template({ id: 't_gone', name: 'Old Plan' }));
    coachDb.deleteTemplate('c1', 't_gone');
    // Another coach's stamp must never appear.
    coachDb.applyPullRows('c1', [
      { entity: 'template', data: template({ id: 't_foreign', name: 'Foreign Plan', assignedBy: 'coach_x' }), serverSeq: 1, deletedAt: null },
    ]);
    const tree = mountScreen();
    const text = textOf(tree);
    expect(text).toContain('Assigned Workout (1)');
    expect(text).toContain('My Push');
    expect(text).not.toContain('Foreign Plan');
    expect(text).not.toContain('Old Plan');
    act(() => tree.unmount());
  });

  it('unassign removes the template and triggers a sync', () => {
    coachDb.upsertTemplate('c1', template({ id: 't_mine', name: 'My Push' }));
    const tree = mountScreen();
    expect(textOf(tree)).toContain('My Push');
    const btn = tree.root.findByProps({ accessibilityLabel: 'Unassign My Push' });
    act(() => {
      btn.props.onPress();
    });
    expect(textOf(tree)).not.toContain('My Push');
    expect(textOf(tree)).toContain('Assigned Workout (0)');
    expect(coachSync.triggerSync).toHaveBeenCalledWith('coach_unassign');
    act(() => tree.unmount());
  });

  it('caps recent workouts at 5, newest first', () => {
    for (let i = 0; i < 7; i++) coachDb.upsertSession('c1', session(i));
    const tree = mountScreen();
    const text = textOf(tree);
    expect(text).toContain('Workout 0');
    expect(text).toContain('Workout 4');
    expect(text).not.toContain('Workout 5');
    expect(text).not.toContain('Workout 6');
    act(() => tree.unmount());
  });

  it('diet tab shows assigned meals and recent meal days', () => {
    coachDb.upsertRecipe('c1', recipe({ id: 'r_mine', name: 'Power Bowl' }));
    coachDb.applyPullRows('c1', [
      { entity: 'recipe', data: recipe({ id: 'r_foreign', name: 'Foreign Meal', assignedBy: 'coach_x' }), serverSeq: 1, deletedAt: null },
    ]);
    coachDb.upsertFoodLog('c1', foodLog('f1', '2026-09-20'));
    coachDb.upsertFoodLog('c1', foodLog('f2', '2026-09-19'));
    const tree = mountScreen();
    switchToDiet(tree);
    const text = textOf(tree);
    expect(text).toContain('Assigned Diet (1)');
    expect(text).toContain('Power Bowl');
    expect(text).not.toContain('Foreign Meal');
    expect(text).toContain('2026-09-20');
    expect(text).toContain('2026-09-19');
    act(() => tree.unmount());
  });

  it('unassign removes the recipe and shows the empty states when bare', () => {
    coachDb.upsertRecipe('c1', recipe({ id: 'r_mine', name: 'Power Bowl' }));
    const tree = mountScreen();
    switchToDiet(tree);
    expect(textOf(tree)).toContain('Power Bowl');
    const btn = tree.root.findByProps({ accessibilityLabel: 'Unassign Power Bowl' });
    act(() => {
      btn.props.onPress();
    });
    const text = textOf(tree);
    expect(text).not.toContain('Power Bowl');
    expect(text).toContain('Assigned Diet (0)');
    expect(text).toContain('No meals assigned yet');
    expect(coachSync.triggerSync).toHaveBeenCalledWith('coach_unassign');
    act(() => tree.unmount());
  });

  it('shows workout empty states when nothing is assigned or performed', () => {
    const tree = mountScreen();
    const text = textOf(tree);
    expect(text).toContain('Assigned Workout (0)');
    expect(text).toContain('No workouts assigned yet');
    expect(text).toContain('No completed workouts yet');
    act(() => tree.unmount());
  });

  it('caps recent meal days at 5', () => {
    for (let i = 0; i < 7; i++) {
      const day = `2026-09-${String(20 - i).padStart(2, '0')}`;
      coachDb.upsertFoodLog('c1', foodLog(`f${i}`, day));
    }
    const tree = mountScreen();
    switchToDiet(tree);
    const text = textOf(tree);
    expect(text).toContain('2026-09-16');
    expect(text).not.toContain('2026-09-15');
    expect(text).not.toContain('2026-09-14');
    act(() => tree.unmount());
  });
});

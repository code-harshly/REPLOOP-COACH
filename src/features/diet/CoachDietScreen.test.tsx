import { create, act } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../../theme/tokens';
import { CoachDietScreen } from './CoachDietScreen';
import { Button } from '../../components/ui/BasicComponents';
import { coachDb } from '../../db/coachDb';
import type { Recipe } from '../../types';

jest.mock('../../sync/coachSync', () => ({
  coachSync: {
    subscribe: jest.fn(() => () => {}),
    syncNow: jest.fn(() => Promise.resolve({ success: true, syncedCount: 0 })),
    triggerSync: jest.fn(() => Promise.resolve({ success: true, syncedCount: 0 })),
  },
}));
jest.mock('../../lib/network', () => ({
  isOnline: jest.fn(() => Promise.resolve(true)),
}));

import { isOnline } from '../../lib/network';

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const now = '2026-09-20T10:00:00.000Z';

function recipe(): Recipe {
  return {
    id: 'rec_1',
    userId: 'coach_1',
    name: 'Power Bowl',
    totalGrams: 400,
    totalKcal: 600,
    totalProteinG: 40,
    totalCarbsG: 60,
    totalFatG: 20,
    items: [],
    createdAt: now,
    updatedAt: now,
  };
}

function activeLink(clientId: string) {
  return {
    coachId: 'coach_1',
    clientId,
    status: 'active' as const,
    invitedBy: 'client' as const,
    sharingScope: [],
    aiDataProcessing: false,
    activatedAt: '2026-09-01T00:00:00.000Z',
    expiresAt: '2999-01-01T00:00:00.000Z',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  };
}

/** Collect rendered text by walking host children only. */
function textOf(tree: ReturnType<typeof create>): string {
  const out: string[] = [];
  const walk = (node: any) => {
    if (typeof node === 'string') {
      out.push(node);
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (Array.isArray(node.children)) node.children.forEach(walk);
  };
  walk(tree.toJSON());
  return out.join(' ');
}

function mountScreen(): ReturnType<typeof create> {
  let tree: ReturnType<typeof create> | undefined;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <CoachDietScreen onNewMeal={() => {}} />
        </ThemeProvider>
      </SafeAreaProvider>
    );
  });
  return tree!;
}

/** Cycle-safe subtree text (theme context props loop JSON.stringify). */
function childText(node: any, seen = new Set<unknown>()): string {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object' || seen.has(node)) return '';
  seen.add(node);
  if (Array.isArray(node)) return node.map((c) => childText(c, seen)).join(' ');
  return childText(node.children ?? node.props?.children, seen);
}

/** Open the meal detail, tap Share, then pick the first listed client. */
async function shareWithFirstClient(tree: ReturnType<typeof create>) {
  const mealRow = tree.root.findAll(
    (n: any) => typeof n.props?.onPress === 'function' && childText(n).includes('Power Bowl')
  )[0];
  expect(mealRow).toBeTruthy();
  act(() => {
    mealRow.props.onPress();
  });
  const shareBtn = tree.root
    .findAllByType(Button)
    .find((b) => childText(b).includes('Share with Client'));
  expect(shareBtn).toBeTruthy();
  act(() => {
    shareBtn!.props.onPress();
  });
  // ClientPickerPopup lists live links; no profiles seeded so rows read Athlete.
  // Exclude the meal row (contains Power Bowl, not Athlete).
  const clientBtn = tree.root.findAll(
    (n: any) => typeof n.props?.onPress === 'function' && childText(n).includes('Athlete')
  )[0];
  expect(clientBtn).toBeTruthy();
  await act(async () => {
    await clientBtn.props.onPress();
  });
}

beforeEach(async () => {
  await coachDb.wipe();
  await coachDb.init('coach_1');
  jest.clearAllMocks();
  (isOnline as jest.Mock).mockResolvedValue(true);
  coachDb.setLinks([activeLink('c1')]);
  coachDb.upsertLibraryRecipe(recipe());
});

describe('CoachDietScreen Explore-style cards', () => {
  it('renders the kcal badge, macro pills and an inline Share button', () => {
    const tree = mountScreen();
    const text = textOf(tree);
    expect(text).toContain('Power Bowl');
    expect(text).toContain('KCAL');
    expect(text).toContain('P 40g');
    const shareBtn = tree.root
      .findAllByType(Button)
      .find((b) => childText(b).trim() === 'Share');
    expect(shareBtn).toBeTruthy();
    act(() => tree.unmount());
  });

  it('shares straight from the card without opening detail', async () => {
    const tree = mountScreen();
    const shareBtn = tree.root
      .findAllByType(Button)
      .find((b) => childText(b).trim() === 'Share');
    act(() => {
      shareBtn!.props.onPress();
    });
    const clientBtn = tree.root.findAll(
      (n: any) => typeof n.props?.onPress === 'function' && childText(n).includes('Athlete')
    )[0];
    expect(clientBtn).toBeTruthy();
    await act(async () => {
      await clientBtn.props.onPress();
    });
    expect(coachDb.getRecipes('c1').map((r) => r.name)).toContain('Power Bowl');
    act(() => tree.unmount());
  });

  it('shows real macro fractions in the detail sheet', () => {
    const tree = mountScreen();
    const mealRow = tree.root.findAll(
      (n: any) => typeof n.props?.onPress === 'function' && childText(n).includes('Power Bowl')
    )[0];
    act(() => {
      mealRow.props.onPress();
    });
    const text = textOf(tree);
    // Stat pills: kcal, protein, item count.
    expect(text).toContain('600 kcal');
    expect(text).toContain('P 40g');
    act(() => tree.unmount());
  });
});

describe('CoachDietScreen offline/online assignment', () => {
  it('shares the meal when online', async () => {
    const tree = mountScreen();
    await shareWithFirstClient(tree);
    expect(coachDb.getRecipes('c1').map((r) => r.name)).toContain('Power Bowl');
    act(() => tree.unmount());
  });

  it('blocks sharing offline with a message and writes nothing', async () => {
    (isOnline as jest.Mock).mockResolvedValue(false);
    const tree = mountScreen();
    await shareWithFirstClient(tree);
    expect(coachDb.getRecipes('c1')).toHaveLength(0);
    expect(textOf(tree)).toContain('Connect to the internet to assign meals.');
    act(() => tree.unmount());
  });
});

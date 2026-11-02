import { create, act } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../../theme/tokens';
import { CoachWorkoutScreen } from './CoachWorkoutScreen';
import { Button } from '../../components/ui/BasicComponents';
import { Image } from 'expo-image';
import { coachDb } from '../../db/coachDb';
import type { WorkoutTemplate } from '../../types';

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

function template(): WorkoutTemplate {
  return {
    id: 'lib_1',
    userId: 'coach_1',
    name: 'Push',
    sortOrder: 0,
    exercises: [],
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

/** Cycle-safe subtree text (theme context props loop JSON.stringify). */
function childText(node: any, seen = new Set<unknown>()): string {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object' || seen.has(node)) return '';
  seen.add(node);
  if (Array.isArray(node)) return node.map((c) => childText(c, seen)).join(' ');
  return childText(node.children ?? node.props?.children, seen);
}

function mountScreen(
  onTemplateBuilderVisibilityChange?: (visible: boolean) => void
): ReturnType<typeof create> {
  let tree: ReturnType<typeof create> | undefined;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <CoachWorkoutScreen onTemplateBuilderVisibilityChange={onTemplateBuilderVisibilityChange} />
        </ThemeProvider>
      </SafeAreaProvider>
    );
  });
  return tree!;
}

/** Tap Assign on the library card, then pick the first listed client. */
async function assignToFirstClient(tree: ReturnType<typeof create>) {
  const assignBtn = tree.root
    .findAllByType(Button)
    .find((b) => childText(b).includes('Assign') && !childText(b).includes('Assigned'));
  expect(assignBtn).toBeTruthy();
  act(() => {
    assignBtn!.props.onPress();
  });
  const clientBtn = tree.root.findAll(
    (n: any) => typeof n.props?.onPress === 'function' && childText(n).includes('Athlete')
  )[0];
  expect(clientBtn).toBeTruthy();
  await act(async () => {
    await clientBtn.props.onPress();
  });
}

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

beforeEach(async () => {
  await coachDb.wipe();
  await coachDb.init('coach_1');
  jest.clearAllMocks();
  (isOnline as jest.Mock).mockResolvedValue(true);
  coachDb.setLinks([activeLink('c1')]);
  coachDb.upsertLibraryTemplate(template());
});

describe('CoachWorkoutScreen offline/online assignment', () => {
  it('reports when the template builder opens and closes', () => {
    const onVisibilityChange = jest.fn();
    const tree = mountScreen(onVisibilityChange);
    const newTemplateButton = tree.root.findAllByType(Button)
      .find((button) => childText(button).includes('New Template'));
    expect(newTemplateButton).toBeTruthy();

    act(() => newTemplateButton!.props.onPress());
    expect(onVisibilityChange).toHaveBeenLastCalledWith(true);

    const backButton = tree.root.findByProps({ accessibilityLabel: 'Back' });
    act(() => backButton.props.onPress());
    expect(onVisibilityChange).toHaveBeenLastCalledWith(false);
    act(() => tree.unmount());
  });

  it('uses the first exercise illustration as workout template artwork', () => {
    coachDb.upsertLibraryTemplate({
      ...template(),
      exercises: [{
        id: 'te_1',
        templateId: 'lib_1',
        exerciseId: 'ex_bb_bench',
        plannedSets: 3,
        sortOrder: 0,
      }],
    });
    const tree = mountScreen();
    expect(
      tree.root.findAllByType(Image).some((image) =>
        image.props.source.uri === 'https://exercise-dataset.com/images/flat/bench-press-start.webp'
      )
    ).toBe(true);
    act(() => tree.unmount());
  });

  it('assigns the template when online', async () => {
    const tree = mountScreen();
    await assignToFirstClient(tree);
    expect(coachDb.getTemplates('c1').map((t) => t.name)).toContain('Push');
    act(() => tree.unmount());
  });

  it('blocks assigning offline with a message and writes nothing', async () => {
    (isOnline as jest.Mock).mockResolvedValue(false);
    const tree = mountScreen();
    await assignToFirstClient(tree);
    expect(coachDb.getTemplates('c1')).toHaveLength(0);
    expect(textOf(tree)).toContain('Connect to the internet to assign workouts.');
    act(() => tree.unmount());
  });
});

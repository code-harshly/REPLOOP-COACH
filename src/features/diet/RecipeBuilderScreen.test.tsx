import { create, act } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../../theme/tokens';
import { RecipeBuilderScreen } from './RecipeBuilderScreen';
import { Button, Input } from '../../components/ui/BasicComponents';
import { coachDb } from '../../db/coachDb';
import { coachSync } from '../../sync/coachSync';

jest.mock('../../sync/coachSync', () => ({
  coachSync: {
    subscribe: jest.fn(() => () => {}),
    syncNow: jest.fn(() => Promise.resolve({ success: true, syncedCount: 0 })),
    triggerSync: jest.fn(() => Promise.resolve({ success: true, syncedCount: 0 })),
  },
}));

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

function mountScreen(props: { onBack?: () => void; onSaved?: (r: any) => void } = {}) {
  let tree: ReturnType<typeof create> | undefined;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <RecipeBuilderScreen onBack={props.onBack ?? (() => {})} onSaved={props.onSaved} />
        </ThemeProvider>
      </SafeAreaProvider>
    );
  });
  return tree!;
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

function typeName(tree: ReturnType<typeof create>, name: string) {
  const input = tree.root
    .findAllByType(Input)
    .find((i) => i.props.label === 'Recipe Title');
  expect(input).toBeTruthy();
  act(() => {
    input!.props.onChange(name);
  });
}

/** Search, then tap the first ingredient result. */
function addFirstResult(tree: ReturnType<typeof create>) {
  const search = tree.root
    .findAllByType(Input)
    .find((i) => i.props.placeholder === 'Search foods to add…');
  expect(search).toBeTruthy();
  act(() => {
    search!.props.onChange('a');
  });
  const addBtn = tree.root.findAll(
    (n: any) =>
      typeof n.props?.accessibilityLabel === 'string' &&
      (n.props.accessibilityLabel as string).startsWith('Add ') &&
      typeof n.props?.onPress === 'function'
  )[0];
  expect(addBtn).toBeTruthy();
  act(() => {
    addBtn.props.onPress();
  });
}

function saveButton(tree: ReturnType<typeof create>) {
  const btn = tree.root
    .findAllByType(Button)
    .find((b) => JSON.stringify(b.props.children).includes('Save Meal'));
  expect(btn).toBeTruthy();
  return btn!;
}

beforeEach(async () => {
  await coachDb.wipe();
  await coachDb.init('coach_1');
  jest.clearAllMocks();
});

describe('RecipeBuilderScreen', () => {
  it('keeps Save disabled until a name and an ingredient exist', () => {
    const tree = mountScreen();
    expect(saveButton(tree).props.disabled).toBe(true);
    typeName(tree, 'Power Oats');
    expect(saveButton(tree).props.disabled).toBe(true);
    addFirstResult(tree);
    expect(saveButton(tree).props.disabled).toBe(false);
    act(() => tree.unmount());
  });

  it('shows live totals once ingredients are added', () => {
    const tree = mountScreen();
    typeName(tree, 'Power Oats');
    addFirstResult(tree);
    const text = textOf(tree);
    expect(text).toContain('Combined Total');
    expect(text).toMatch(/kcal/);
    act(() => tree.unmount());
  });

  it('saves the meal, syncs and notifies', () => {
    const saved: any[] = [];
    const tree = mountScreen({ onSaved: (r) => saved.push(r) });
    typeName(tree, 'Power Oats');
    addFirstResult(tree);
    act(() => {
      saveButton(tree).props.onPress();
    });
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe('Power Oats');
    expect(saved[0].items).toHaveLength(1);
    expect(coachDb.getLibraryRecipes().map((r) => r.name)).toContain('Power Oats');
    expect(coachSync.triggerSync).toHaveBeenCalledWith('coach_diet_edit');
    act(() => tree.unmount());
  });

  it('going back without saving discards the draft', () => {
    let backed = 0;
    const tree = mountScreen({ onBack: () => { backed += 1; } });
    typeName(tree, 'Draft Meal');
    const back = tree.root.findByProps({ accessibilityLabel: 'Back to meals' });
    act(() => {
      back.props.onPress();
    });
    expect(backed).toBe(1);
    expect(coachDb.getLibraryRecipes()).toHaveLength(0);
    act(() => tree.unmount());
  });
});

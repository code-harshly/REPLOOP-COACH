import { create, act, ReactTestInstance } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../../theme/tokens';
import { RecipeBuilderModal } from './RecipeBuilderModal';
import { Button, Input } from '../../components/ui/BasicComponents';
import type { CustomFood, Recipe } from '../../types';

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

interface BuilderProps {
  isOpen: boolean;
  onClose: () => void;
  recipes: Recipe[];
  customFoods: CustomFood[];
  userId: string;
  onSaveRecipe: (recipe: Recipe) => void;
  onDeleteRecipe: (recipeId: string) => void;
  startCreating?: boolean;
}

const baseProps: BuilderProps = {
  isOpen: true,
  onClose: () => {},
  recipes: [],
  customFoods: [],
  userId: 'coach_1',
  onSaveRecipe: () => {},
  onDeleteRecipe: () => {},
  startCreating: true,
};

function mountModal(over: Partial<BuilderProps> = {}): ReturnType<typeof create> {
  let tree: ReturnType<typeof create> | undefined;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <RecipeBuilderModal {...baseProps} {...over} />
        </ThemeProvider>
      </SafeAreaProvider>
    );
  });
  return tree!;
}

function textOf(tree: ReturnType<typeof create>): string {
  return JSON.stringify(tree.toJSON());
}

function inputByLabel(tree: ReturnType<typeof create>, label: string) {
  return tree.root
    .findAllByType(Input)
    .find((i: ReactTestInstance) => i.props.label === label);
}

/** Collect every string leaf under a rendered node (host or composite). */
function allText(inst: { children?: unknown }): string {
  const parts: string[] = [];
  const walk = (n: unknown): void => {
    if (typeof n === 'string' || typeof n === 'number') parts.push(String(n));
    else if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === 'object' && 'children' in n) {
      walk((n as { children?: unknown }).children);
    }
  };
  walk(inst.children);
  return parts.join('');
}

function fillAndSave(tree: ReturnType<typeof create>, name: string, note?: string) {
  act(() => {
    inputByLabel(tree, 'Recipe Title')!.props.onChange(name);
    if (note !== undefined) {
      inputByLabel(tree, 'Note (optional)')!.props.onChange(note);
    }
    // Type a query so inline search results appear, then pick the first food.
    const search = tree.root
      .findAllByType(Input)
      .find((i: ReactTestInstance) => i.props.placeholder === 'Search foods to add…');
    search!.props.onChange('oats');
  });
  const pick = tree.root
    .findAll((n: ReactTestInstance) => typeof n.props?.onPress === 'function')
    .find((p: ReactTestInstance) => allText(p).includes('per 100g'));
  expect(pick).toBeTruthy();
  act(() => {
    pick!.props.onPress();
  });
  const saveBtn = tree.root
    .findAllByType(Button)
    .find((b: ReactTestInstance) => b.props.children === 'Save Meal');
  expect(saveBtn).toBeTruthy();
  act(() => {
    saveBtn!.props.onPress();
  });
}

describe('RecipeBuilderModal meal notes', () => {
  it('offers an optional note field in the creation form', () => {
    const tree = mountModal();
    const noteInput = inputByLabel(tree, 'Note (optional)');
    expect(noteInput).toBeTruthy();
    expect(noteInput!.props.multiline).toBe(true);
    act(() => {
      noteInput!.props.onChange('Soak overnight');
    });
    expect(textOf(tree)).toContain('Soak overnight');
    act(() => tree.unmount());
  });

  it('persists the typed note on the saved recipe', () => {
    const saved: Recipe[] = [];
    const tree = mountModal({ onSaveRecipe: (r: Recipe) => { saved.push(r); } });
    fillAndSave(tree, 'Power Oats', 'Top with berries');
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe('Power Oats');
    expect(saved[0].notes).toBe('Top with berries');
    expect(saved[0].items.length).toBeGreaterThan(0);
    act(() => tree.unmount());
  });

  it('omits notes when left blank', () => {
    const saved: Recipe[] = [];
    const tree = mountModal({ onSaveRecipe: (r: Recipe) => { saved.push(r); } });
    fillAndSave(tree, 'Plain Oats');
    expect(saved).toHaveLength(1);
    expect(saved[0].notes).toBeUndefined();
    act(() => tree.unmount());
  });

  it('shows a saved note in the meal list', () => {
    const now = new Date().toISOString();
    const recipes: Recipe[] = [{
      id: 'r1',
      userId: 'coach_1',
      name: 'Noted Oats',
      totalGrams: 100,
      totalKcal: 389,
      totalProteinG: 17,
      totalCarbsG: 66,
      totalFatG: 7,
      items: [],
      notes: 'Add honey after cooking',
      createdAt: now,
      updatedAt: now,
    }];
    const tree = mountModal({ recipes, startCreating: false });
    expect(textOf(tree)).toContain('Add honey after cooking');
    act(() => tree.unmount());
  });
});

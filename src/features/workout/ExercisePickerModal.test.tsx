import { create, act } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../../theme/tokens';
import { ExercisePickerModal } from './ExercisePickerModal';

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

function mountPicker(over: Partial<React.ComponentProps<typeof ExercisePickerModal>> = {}) {
  const onClose = jest.fn();
  const onSelectExercise = jest.fn();
  let tree: ReturnType<typeof create> | undefined;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <ExercisePickerModal
            isOpen
            onClose={onClose}
            onSelectExercise={onSelectExercise}
            selectedExerciseIds={[]}
            {...over}
          />
        </ThemeProvider>
      </SafeAreaProvider>
    );
  });
  return { tree: tree!, onClose, onSelectExercise };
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

function textOf(tree: ReturnType<typeof create>): string {
  return JSON.stringify(tree.toJSON());
}

function searchInput(tree: ReturnType<typeof create>) {
  const nodes = tree.root.findAll(
    (n: any) => n.props?.placeholder === 'Search exercises...' && typeof n.props?.onChangeText === 'function'
  );
  expect(nodes.length).toBeGreaterThan(0);
  return nodes[0];
}

/** Picker result rows carry the "Muscle • Equipment" meta line. */
function resultRows(tree: ReturnType<typeof create>) {
  return tree.root.findAll(
    (n: any) => typeof n.props?.onPress === 'function' && allText(n).includes(' • ')
  );
}

function pressByText(tree: ReturnType<typeof create>, text: string) {
  const nodes = tree.root.findAll(
    (n: any) => typeof n.props?.onPress === 'function' && allText(n) === text
  );
  expect(nodes.length).toBeGreaterThan(0);
  act(() => {
    nodes[0].props.onPress();
  });
}

function typeSearch(tree: ReturnType<typeof create>, query: string) {
  act(() => {
    searchInput(tree).props.onChangeText(query);
  });
}

/** Exact-match Text nodes (e.g. mini-stepper values like "5s"). */
function textNodes(tree: ReturnType<typeof create>, text: string) {
  return tree.root.findAll((n: any) => n.type === 'Text' && allText(n) === text);
}

describe('ExercisePickerModal lag guard', () => {
  it('renders no exercise rows until searching or filtering', () => {
    const { tree } = mountPicker();
    expect(resultRows(tree)).toHaveLength(0);
    expect(textOf(tree)).toContain('Find your exercise');
    expect(textOf(tree)).not.toContain('Bench Press (Barbell)');
    act(() => tree.unmount());
  });

  it('renders matches once the coach types', () => {
    const { tree } = mountPicker();
    typeSearch(tree, 'bench');
    const rows = resultRows(tree);
    expect(rows.length).toBeGreaterThan(0);
    expect(textOf(tree)).toContain('Bench Press (Barbell)');
    act(() => tree.unmount());
  });

  it('browsing a muscle chip alone renders that group', () => {
    const { tree } = mountPicker();
    pressByText(tree, 'Chest');
    const rows = resultRows(tree);
    expect(rows.length).toBeGreaterThan(0);
    expect(textOf(tree)).toContain('Bench Press (Barbell)');
    expect(textOf(tree)).not.toContain('Barbell Deadlift');
    act(() => tree.unmount());
  });

  it('caps rendered rows at 40 with a narrowing hint', () => {
    const { tree } = mountPicker();
    typeSearch(tree, 'a');
    expect(resultRows(tree)).toHaveLength(40);
    expect(textOf(tree)).toContain('Showing first');
    expect(textOf(tree)).toContain('keep typing to narrow');
    act(() => tree.unmount());
  });

  it('resets the query on close so reopening starts idle', () => {
    const { tree, onClose } = mountPicker();
    typeSearch(tree, 'bench');
    expect(resultRows(tree).length).toBeGreaterThan(0);
    pressByText(tree, 'Done');
    expect(onClose).toHaveBeenCalled();
    expect(searchInput(tree).props.value).toBe('');
    expect(resultRows(tree)).toHaveLength(0);
    act(() => tree.unmount());
  });
});

describe('ExercisePickerModal sets/reps', () => {
  it('adds with the 3x8 default', () => {
    const { tree, onSelectExercise } = mountPicker();
    typeSearch(tree, 'bench');
    const addBtn = tree.root.findByProps({ accessibilityLabel: 'Add Bench Press (Barbell) to template' });
    act(() => {
      addBtn.props.onPress();
    });
    expect(onSelectExercise).toHaveBeenCalledTimes(1);
    expect(onSelectExercise.mock.calls[0][0].id).toBe('ex_bb_bench');
    expect(onSelectExercise.mock.calls[0][1]).toEqual({ sets: 3, reps: 8 });
    act(() => tree.unmount());
  });

  it('row steppers set the prescription sent on add', () => {
    const { tree, onSelectExercise } = mountPicker();
    typeSearch(tree, 'bench');
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'More sets for Bench Press (Barbell)' }).props.onPress();
      tree.root.findByProps({ accessibilityLabel: 'More sets for Bench Press (Barbell)' }).props.onPress();
      tree.root.findByProps({ accessibilityLabel: 'More reps for Bench Press (Barbell)' }).props.onPress();
    });
    const addBtn = tree.root.findByProps({ accessibilityLabel: 'Add Bench Press (Barbell) to template' });
    act(() => {
      addBtn.props.onPress();
    });
    expect(onSelectExercise.mock.calls[0][1]).toEqual({ sets: 5, reps: 9 });
    act(() => tree.unmount());
  });

  it('remembers the last prescription for untouched rows', () => {
    const { tree, onSelectExercise } = mountPicker();
    typeSearch(tree, 'bench');
    expect(textNodes(tree, '5s')).toHaveLength(0);
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'More sets for Bench Press (Barbell)' }).props.onPress();
      tree.root.findByProps({ accessibilityLabel: 'More sets for Bench Press (Barbell)' }).props.onPress();
    });
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Add Bench Press (Barbell) to template' }).props.onPress();
    });
    expect(onSelectExercise.mock.calls[0][1]).toEqual({ sets: 5, reps: 8 });
    // Untouched rows now pre-fill 5 sets from the last add.
    expect(textNodes(tree, '5s').length).toBeGreaterThan(1);
    act(() => tree.unmount());
  });

  it('closing resets the remembered prescription to 3x8', () => {
    const { tree } = mountPicker();
    typeSearch(tree, 'bench');
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'More sets for Bench Press (Barbell)' }).props.onPress();
      tree.root.findByProps({ accessibilityLabel: 'More sets for Bench Press (Barbell)' }).props.onPress();
    });
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Add Bench Press (Barbell) to template' }).props.onPress();
    });
    expect(textNodes(tree, '5s').length).toBeGreaterThan(0);
    pressByText(tree, 'Done');
    typeSearch(tree, 'bench');
    expect(textNodes(tree, '5s')).toHaveLength(0);
    expect(textNodes(tree, '3s').length).toBeGreaterThan(0);
    act(() => tree.unmount());
  });
});

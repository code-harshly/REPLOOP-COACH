import { create, act } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../../theme/tokens';
import { ExercisePickerScreen } from './ExercisePickerScreen';
import { Image } from 'expo-image';
import { EXERCISE_LIBRARY } from '../../data/exercises';

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

function mountPicker(over: Partial<React.ComponentProps<typeof ExercisePickerScreen>> = {}) {
  const onClose = jest.fn();
  const onSelectExercise = jest.fn();
  let tree: ReturnType<typeof create> | undefined;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <ExercisePickerScreen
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

function openDetails(tree: ReturnType<typeof create>, name = 'Bench Press (Barbell)') {
  const detailsButton = tree.root.findByProps({ accessibilityLabel: `View details for ${name}` });
  act(() => detailsButton.props.onPress());
}

/** Exact-match Text nodes (e.g. mini-stepper values like "5s"). */
function textNodes(tree: ReturnType<typeof create>, text: string) {
  return tree.root.findAll((n: any) => n.type === 'Text' && allText(n) === text);
}

describe('ExercisePickerScreen exercise browsing', () => {
  it('uses the full client exercise catalogue and RepDB details', () => {
    expect(EXERCISE_LIBRARY.length).toBeGreaterThan(650);
    const exercise = EXERCISE_LIBRARY.find((item) => item.name === '90/90 Hold');
    expect(exercise?.repdbId).toBe('90-90-hold');
    expect(exercise?.description).toBeTruthy();
    expect(exercise?.instructions?.length).toBeGreaterThan(0);
    expect(exercise?.tips?.length).toBeGreaterThan(0);
  });

  it('shows eight image-backed exercise suggestions before searching', () => {
    const { tree } = mountPicker();
    expect(textOf(tree)).toContain('Popular exercises');
    expect(tree.root.findByProps({ testID: 'exercise-result-card-ex_bb_bench' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'exercise-result-card-ex_incline_db_bench' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'exercise-result-card-ex_pec_deck' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'exercise-result-card-ex_bb_bent_row' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'exercise-result-card-ex_bb_squat' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'exercise-result-card-ex_bb_deadlift' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'exercise-result-card-ex_overhead_press' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'exercise-result-card-ex_lat_pulldown' })).toBeTruthy();
    expect(tree.root.findAllByType(Image).length).toBeGreaterThan(0);
    expect(tree.root.findAll((node: any) =>
      node.type === 'ScrollView' && node.props?.horizontal === true
    )).toHaveLength(0);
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

  it('shows every primary-muscle exercise first when searching for a muscle group', () => {
    const { tree } = mountPicker();
    const chestExercises = EXERCISE_LIBRARY.filter((exercise) => exercise.primaryMuscle === 'Chest');
    typeSearch(tree, 'Chest');

    const renderedIds = Array.from(new Set(tree.root.findAll(
      (node: any) => typeof node.props?.testID === 'string' &&
        node.props.testID.startsWith('exercise-result-card-')
    ).map((node: any) => node.props.testID.replace('exercise-result-card-', ''))));
    const chestIds = chestExercises.map((exercise) => exercise.id);

    expect(renderedIds.slice(0, chestIds.length)).toEqual(chestIds);
    expect(renderedIds.length).toBeGreaterThanOrEqual(chestIds.length);
    act(() => tree.unmount());
  });

  it('uses RepDB exercise illustrations in picker results when available', () => {
    const { tree } = mountPicker();
    typeSearch(tree, 'Bench Press (Barbell)');

    const image = tree.root.findAllByType(Image).find(
      (node) => node.props.source.uri ===
        'https://exercise-dataset.com/images/flat/bench-press-start.webp'
    );
    expect(image).toBeTruthy();
    expect(image?.props.cachePolicy).toBe('disk');
    act(() => tree.unmount());
  });

  it('shows two-column image cards with a separate details action', () => {
    const { tree, onSelectExercise } = mountPicker();
    typeSearch(tree, 'Bench Press (Barbell)');
    expect(tree.root.findByProps({ testID: 'exercise-result-grid' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'exercise-result-card-ex_bb_bench' })).toBeTruthy();
    expect(tree.root.findByProps({ accessibilityLabel: 'View details for Bench Press (Barbell)' })).toBeTruthy();
    expect(tree.root.findByProps({ accessibilityLabel: 'Add Bench Press (Barbell)' })).toBeTruthy();
    expect(onSelectExercise).not.toHaveBeenCalled();
    act(() => tree.unmount());
  });

  it('renders as a full-screen page instead of a native modal', () => {
    const { tree } = mountPicker();
    const screen = tree.root.findByProps({ testID: 'exercise-picker-screen' });
    expect(screen).toBeTruthy();
    expect(screen.props.style[1].paddingTop).toBeUndefined();
    expect(tree.root.findAll((node: any) => String(node.type) === 'Modal')).toHaveLength(0);
    act(() => tree.unmount());
  });

  it('opens exercise details and adds only from the explicit add button', () => {
    const { tree, onSelectExercise } = mountPicker();
    typeSearch(tree, 'Bench Press (Barbell)');
    openDetails(tree);
    const detailImage = tree.root.findAllByType(Image).find(
      (node) => node.props.accessibilityLabel === 'Bench Press (Barbell) start illustration'
    );
    expect(detailImage?.props.style.height).toBe(190);
    expect(textNodes(tree, 'Target: Chest · Triceps, Front Delts')).toHaveLength(1);
    expect(tree.root.findAll(
      (node: any) => node.type === 'Text' && allText(node).startsWith('Equipment: Barbell')
    )).toHaveLength(1);
    expect(onSelectExercise).not.toHaveBeenCalled();
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Add Bench Press (Barbell) to template' }).props.onPress();
    });
    expect(onSelectExercise).toHaveBeenCalledTimes(1);
    expect(onSelectExercise.mock.calls[0][1]).toEqual({ sets: 3, reps: 8 });
    act(() => tree.unmount());
  });

  it('shows the same RepDB exercise guidance as the client picker', () => {
    const { tree } = mountPicker();
    typeSearch(tree, '90/90 Hold');
    openDetails(tree, '90/90 Hold');
    expect(textOf(tree)).toContain('How to do it');
    expect(textOf(tree)).toContain('Form tips');
    expect(textOf(tree)).toContain('A seated hip mobility hold');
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
    expect(tree.root.findByProps({ testID: 'exercise-result-card-ex_bb_bench' })).toBeTruthy();
    act(() => tree.unmount());
  });
});

describe('ExercisePickerScreen sets/reps', () => {
  it('adds with the 3x8 default', () => {
    const { tree, onSelectExercise } = mountPicker();
    typeSearch(tree, 'bench');
    const addBtn = tree.root.findByProps({ accessibilityLabel: 'Add Bench Press (Barbell)' });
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
    openDetails(tree);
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
    openDetails(tree);
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'More sets for Bench Press (Barbell)' }).props.onPress();
      tree.root.findByProps({ accessibilityLabel: 'More sets for Bench Press (Barbell)' }).props.onPress();
    });
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Add Bench Press (Barbell) to template' }).props.onPress();
    });
    expect(onSelectExercise.mock.calls[0][1]).toEqual({ sets: 5, reps: 8 });
    act(() => tree.root.findByProps({ accessibilityLabel: 'Back to exercises' }).props.onPress());
    openDetails(tree, 'Dumbbell Bench Press');
    expect(textNodes(tree, '5 sets')).toHaveLength(1);
    act(() => tree.unmount());
  });

  it('closing resets the remembered prescription to 3x8', () => {
    const { tree } = mountPicker();
    typeSearch(tree, 'bench');
    openDetails(tree);
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'More sets for Bench Press (Barbell)' }).props.onPress();
      tree.root.findByProps({ accessibilityLabel: 'More sets for Bench Press (Barbell)' }).props.onPress();
    });
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Add Bench Press (Barbell) to template' }).props.onPress();
    });
    expect(textNodes(tree, '5 sets')).toHaveLength(1);
    act(() => tree.root.findByProps({ accessibilityLabel: 'Close exercise details' }).props.onPress());
    typeSearch(tree, 'bench');
    openDetails(tree);
    expect(textNodes(tree, '3 sets')).toHaveLength(1);
    act(() => tree.unmount());
  });
});

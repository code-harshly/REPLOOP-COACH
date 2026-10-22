import { create, act } from 'react-test-renderer';
import { BackHandler } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider } from '../../theme/tokens';
import { TemplateBuilderScreen } from './TemplateBuilderScreen';
import type { WorkoutTemplate } from '../../types';

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const now = '2026-09-20T10:00:00.000Z';

function template(over: Partial<WorkoutTemplate> = {}): WorkoutTemplate {
  return {
    id: 'tmpl_1',
    userId: 'coach_1',
    name: 'Push',
    notes: '',
    sortOrder: 0,
    exercises: [],
    createdAt: now,
    updatedAt: now,
    ...over,
  };
}

function mountBuilder(initial: WorkoutTemplate | null = null) {
  const onClose = jest.fn();
  const onSave = jest.fn();
  let tree: ReturnType<typeof create> | undefined;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider>
          <TemplateBuilderScreen
            initial={initial}
            ownerId="coach_1"
            onClose={onClose}
            onSave={onSave}
          />
        </ThemeProvider>
      </SafeAreaProvider>
    );
  });
  return { tree: tree!, onClose, onSave };
}

function pressBack(tree: ReturnType<typeof create>) {
  act(() => {
    tree.root.findByProps({ accessibilityLabel: 'Back' }).props.onPress();
  });
}

/** Rendered-text leaves under a node (children only, cycle-safe). */
function childText(inst: { children?: unknown }): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  const walk = (n: unknown): void => {
    if (typeof n === 'string' || typeof n === 'number') {
      parts.push(String(n));
      return;
    }
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) {
      n.forEach(walk);
      return;
    }
    if ('children' in n) walk((n as { children?: unknown }).children);
  };
  walk(inst.children);
  return parts.join('');
}

/** Visible-dialog text (children + props, cycle-safe). */
function allText(inst: { children?: unknown }): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  const walk = (n: unknown): void => {
    if (typeof n === 'string' || typeof n === 'number') {
      parts.push(String(n));
      return;
    }
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) {
      n.forEach(walk);
      return;
    }
    if ('children' in n) walk((n as { children?: unknown }).children);
    if ('props' in n) walk((n as { props?: unknown }).props);
  };
  walk(inst.children);
  return parts.join('');
}

function pressButton(tree: ReturnType<typeof create>, text: string) {
  const nodes = tree.root.findAll(
    (n: any) => typeof n.props?.onPress === 'function' && childText(n) === text
  );
  expect(nodes.length).toBeGreaterThan(0);
  act(() => {
    nodes[0].props.onPress();
  });
}

function visibleDialogText(tree: ReturnType<typeof create>): string {
  const modals = tree.root.findAll(
    (n: any) => String(n.type) === 'Modal' && n.props?.visible === true
  );
  return modals.map((m) => allText(m)).join(' ');
}

function typeTemplateName(tree: ReturnType<typeof create>, value: string) {
  const inputs = tree.root.findAll(
    (n: any) => n.props?.label === 'Template Name' && typeof n.props?.onChange === 'function'
  );
  expect(inputs.length).toBeGreaterThan(0);
  act(() => {
    inputs[0].props.onChange(value);
  });
}

describe('TemplateBuilderScreen back handling', () => {
  /** Latest hardwareBackPress handler (effect re-subscribes on state change). */
  function backHandler(): () => boolean {
    expect(capturedHandlers.length).toBeGreaterThan(0);
    return capturedHandlers[capturedHandlers.length - 1];
  }

  let capturedHandlers: Array<() => boolean> = [];
  const realAddEventListener = BackHandler.addEventListener;

  beforeEach(() => {
    capturedHandlers = [];
    (BackHandler as any).addEventListener = jest.fn((event: string, fn: () => boolean) => {
      if (event === 'hardwareBackPress') capturedHandlers.push(fn);
      return { remove: jest.fn() };
    });
  });

  afterEach(() => {
    (BackHandler as any).addEventListener = realAddEventListener;
  });

  it('lets the OS exit when pristine', () => {
    const { tree, onClose } = mountBuilder(null);
    let consumed = true;
    act(() => {
      consumed = backHandler()();
    });
    expect(consumed).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(visibleDialogText(tree)).not.toContain('Discard changes?');
    act(() => tree.unmount());
  });

  it('shows the discard dialog when dirty', () => {
    const { tree, onClose } = mountBuilder(null);
    typeTemplateName(tree, 'Pull Day');
    let consumed = false;
    act(() => {
      consumed = backHandler()();
    });
    expect(consumed).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(visibleDialogText(tree)).toContain('Discard changes?');
    act(() => tree.unmount());
  });

  it('dismisses the open dialog first, keeping the draft', () => {
    const { tree, onClose } = mountBuilder(null);
    typeTemplateName(tree, 'Pull Day');
    act(() => {
      backHandler()();
    });
    expect(visibleDialogText(tree)).toContain('Discard changes?');
    let consumed = false;
    act(() => {
      consumed = backHandler()();
    });
    expect(consumed).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(visibleDialogText(tree)).not.toContain('Discard changes?');
    act(() => tree.unmount());
  });

  it('closes the exercise picker before anything else', () => {
    const { tree, onClose } = mountBuilder(null);
    pressButton(tree, 'Add Exercise');
    expect(visibleDialogText(tree)).not.toContain('Discard changes?');
    let consumed = false;
    act(() => {
      consumed = backHandler()();
    });
    expect(consumed).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(visibleDialogText(tree)).not.toContain('Discard changes?');
    act(() => tree.unmount());
  });

  it('exits silently on back with a pristine blank draft', () => {
    const { tree, onClose } = mountBuilder(null);
    pressBack(tree);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(visibleDialogText(tree)).not.toContain('Discard changes?');
    act(() => tree.unmount());
  });

  it('exits silently when editing without changes', () => {
    const { tree, onClose } = mountBuilder(template());
    pressBack(tree);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(visibleDialogText(tree)).not.toContain('Discard changes?');
    act(() => tree.unmount());
  });

  it('asks on back with unsaved typing and keeps editing on cancel', () => {
    const { tree, onClose } = mountBuilder(null);
    typeTemplateName(tree, 'Pull Day');
    pressBack(tree);
    expect(onClose).not.toHaveBeenCalled();
    expect(visibleDialogText(tree)).toContain('Discard changes?');
    pressButton(tree, 'Keep editing');
    expect(onClose).not.toHaveBeenCalled();
    expect(visibleDialogText(tree)).not.toContain('Discard changes?');
    // Draft survived: the typed name is still in the form.
    const nameInputs = tree.root.findAll(
      (n: any) => n.props?.label === 'Template Name' && typeof n.props?.onChange === 'function' && 'value' in (n.props ?? {})
    );
    expect(nameInputs[0].props.value).toBe('Pull Day');
    act(() => tree.unmount());
  });

  it('discards on Go back', () => {
    const { tree, onClose } = mountBuilder(null);
    typeTemplateName(tree, 'Pull Day');
    pressBack(tree);
    expect(visibleDialogText(tree)).toContain('Discard changes?');
    pressButton(tree, 'Go back');
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });
});

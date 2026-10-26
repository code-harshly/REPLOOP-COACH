import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, BackHandler } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/tokens';
import {
  WorkoutTemplate,
  Exercise,
  TemplateExercise,
} from '../../types';
import { generateId } from '../../db/localDb';
import { EXERCISE_LIBRARY } from '../../data/exercises';
import {
  Button,
  IconButton,
  Card,
  Input,
  Screen,
  NumberInput,
} from '../../components/ui/BasicComponents';
import { SPACING } from '../../theme/spacing';
import { Dialog } from '../../components/ui/Modals';
import { ExercisePickerScreen, DEFAULT_PRESCRIPTION, type ExercisePrescription } from './ExercisePickerScreen';
import { ExerciseThumbnail } from './ExerciseThumbnail';
import {
  ChevronLeft,
  Plus,
  Trash2,
  Dumbbell,
} from 'lucide-react-native';

interface TemplateBuilderScreenProps {
  /** Null = create new; otherwise edit a copy of this template. */
  initial: WorkoutTemplate | null;
  ownerId: string;
  onClose: () => void;
  onSave: (template: WorkoutTemplate) => void;
}

function blankTemplate(ownerId: string, sortOrder: number): WorkoutTemplate {
  const now = new Date().toISOString();
  return {
    id: generateId(),
    userId: ownerId,
    name: '',
    notes: '',
    sortOrder,
    exercises: [],
    createdAt: now,
    updatedAt: now,
  };
}

export const TemplateBuilderScreen: React.FC<TemplateBuilderScreenProps> = ({
  initial,
  ownerId,
  onClose,
  onSave,
}) => {
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState<WorkoutTemplate>(() =>
    initial
      ? { ...initial, exercises: initial.exercises.map((e) => ({ ...e })) }
      : blankTemplate(ownerId, 0)
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  // Unsaved-changes guard: prompt on back only when the draft actually
  // holds something worth keeping. Pristine forms exit silently.
  const isDirty = useMemo(() => {
    if (!initial) {
      return (
        draft.name.trim() !== '' ||
        (draft.notes ?? '').trim() !== '' ||
        draft.exercises.length > 0
      );
    }
    const sameExercises =
      draft.exercises.length === initial.exercises.length &&
      draft.exercises.every((te, i) => {
        const base = initial.exercises[i];
        return (
          te.exerciseId === base.exerciseId &&
          (te.plannedSets ?? null) === (base.plannedSets ?? null) &&
          (te.plannedReps ?? null) === (base.plannedReps ?? null) &&
          (te.plannedWeightKg ?? null) === (base.plannedWeightKg ?? null) &&
          (te.note ?? null) === (base.note ?? null)
        );
      });
    return (
      draft.name.trim() !== initial.name.trim() ||
      (draft.notes ?? '') !== (initial.notes ?? '') ||
      !sameExercises
    );
  }, [draft, initial]);

  const handleBack = () => {
    if (isDirty) setShowDiscardConfirm(true);
    else onClose();
  };

  // Android system back: the builder is an overlay View (no nav stack), so
  // without this the OS exits straight through, skipping the discard guard.
  // Topmost layer wins: dialog first, then picker, then the guard itself.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (showDiscardConfirm) {
        setShowDiscardConfirm(false);
        return true;
      }
      if (pickerOpen) {
        setPickerOpen(false);
        return true;
      }
      if (isDirty) {
        setShowDiscardConfirm(true);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [isDirty, pickerOpen, showDiscardConfirm]);

  const patchExercise = (index: number, patch: Partial<TemplateExercise>) => {
    const updated = [...draft.exercises];
    updated[index] = { ...updated[index], ...patch };
    setDraft({ ...draft, exercises: updated });
  };

  const handleAddExercise = (exercise: Exercise, prescription: ExercisePrescription = DEFAULT_PRESCRIPTION) => {
    const te: TemplateExercise = {
      id: generateId(),
      templateId: draft.id,
      exerciseId: exercise.id,
      plannedSets: prescription.sets,
      plannedReps: prescription.reps,
      plannedWeightKg: null,
      note: null,
      sortOrder: draft.exercises.length,
    };
    setDraft({ ...draft, exercises: [...draft.exercises, te] });
  };

  const handleRemoveExercise = (index: number) => {
    setDraft({ ...draft, exercises: draft.exercises.filter((_, i) => i !== index) });
  };

  const handleSave = () => {
    if (!draft.name.trim()) return;
    const now = new Date().toISOString();
    onSave({
      ...draft,
      name: draft.name.trim(),
      exercises: draft.exercises.map((te, i) => ({ ...te, templateId: draft.id, sortOrder: i })),
      updatedAt: now,
    });
  };

  return (
    <View style={[styles.root, { backgroundColor: tokens.bg }]}>
      <Screen>
        <View style={styles.header}>
          <Pressable
            onPress={handleBack}
            accessibilityLabel="Back"
            style={[
              styles.backBtn,
              { backgroundColor: tokens.surfaceElevated, borderColor: tokens.border },
            ]}
          >
            <ChevronLeft size={20} color={tokens.textPrimary} />
          </Pressable>
          <Text style={[styles.headerTitle, { color: tokens.textPrimary }]}>
            {initial ? 'Edit Template' : 'New Template'}
          </Text>
          <Button size="sm" disabled={!draft.name.trim()} onPress={handleSave}>
            Save
          </Button>
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 12) + 48 },
          ]}
        >
          <Card style={styles.section}>
            <Input
              label="Template Name"
              placeholder="e.g. Upper Body Hypertrophy"
              value={draft.name}
              onChange={(val) => setDraft({ ...draft, name: val })}
            />
            <Input
              label="Notes"
              placeholder="Focus, progression scheme, week of cycle…"
              value={draft.notes || ''}
              onChange={(val) => setDraft({ ...draft, notes: val })}
            />
          </Card>

          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionLabel, { color: tokens.textSecondary }]}>
              EXERCISES ({draft.exercises.length})
            </Text>
          </View>

          {draft.exercises.length === 0 ? (
            <Pressable
              style={[
                styles.emptyArea,
                { borderColor: tokens.border, backgroundColor: tokens.surfaceElevated },
              ]}
              onPress={() => setPickerOpen(true)}
            >
              <Dumbbell size={28} color={tokens.textDisabled} style={{ marginBottom: 8 }} />
              <Text style={[styles.emptyTitle, { color: tokens.textPrimary }]}>
                No exercises yet
              </Text>
              <Text style={[styles.emptySub, { color: tokens.textSecondary }]}>
                Tap to browse the library, then dial in sets, reps, weight and cues per exercise.
              </Text>
            </Pressable>
          ) : (
            draft.exercises.map((te, index) => {
              const ex = EXERCISE_LIBRARY.find((e) => e.id === te.exerciseId);
              return (
                <Card key={te.id || index} style={styles.exCard}>
                  <View style={styles.exHeader}>
                    <ExerciseThumbnail name={ex?.name || 'Exercise'} images={ex?.images} size={40} />
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={[styles.exName, { color: tokens.textPrimary }]}>
                        {ex?.name || 'Exercise'}
                      </Text>
                      <Text style={[styles.exMeta, { color: tokens.textSecondary }]}>
                        {ex?.primaryMuscle || ''}{ex?.equipment ? ` • ${ex.equipment}` : ''}
                      </Text>
                    </View>
                    <IconButton
                      size="sm"
                      variant="destructive"
                      label="Remove exercise"
                      icon={<Trash2 size={14} color={tokens.destructive} />}
                      onPress={() => handleRemoveExercise(index)}
                    />
                  </View>

                  <View style={styles.prescriptionRow}>
                    <View style={{ flex: 1 }}>
                      <NumberInput
                        label="Sets"
                        value={te.plannedSets || 3}
                        onChange={(v) => patchExercise(index, { plannedSets: Math.max(1, Math.min(20, v)) })}
                        step={1}
                        min={1}
                        max={20}
                        style={{ marginBottom: 0 }}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <NumberInput
                        label="Reps"
                        value={te.plannedReps ?? 8}
                        onChange={(v) => patchExercise(index, { plannedReps: Math.max(1, Math.min(100, v)) })}
                        step={1}
                        min={1}
                        max={100}
                        style={{ marginBottom: 0 }}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <NumberInput
                        label="Weight (kg)"
                        value={te.plannedWeightKg ?? 0}
                        onChange={(v) => patchExercise(index, { plannedWeightKg: Math.max(0, Math.min(500, v)) })}
                        step={2.5}
                        min={0}
                        max={500}
                        style={{ marginBottom: 0 }}
                      />
                    </View>
                  </View>

                  <Input
                    label="Exercise note"
                    placeholder="Cue, tempo, RPE…"
                    value={te.note || ''}
                    onChange={(val) => patchExercise(index, { note: val })}
                  />
                </Card>
              );
            })
          )}

          <Button
            fullWidth
            size="lg"
            variant="secondary"
            onPress={() => setPickerOpen(true)}
            icon={<Plus size={16} color={tokens.textPrimary} />}
          >
            Add Exercise
          </Button>
        </ScrollView>
      </Screen>

      {pickerOpen ? (
        <ExercisePickerScreen
          onClose={() => setPickerOpen(false)}
          title="Add Exercise"
          selectedExerciseIds={draft.exercises.map((te) => te.exerciseId)}
          onSelectExercise={handleAddExercise}
        />
      ) : null}

      <Dialog
        isOpen={showDiscardConfirm}
        onClose={() => setShowDiscardConfirm(false)}
        title="Discard changes?"
        description="Are you sure you want to go back? Your edits will be lost."
        confirmText="Go back"
        confirmVariant="destructive"
        onConfirm={() => {
          setShowDiscardConfirm(false);
          onClose();
        }}
        cancelText="Keep editing"
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
    zIndex: 30,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: SPACING.lg,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  headerTitle: {
    flex: 1,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  scrollContent: {
    gap: 16,
  },
  section: {
    gap: 12,
  },
  sectionHeader: {
    marginTop: 4,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  emptyArea: {
    alignItems: 'center',
    padding: 28,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  emptySub: {
    fontSize: 12,
    marginTop: 4,
    textAlign: 'center',
    lineHeight: 18,
  },
  exCard: {
    gap: 12,
  },
  exHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  exName: {
    fontSize: 14,
    fontWeight: '700',
  },
  exMeta: {
    fontSize: 11,
    marginTop: 1,
  },
  prescriptionRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
});

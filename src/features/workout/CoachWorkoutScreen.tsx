import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Animated,
} from 'react-native';
import { Image } from 'expo-image';
import { useTheme } from '../../theme/tokens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WorkoutTemplate } from '../../types';
import { localDb } from '../../db/localDb';
import { coachDb } from '../../db/coachDb';
import { coachSync, type CoachSyncStatus } from '../../sync/coachSync';
import { EXERCISE_LIBRARY } from '../../data/exercises';
import {
  Button,
  IconButton,
  Card,
  Screen,
} from '../../components/ui/BasicComponents';
import { SPACING } from '../../theme/spacing';
import {
  Play,
  Plus,
  Trash2,
  Edit2,
  Copy,
  Check,
  TriangleAlert,
} from 'lucide-react-native';
import { ClientPickerPopup } from '../../components/ClientPickerPopup';
import { notifyClientOfUpdate, buildTemplateSnapshot } from '../chat/chatService';
import { TemplateBuilderScreen } from './TemplateBuilderScreen';
import { ExerciseThumbnail } from './ExerciseThumbnail';
import { isOnline } from '../../lib/network';

const AssignmentCheck: React.FC<{ visible: boolean }> = ({ visible }) => {
  const scale = React.useRef(new Animated.Value(1)).current;
  const wasVisible = React.useRef(visible);

  useEffect(() => {
    if (visible && !wasVisible.current) {
      scale.setValue(0.65);
      Animated.spring(scale, {
        toValue: 1,
        useNativeDriver: true,
        speed: 24,
        bounciness: 12,
      }).start();
    } else if (!visible) {
      scale.setValue(1);
    }
    wasVisible.current = visible;
  }, [visible, scale]);

  if (!visible) return <Play size={14} color="#000000" />;
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Check size={14} color="#000000" />
    </Animated.View>
  );
};

export const CoachWorkoutScreen: React.FC<{
  onTemplateBuilderVisibilityChange?: (visible: boolean) => void;
}> = ({ onTemplateBuilderVisibilityChange }) => {
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();

  const [, setTick] = useState(0);
  // Full-page builder for create/edit.
  const [builderOpen, setBuilderOpen] = useState(false);
  const [builderInitial, setBuilderInitial] = useState<WorkoutTemplate | null>(null);
  // Assign runs through the client picker popup: the pending library id waits
  // here until a client is chosen. Per-card progress stops silent duplicate
  // shares (every share clones a fresh id — blind re-taps used to multiply).
  const [pickerForTemplate, setPickerForTemplate] = useState<string | null>(null);
  const [assignState, setAssignState] = useState<Record<string, 'assigning' | 'done' | 'error'>>({});
  const [assignError, setAssignError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<CoachSyncStatus | null>(null);

  useEffect(() => {
    onTemplateBuilderVisibilityChange?.(builderOpen);
  }, [builderOpen, onTemplateBuilderVisibilityChange]);

  useEffect(() => {
    const unsubDb = coachDb.subscribe(() => setTick((t) => t + 1));
    const unsubSync = coachSync.subscribe((s) => setSyncStatus(s));
    return () => { unsubDb(); unsubSync(); };
  }, []);

  const libraryTemplates = coachDb.getLibraryTemplates();

  const persist = () => {
    void coachSync.triggerSync('coach_workout_edit');
  };

  const openNewTemplate = () => {
    setBuilderInitial(null);
    setBuilderOpen(true);
  };

  const openEditTemplate = (tmpl: WorkoutTemplate) => {
    setBuilderInitial(tmpl);
    setBuilderOpen(true);
  };

  const handleBuilderSave = (template: WorkoutTemplate) => {
    coachDb.upsertLibraryTemplate(template);
    setBuilderOpen(false);
    persist();
  };

  const openAssignPicker = (templateId: string) => {
    if (assignState[templateId] === 'assigning') return;
    setAssignError(null);
    setPickerForTemplate(templateId);
  };

  const handleAssignToClient = async (clientId: string) => {
    const templateId = pickerForTemplate;
    setPickerForTemplate(null);
    if (!templateId) return;
    // Assigning needs internet (the client's device must receive it now) —
    // creating/saving stays offline-first. Block early so no assigned copy
    // is written that the client can never see.
    if (!(await isOnline())) {
      setAssignState((prev) => ({ ...prev, [templateId]: 'error' }));
      setAssignError('Connect to the internet to assign workouts.');
      return;
    }
    const src = coachDb.getLibraryTemplates().find((t) => t.id === templateId);
    if (!src) {
      setAssignState((prev) => ({ ...prev, [templateId]: 'error' }));
      setAssignError('Could not assign that template. Pull to refresh and retry.');
      return;
    }
    // Same-name program already live there: update the client's copy in
    // place (keeps history links) instead of cloning a duplicate.
    const alreadyThere = coachDb
      .getTemplates(clientId)
      .some((t) => !t.deletedAt && t.name.trim().toLowerCase() === src.name.trim().toLowerCase());
    setAssignState((prev) => ({ ...prev, [templateId]: 'done' }));
    if (!alreadyThere) {
      setAssignState((prev) => ({ ...prev, [templateId]: 'assigning' }));
      try {
        coachDb.shareTemplateToClient(templateId, clientId);
      } catch {
        setAssignState((prev) => ({ ...prev, [templateId]: 'error' }));
        setAssignError('Could not assign that template. Pull to refresh and retry.');
        return;
      }
      persist();
      setAssignState((prev) => ({ ...prev, [templateId]: 'done' }));
      // Tell the client's message box about the new template (best-effort).
      void notifyClientOfUpdate(
        clientId,
        'template',
        buildTemplateSnapshot(src, (id) => EXERCISE_LIBRARY.find((e) => e.id === id)?.name)
      );
    } else {
      // Re-assign pushes the latest library edits into the client's copy
      // and posts an "updated" card to their message box (best-effort).
      try {
        const updated = coachDb.updateAssignedTemplateCopy(templateId, clientId);
        if (updated) {
          persist();
          void notifyClientOfUpdate(
            clientId,
            'template',
            buildTemplateSnapshot(updated, (id) => EXERCISE_LIBRARY.find((e) => e.id === id)?.name, 'updated')
          );
        }
      } catch {
        // Keep the Assigned ✓ state — the client's existing copy is intact.
      }
    }
    setTimeout(() => {
      setAssignState((prev) => {
        if (prev[templateId] !== 'done') return prev;
        const next = { ...prev };
        delete next[templateId];
        return next;
      });
    }, 3000);
  };

  const handleDuplicateTemplate = (templateId: string) => {
    try {
      coachDb.duplicateLibraryTemplate(templateId);
      persist();
    } catch {
      // NOT_FOUND — row vanished under us; list refresh covers it.
    }
  };

  return (
    <Screen style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={[styles.headerTitle, { color: tokens.textPrimary }]}>Workout</Text>
          <Text style={[styles.headerSubtitle, { color: tokens.textSecondary }]}>
            Build once, assign to any client
          </Text>
        </View>
        <Button
          size="sm"
          onPress={openNewTemplate}
          icon={<Plus size={14} color={tokens.onAccent} />}
        >
          New Template
        </Button>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 12) + 96 },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={syncStatus?.syncing ?? false}
            onRefresh={() => { void coachSync.syncNow(); }}
          />
        }
      >
        {syncStatus?.lastError ? (
          <View style={[styles.syncBanner, { backgroundColor: tokens.surfaceElevated, borderColor: tokens.destructive }]}>
            <TriangleAlert size={16} color={tokens.destructive} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.syncBannerTitle, { color: tokens.textPrimary }]}>
                Sync failed
              </Text>
              <Text style={[styles.syncBannerText, { color: tokens.textSecondary }]}>
                {syncStatus.lastError} Pull to retry.
              </Text>
            </View>
          </View>
        ) : null}
        {syncStatus && !syncStatus.syncing && syncStatus.pendingCount > 0 && !syncStatus.lastError ? (
          <Text style={[styles.pendingText, { color: tokens.textSecondary }]}>
            {syncStatus.pendingCount} change{syncStatus.pendingCount === 1 ? '' : 's'} waiting to sync
          </Text>
        ) : null}

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionLabel, { color: tokens.textSecondary }]}>
              TEMPLATES ({libraryTemplates.length})
            </Text>
          </View>

          {libraryTemplates.length === 0 ? (
            <Card style={styles.emptyCard}>
              <View
                style={{
                  width: 56, height: 56, borderRadius: 28,
                  alignItems: 'center', justifyContent: 'center',
                  backgroundColor: tokens.surfaceElevated,
                  borderWidth: 1, borderColor: tokens.border,
                  marginBottom: 12,
                }}
              >
                <ExerciseThumbnail name="Bench Press" size={40} />
              </View>
              <Text style={[styles.emptyTitle, { color: tokens.textPrimary }]}>
                Library is empty
              </Text>
              <Text style={[styles.emptySubtitle, { color: tokens.textSecondary }]}>
                Save your best routines here, then assign them to any client.
              </Text>
              <Button size="sm" variant="success" onPress={openNewTemplate} style={{ marginTop: 12 }}>
                New Template
              </Button>
            </Card>
          ) : (
            <View style={styles.list}>
              {libraryTemplates.map((tmpl) => {
                const state = assignState[tmpl.id];
                const busy = state === 'assigning';
                const done = state === 'done';
                const firstExercise = EXERCISE_LIBRARY.find(
                  (exercise) => exercise.id === tmpl.exercises[0]?.exerciseId
                );
                return (
                  <Card key={tmpl.id} style={styles.templateCard}>
                    <View style={[styles.templateArt, { backgroundColor: tokens.surfaceElevated }]}>
                      {firstExercise?.images?.main || firstExercise?.images?.start || firstExercise?.images?.peak ? (
                        <Image
                          source={{
                            uri: `https://exercise-dataset.com/${(
                              firstExercise.images.main ??
                              firstExercise.images.start ??
                              firstExercise.images.peak
                            )?.replace(/^\/+/, '')}`,
                          }}
                          cachePolicy="disk"
                          contentFit="cover"
                          style={StyleSheet.absoluteFill}
                          accessibilityLabel={`${firstExercise.name} workout artwork`}
                        />
                      ) : null}
                      <View style={styles.templateArtShade} />
                    </View>
                    <View style={styles.templateHeader}>
                      {firstExercise ? (
                        <ExerciseThumbnail name={firstExercise.name} images={firstExercise.images} size={44} />
                      ) : null}
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.templateName, { color: tokens.textPrimary }]}>
                          {tmpl.name}
                        </Text>
                        {tmpl.notes ? (
                          <Text style={[styles.templateNotes, { color: tokens.textSecondary }]}>
                            {tmpl.notes}
                          </Text>
                        ) : null}
                      </View>
                      <View style={styles.templateActions}>
                        <IconButton
                          size="sm"
                          label="Edit Template"
                          icon={<Edit2 size={15} color={tokens.textPrimary} />}
                          onPress={() => openEditTemplate(tmpl)}
                        />
                        <IconButton
                          size="sm"
                          label="Duplicate Template"
                          icon={<Copy size={15} color={tokens.textPrimary} />}
                          onPress={() => handleDuplicateTemplate(tmpl.id)}
                        />
                        <IconButton
                          size="sm"
                          variant="destructive"
                          label="Delete Template"
                          icon={<Trash2 size={15} color={tokens.destructive} />}
                          onPress={() => {
                            coachDb.deleteLibraryTemplate(tmpl.id);
                            persist();
                          }}
                        />
                      </View>
                    </View>

                    {/* Exercise breakdown (same detail as the client app) */}
                    {tmpl.exercises.length > 0 ? (
                      <View style={styles.templateExerciseList}>
                        {tmpl.exercises.map((te, idx) => {
                          const ex = EXERCISE_LIBRARY.find((e) => e.id === te.exerciseId);
                          return (
                            <View key={te.id || idx} style={styles.templateExerciseRow}>
                              <Text numberOfLines={1} style={[styles.templateExerciseName, { color: tokens.textSecondary }]}>
                                {ex?.name || 'Exercise'}
                              </Text>
                              <Text style={[styles.templateExerciseSets, { color: tokens.textSecondary }]}>
                                {te.plannedSets} sets
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    ) : null}

                    <Button
                      fullWidth
                      variant="success"
                      disabled={busy || done}
                      onPress={() => openAssignPicker(tmpl.id)}
                      icon={<AssignmentCheck visible={done} />}
                    >
                      {busy ? 'Assigning…' : done ? 'Assigned ✓' : 'Assign'}
                    </Button>
                    {state === 'error' && assignError ? (
                      <Text style={[styles.assignErrorText, { color: tokens.destructive }]}>
                        {assignError}
                      </Text>
                    ) : null}
                  </Card>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      <ClientPickerPopup
        isOpen={pickerForTemplate !== null}
        onClose={() => setPickerForTemplate(null)}
        title="Assign to client"
        onSelect={handleAssignToClient}
      />

      {/* Full-page template builder (sets, reps, weight, per-exercise notes) */}
      {builderOpen ? (
        <TemplateBuilderScreen
          initial={builderInitial}
          ownerId={localDb.getUser()?.id || 'coach'}
          onClose={() => setBuilderOpen(false)}
          onSave={handleBuilderSave}
        />
      ) : null}
    </Screen>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.lg,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  headerSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  scrollContent: {
    gap: 16,
  },
  section: {
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  list: {
    gap: 12,
  },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: 28,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 12,
    marginTop: 6,
    textAlign: 'center',
    lineHeight: 18,
  },
  templateCard: {
    gap: 12,
  },
  templateArt: {
    height: 112,
    marginHorizontal: -16,
    marginTop: -16,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    overflow: 'hidden',
  },
  templateArtShade: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.12)',
  },
  templateHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  templateName: {
    fontSize: 15,
    fontWeight: '800',
    flex: 1,
  },
  templateNotes: {
    fontSize: 12,
    marginTop: 2,
  },
  templateActions: {
    flexDirection: 'row',
    gap: 4,
  },
  templateExerciseList: {
    gap: 4,
    paddingVertical: 4,
  },
  templateExerciseRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  templateExerciseName: {
    fontSize: 12,
    flex: 1,
    marginRight: 8,
  },
  templateExerciseSets: {
    fontSize: 12,
    fontWeight: '500',
  },
  assignedClient: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 4,
  },
  assignedCard: {
    gap: 4,
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
  },
  assignedTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  assignedName: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  syncBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
  },
  syncBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
  },
  syncBannerText: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 17,
  },
  pendingText: {
    fontSize: 12,
    fontWeight: '600',
  },
  assignErrorText: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
  },
});

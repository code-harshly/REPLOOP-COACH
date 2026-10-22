import React, { useState, useMemo } from 'react';
import { View, Text, StyleSheet, Pressable, TextInput, ScrollView, Dimensions } from 'react-native';
import { useTheme } from '../../theme/tokens';
import { BottomSheet } from '../../components/ui/Modals';
import { Exercise } from '../../types';
import { EXERCISE_LIBRARY } from '../../data/exercises';
import { ExerciseThumbnail } from './ExerciseThumbnail';
import { Search, X, Check, Plus, Dumbbell, Minus } from 'lucide-react-native';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

export interface ExercisePrescription {
  sets: number;
  reps: number;
}

export const DEFAULT_PRESCRIPTION: ExercisePrescription = { sets: 3, reps: 8 };
const MAX_VISIBLE_RESULTS = 40;
const MIN_SETS = 1;
const MAX_SETS = 20;
const MIN_REPS = 1;
const MAX_REPS = 100;

interface ExercisePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectExercise: (exercise: Exercise, prescription: ExercisePrescription) => void;
  selectedExerciseIds?: string[];
  title?: string;
}

export const ExercisePickerModal: React.FC<ExercisePickerModalProps> = ({
  isOpen,
  onClose,
  onSelectExercise,
  selectedExerciseIds = [],
  title = 'Add Exercise',
}) => {
  const { tokens } = useTheme();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMuscle, setSelectedMuscle] = useState<string>('All');
  const [selectedEquipment, setSelectedEquipment] = useState<string>('All');
  const [justAddedId, setJustAddedId] = useState<string | null>(null);

  const muscleList = ['All', 'Chest', 'Back', 'Shoulders', 'Quads', 'Hamstrings', 'Glutes', 'Biceps', 'Triceps', 'Core'];
  const equipmentList = ['All', 'Barbell', 'Dumbbell', 'Machine', 'Cable', 'Bodyweight'];

  const filteredExercises = useMemo(() => {
    return EXERCISE_LIBRARY.filter((ex) => {
      const matchSearch =
        searchQuery.trim() === '' ||
        ex.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        ex.primaryMuscle.toLowerCase().includes(searchQuery.toLowerCase()) ||
        ex.equipment.toLowerCase().includes(searchQuery.toLowerCase()) ||
        ex.secondaryMuscles.some((m) => m.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchMuscle = selectedMuscle === 'All' || ex.primaryMuscle === selectedMuscle;
      const matchEquip = selectedEquipment === 'All' || ex.equipment === selectedEquipment;

      return matchSearch && matchMuscle && matchEquip;
    });
  }, [searchQuery, selectedMuscle, selectedEquipment]);

  // Lag guard: the full library (SVG thumbnails included) only mounts once
  // the coach actually searches or picks a filter chip — opening the sheet
  // renders a prompt instead of ~150 rows, so there is no open delay.
  const hasActiveFilter =
    searchQuery.trim() !== '' || selectedMuscle !== 'All' || selectedEquipment !== 'All';

  // Cap rendered rows — even a broad query mounts dozens, never hundreds.
  const visibleExercises = filteredExercises.slice(0, MAX_VISIBLE_RESULTS);

  // Per-row sets/reps, pre-filled from the last add ("remember last used").
  // Rows the coach tweaked keep their own values; untouched rows follow the
  // latest prescription automatically.
  const [lastPrescription, setLastPrescription] = useState<ExercisePrescription>(DEFAULT_PRESCRIPTION);
  const [overrides, setOverrides] = useState<Record<string, ExercisePrescription>>({});
  const prescriptionFor = (id: string): ExercisePrescription =>
    overrides[id] ?? lastPrescription;

  const shiftRowPrescription = (id: string, dSets: number, dReps: number) => {
    // Delta-based functional update: rapid successive taps batch into one
    // render, so each step must chain off the previous queued value rather
    // than an absolute value baked in at render time.
    setOverrides((prev) => {
      const cur = prev[id] ?? lastPrescription;
      return {
        ...prev,
        [id]: {
          sets: Math.max(MIN_SETS, Math.min(MAX_SETS, cur.sets + dSets)),
          reps: Math.max(MIN_REPS, Math.min(MAX_REPS, cur.reps + dReps)),
        },
      };
    });
  };

  const resetPicker = () => {
    setSearchQuery('');
    setSelectedMuscle('All');
    setSelectedEquipment('All');
    setJustAddedId(null);
    setOverrides({});
    setLastPrescription(DEFAULT_PRESCRIPTION);
  };

  const handleClose = () => {
    resetPicker();
    onClose();
  };

  const handleExerciseClick = (exercise: Exercise) => {
    const prescription = prescriptionFor(exercise.id);
    onSelectExercise(exercise, prescription);
    setLastPrescription(prescription);
    setJustAddedId(exercise.id);
    setTimeout(() => {
      setJustAddedId((prev) => (prev === exercise.id ? null : prev));
    }, 1500);
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      maxHeight={Math.round(SCREEN_HEIGHT * 0.88)}
      scroll={false}
      header={
          <View style={[styles.header, { borderBottomColor: tokens.border }]}>
            <View>
              <Text style={[styles.headerTitle, { color: tokens.textPrimary }]}>{title}</Text>
              <Text style={[styles.headerSubtitle, { color: tokens.textSecondary }]}>
                {!hasActiveFilter
                  ? `${EXERCISE_LIBRARY.length} exercises — search to browse`
                  : filteredExercises.length > visibleExercises.length
                    ? `Showing ${visibleExercises.length} of ${filteredExercises.length}`
                    : `${filteredExercises.length} found`}
                {selectedExerciseIds.length > 0 && ` • ${selectedExerciseIds.length} added`}
              </Text>
            </View>
            <View style={styles.headerActions}>
              <Pressable
                onPress={handleClose}
                style={[styles.doneHeaderBtn, { backgroundColor: tokens.surfaceElevated, borderColor: tokens.border }]}
              >
                <Text style={[styles.doneHeaderBtnText, { color: tokens.textPrimary }]}>Done</Text>
              </Pressable>
              <Pressable onPress={handleClose} style={styles.closeBtn}>
                <X size={22} color={tokens.textSecondary} />
              </Pressable>
            </View>
          </View>
        }
      >

          {/* Search & Filters */}
          <View style={[styles.filtersContainer, { backgroundColor: tokens.surfaceElevated, borderBottomColor: tokens.border }]}>
            <View style={[styles.searchBox, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
              <Search size={18} color={tokens.textSecondary} style={styles.searchIcon} />
              <TextInput
                placeholder="Search exercises..."
                placeholderTextColor={tokens.textDisabled}
                value={searchQuery}
                onChangeText={setSearchQuery}
                style={[styles.searchInput, { color: tokens.textPrimary }]}
              />
              {searchQuery !== '' && (
                <Pressable onPress={() => setSearchQuery('')}>
                  <X size={16} color={tokens.textSecondary} />
                </Pressable>
              )}
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll}>
              {muscleList.map((m) => {
                const active = selectedMuscle === m;
                return (
                  <Pressable
                    key={m}
                    onPress={() => setSelectedMuscle(m)}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: active ? tokens.accent : tokens.surface,
                        borderColor: active ? tokens.accent : tokens.border,
                      }
                    ]}
                  >
                    <Text style={[styles.filterChipText, { color: active ? '#FFFFFF' : tokens.textSecondary }]}>
                      {m}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll}>
              {equipmentList.map((eq) => {
                const active = selectedEquipment === eq;
                return (
                  <Pressable
                    key={eq}
                    onPress={() => setSelectedEquipment(eq)}
                    style={[
                      styles.equipChip,
                      {
                        backgroundColor: active ? tokens.surfaceElevated : 'transparent',
                        borderColor: active ? tokens.accent : tokens.border,
                      }
                    ]}
                  >
                    <Text style={[styles.equipChipText, { color: active ? tokens.accent : tokens.textSecondary }]}>
                      {eq}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {/* Exercise List — mounted only while searching/filtering */}
          <ScrollView style={styles.listScroll} contentContainerStyle={styles.listContent}>
            {!hasActiveFilter ? (
              <View style={styles.emptyState}>
                <Dumbbell size={48} color={tokens.textSecondary} opacity={0.3} style={styles.emptyIcon} />
                <Text style={[styles.emptyTitle, { color: tokens.textPrimary }]}>Find your exercise</Text>
                <Text style={[styles.emptySubtitle, { color: tokens.textSecondary }]}>
                  Search above or pick a muscle to browse {EXERCISE_LIBRARY.length} exercises
                </Text>
              </View>
            ) : filteredExercises.length === 0 ? (
              <View style={styles.emptyState}>
                <Dumbbell size={48} color={tokens.textSecondary} opacity={0.3} style={styles.emptyIcon} />
                <Text style={[styles.emptyTitle, { color: tokens.textPrimary }]}>No exercises found</Text>
                <Text style={[styles.emptySubtitle, { color: tokens.textSecondary }]}>
                  Try adjusting your search query or muscle filter
                </Text>
              </View>
            ) : (
              <>
              {visibleExercises.map((ex) => {
                const isAlreadyAdded = selectedExerciseIds.includes(ex.id);
                const isJustAdded = justAddedId === ex.id;
                const prescription = prescriptionFor(ex.id);

                return (
                  <View
                    key={ex.id}
                    style={[
                      styles.exerciseItem,
                      {
                        backgroundColor: isJustAdded ? tokens.surfaceElevated : 'transparent',
                        borderBottomColor: tokens.border,
                      }
                    ]}
                  >
                    <Pressable
                      onPress={() => handleExerciseClick(ex)}
                      accessibilityLabel={`Add ${ex.name}`}
                      style={styles.exerciseInfo}
                    >
                      <ExerciseThumbnail name={ex.name} size={44} />
                      <View style={styles.exerciseText}>
                        <Text style={[styles.exerciseName, { color: tokens.textPrimary }]}>{ex.name}</Text>
                        <Text style={[styles.exerciseSub, { color: tokens.textSecondary }]}>
                          {ex.primaryMuscle} • {ex.equipment}
                        </Text>
                      </View>
                    </Pressable>

                    <View style={styles.exerciseAction}>
                      <View style={styles.prescRow}>
                        <View style={[styles.miniStepper, { borderColor: tokens.border }]}>
                          <Pressable
                            onPress={() => shiftRowPrescription(ex.id, -1, 0)}
                            disabled={prescription.sets <= MIN_SETS}
                            accessibilityLabel={`Fewer sets for ${ex.name}`}
                            style={[styles.miniStepperBtn, { opacity: prescription.sets <= MIN_SETS ? 0.3 : 1 }]}
                          >
                            <Minus size={12} color={tokens.textPrimary} />
                          </Pressable>
                          <Text style={[styles.miniStepperValue, { color: tokens.textPrimary }]}>
                            {prescription.sets}s
                          </Text>
                          <Pressable
                            onPress={() => shiftRowPrescription(ex.id, 1, 0)}
                            disabled={prescription.sets >= MAX_SETS}
                            accessibilityLabel={`More sets for ${ex.name}`}
                            style={[styles.miniStepperBtn, { opacity: prescription.sets >= MAX_SETS ? 0.3 : 1 }]}
                          >
                            <Plus size={12} color={tokens.textPrimary} />
                          </Pressable>
                        </View>
                        <View style={[styles.miniStepper, { borderColor: tokens.border }]}>
                          <Pressable
                            onPress={() => shiftRowPrescription(ex.id, 0, -1)}
                            disabled={prescription.reps <= MIN_REPS}
                            accessibilityLabel={`Fewer reps for ${ex.name}`}
                            style={[styles.miniStepperBtn, { opacity: prescription.reps <= MIN_REPS ? 0.3 : 1 }]}
                          >
                            <Minus size={12} color={tokens.textPrimary} />
                          </Pressable>
                          <Text style={[styles.miniStepperValue, { color: tokens.textPrimary }]}>
                            {prescription.reps}r
                          </Text>
                          <Pressable
                            onPress={() => shiftRowPrescription(ex.id, 0, 1)}
                            disabled={prescription.reps >= MAX_REPS}
                            accessibilityLabel={`More reps for ${ex.name}`}
                            style={[styles.miniStepperBtn, { opacity: prescription.reps >= MAX_REPS ? 0.3 : 1 }]}
                          >
                            <Plus size={12} color={tokens.textPrimary} />
                          </Pressable>
                        </View>
                      </View>

                      <Pressable
                        onPress={() => handleExerciseClick(ex)}
                        accessibilityLabel={`Add ${ex.name} to template`}
                      >
                      {isJustAdded ? (
                        <View style={[styles.justAddedBadge, { backgroundColor: tokens.surfaceElevated, borderColor: tokens.success, borderWidth: 1 }]}>
                          <Check size={14} color={tokens.success} />
                          <Text style={[styles.justAddedText, { color: tokens.success }]}>Added</Text>
                        </View>
                      ) : isAlreadyAdded ? (
                        <View style={[styles.addedBadge, { backgroundColor: tokens.surfaceElevated, borderColor: tokens.border }]}>
                          <Check size={12} color={tokens.textSecondary} />
                          <Text style={[styles.addedText, { color: tokens.textSecondary }]}>In Routine</Text>
                        </View>
                      ) : (
                        <View style={[styles.addBadge, { backgroundColor: tokens.surfaceElevated, borderColor: tokens.border }]}>
                          <Plus size={14} color={tokens.textPrimary} />
                          <Text style={[styles.addText, { color: tokens.textPrimary }]}>Add</Text>
                        </View>
                      )}
                      </Pressable>
                    </View>
                  </View>
                );
              })}
              {filteredExercises.length > visibleExercises.length && (
                <Text style={[styles.truncatedHint, { color: tokens.textSecondary }]}>
                  Showing first {visibleExercises.length} of {filteredExercises.length} — keep typing to narrow
                </Text>
              )}
              </>
            )}
          </ScrollView>

          {/* Footer */}
          <View style={[styles.footer, { backgroundColor: tokens.surfaceElevated, borderTopColor: tokens.border }]}>
            <Text style={[styles.footerHint, { color: tokens.textSecondary }]}>
              Set reps per exercise, then tap to add
            </Text>
            <Pressable
              onPress={handleClose}
              style={[styles.doneFooterBtn, { backgroundColor: tokens.success }]}
            >
              <Text style={styles.doneFooterBtnText}>Finish Adding</Text>
            </Pressable>
          </View>
    </BottomSheet>
  );
};

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 20,
    borderBottomWidth: 1,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
  },
  headerSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  doneHeaderBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  doneHeaderBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  closeBtn: {
    padding: 4,
  },
  filtersContainer: {
    padding: 16,
    gap: 12,
    borderBottomWidth: 1,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  filterScroll: {
    flexGrow: 0,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    marginRight: 8,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  equipChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    marginRight: 8,
  },
  equipChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  listScroll: {
    flex: 1,
  },
  listContent: {
    paddingBottom: 20,
  },
  emptyState: {
    padding: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyIcon: {
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  emptySubtitle: {
    fontSize: 13,
    textAlign: 'center',
  },
  exerciseItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
  },
  exerciseInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 12,
  },
  exerciseText: {
    flex: 1,
  },
  exerciseName: {
    fontSize: 15,
    fontWeight: '700',
  },
  exerciseSub: {
    fontSize: 12,
    marginTop: 2,
  },
  exerciseAction: {
    marginLeft: 12,
    alignItems: 'flex-end',
    gap: 8,
  },
  prescRow: {
    flexDirection: 'row',
    gap: 6,
  },
  miniStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 2,
    paddingVertical: 2,
  },
  miniStepperBtn: {
    padding: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniStepperValue: {
    fontSize: 11,
    fontWeight: '800',
    minWidth: 30,
    textAlign: 'center',
  },
  truncatedHint: {
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  justAddedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  justAddedText: {
    fontSize: 12,
    fontWeight: '800',
  },
  addedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
  },
  addedText: {
    fontSize: 11,
    fontWeight: '700',
  },
  addBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  addText: {
    fontSize: 12,
    fontWeight: '700',
  },
  footer: {
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
  },
  footerHint: {
    fontSize: 12,
    flex: 1,
    marginRight: 16,
  },
  doneFooterBtn: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 14,
  },
  doneFooterBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
});

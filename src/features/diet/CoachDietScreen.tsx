import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { useTheme } from '../../theme/tokens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Recipe } from '../../types';
import { coachDb } from '../../db/coachDb';
import { coachSync } from '../../sync/coachSync';
import {
  Button,
  Card,
  Screen,
} from '../../components/ui/BasicComponents';
import { SPACING } from '../../theme/spacing';
import { BottomSheet } from '../../components/ui/Modals';
import { ProgressRing } from '../../components/ui/DataVisuals';
import { ClientPickerPopup } from '../../components/ClientPickerPopup';
import { notifyClientOfUpdate, buildRecipeSnapshot } from '../chat/chatService';
import { isOnline } from '../../lib/network';
import { Check, ChevronRight, Plus, Share2, UtensilsCrossed } from 'lucide-react-native';

interface CoachDietScreenProps {
  onNewMeal: () => void;
}

export const CoachDietScreen: React.FC<CoachDietScreenProps> = ({ onNewMeal }) => {
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();
  const [, setTick] = useState(0);
  const [selectedMeal, setSelectedMeal] = useState<Recipe | null>(null);
  const [sharePickerOpen, setSharePickerOpen] = useState(false);
  const [shareState, setShareState] = useState<Record<string, 'sharing' | 'done'>>({});
  const [shareError, setShareError] = useState<string | null>(null);
  // Meal the share picker is acting on (list inline Share or detail footer).
  const [shareTarget, setShareTarget] = useState<Recipe | null>(null);

  useEffect(() => {
    const unsub = coachDb.subscribe(() => setTick((t) => t + 1));
    return unsub;
  }, []);

  const libraryRecipes = coachDb.getLibraryRecipes();

  const persist = () => {
    void coachSync.triggerSync('coach_diet_edit');
  };

  const openShare = (meal: Recipe) => {
    setShareError(null);
    setShareTarget(meal);
    setSharePickerOpen(true);
  };

  const handleShareMeal = async (clientId: string) => {
    const meal = shareTarget ?? selectedMeal;
    if (!meal || shareState[meal.id] === 'sharing') return;
    // Assigning needs internet (the client's device must receive it now) —
    // creating/saving stays offline-first. Block early so no assigned copy
    // is written that the client can never see.
    if (!(await isOnline())) {
      setShareError('Connect to the internet to assign meals.');
      setSharePickerOpen(false);
      return;
    }
    setShareError(null);
    setShareState((prev) => ({ ...prev, [meal.id]: 'sharing' }));
    // Same-name meal already with this client → the share reads as an update.
    const isUpdate = coachDb
      .getRecipes(clientId)
      .some((r) => !r.deletedAt && r.name.trim().toLowerCase() === meal.name.trim().toLowerCase());
    try {
      coachDb.shareRecipeToClient(meal.id, clientId);
    } catch {
      const next = { ...shareState };
      delete next[meal.id];
      setShareState(next);
      setSharePickerOpen(false);
      return;
    }
    persist();
    // Tell the client's message box about the meal (best-effort).
    void notifyClientOfUpdate(clientId, 'recipe', buildRecipeSnapshot(meal, isUpdate));
    setShareState((prev) => ({ ...prev, [meal.id]: 'done' }));
    setSharePickerOpen(false);
    setShareTarget(null);
    setSelectedMeal(null);
    setTimeout(() => {
      setShareState((prev) => {
        if (prev[meal.id] !== 'done') return prev;
        const next = { ...prev };
        delete next[meal.id];
        return next;
      });
    }, 3000);
  };

  return (
    <Screen style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={[styles.headerTitle, { color: tokens.textPrimary }]}>Meals</Text>
          <Text style={[styles.headerSubtitle, { color: tokens.textSecondary }]}>
            Build once, share with any client
          </Text>
        </View>
        <Button
          size="sm"
          onPress={onNewMeal}
          icon={<Plus size={14} color={tokens.onAccent} />}
        >
          New Meal
        </Button>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 12) + 96 },
        ]}
      >
        <Text style={[styles.sectionLabel, { color: tokens.textSecondary }]}>
          All Meals ({libraryRecipes.length})
        </Text>
        {shareError ? (
          <Text style={{ fontSize: 12, fontWeight: '600', color: tokens.destructive }}>
            {shareError}
          </Text>
        ) : null}
        {libraryRecipes.length === 0 ? (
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
              <UtensilsCrossed size={24} color={tokens.textSecondary} />
            </View>
            <Text style={[styles.emptyTitle, { color: tokens.textPrimary }]}>
              No meals yet
            </Text>
            <Text style={[styles.emptySubtitle, { color: tokens.textSecondary }]}>
              Create your first meal above, then share it with clients in one tap.
            </Text>
            <Button size="sm" variant="success" onPress={onNewMeal} style={{ marginTop: 12 }}>
              New Meal
            </Button>
          </Card>
        ) : (
          <View style={styles.list}>
            {libraryRecipes.map((r) => (
              <Card key={r.id} style={styles.mealCard}>
                <Pressable
                  onPress={() => setSelectedMeal(r)}
                  accessibilityLabel={`Open ${r.name}`}
                  style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
                >
                  <View style={styles.cardTop}>
                    <View style={[styles.kcalBadge, { backgroundColor: tokens.surfaceElevated, borderColor: tokens.border }]}>
                      <Text style={[styles.kcalValue, { color: tokens.textPrimary }]}>
                        {r.totalKcal}
                      </Text>
                      <Text style={[styles.kcalLabel, { color: tokens.textSecondary }]}>
                        KCAL
                      </Text>
                    </View>
                    <View style={styles.cardMain}>
                      <Text style={[styles.cardName, { color: tokens.textPrimary }]} numberOfLines={1}>
                        {r.name}
                      </Text>
                      {!!r.notes && (
                        <Text style={[styles.cardNotes, { color: tokens.textSecondary }]} numberOfLines={2}>
                          {r.notes}
                        </Text>
                      )}
                      <Text style={[styles.cardMeta, { color: tokens.textSecondary }]} numberOfLines={1}>
                        {r.totalKcal} kcal · {r.items.length} item{r.items.length === 1 ? '' : 's'}
                      </Text>
                    </View>
                    {shareState[r.id] === 'done' ? (
                      <Check size={16} color={tokens.success ?? tokens.accent} />
                    ) : (
                      <ChevronRight size={18} color={tokens.textDisabled} />
                    )}
                  </View>
                  <View style={styles.pillRow}>
                    {[
                      `P ${Math.round(r.totalProteinG)}g`,
                      `C ${Math.round(r.totalCarbsG)}g`,
                      `F ${Math.round(r.totalFatG)}g`,
                    ].map((label) => (
                      <View key={label} style={[styles.macroPill, { borderColor: tokens.border }]}>
                        <Text style={[styles.macroPillText, { color: tokens.textSecondary }]}>
                          {label}
                        </Text>
                      </View>
                    ))}
                  </View>
                </Pressable>
                <Button
                  size="sm"
                  variant="success"
                  fullWidth
                  onPress={() => openShare(r)}
                  icon={<Share2 size={14} color="#000000" />}
                >
                  Share
                </Button>
              </Card>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Meal detail: rings, note, ingredients, Share + Delete (fixed footer) */}
      <BottomSheet
        isOpen={selectedMeal !== null}
        onClose={() => setSelectedMeal(null)}
        title={selectedMeal?.name ?? 'Meal'}
        size="md"
        scroll={false}
      >
        {selectedMeal && (
          <View style={styles.detailFooterWrap}>
            <ScrollView
              style={styles.detailScroll}
              contentContainerStyle={styles.detailScrollContent}
              showsVerticalScrollIndicator={false}
            >
              <Card style={styles.detailRingCard}>
                <ProgressRing
                  size={120}
                  strokeWidth={10}
                  progress={1}
                  label={`${Math.round(selectedMeal.totalKcal)}`}
                  sublabel="kcal"
                  color="#EC4899"
                />
              </Card>

              <View style={styles.statRow}>
                {[
                  `${Math.round(selectedMeal.totalKcal)} kcal`,
                  `P ${Math.round(selectedMeal.totalProteinG)}g`,
                  `${selectedMeal.items.length} item${selectedMeal.items.length === 1 ? '' : 's'}`,
                ].map((s) => (
                  <View
                    key={s}
                    style={[styles.statPill, { backgroundColor: tokens.surfaceElevated, borderColor: tokens.border }]}
                  >
                    <Text style={[styles.statText, { color: tokens.textPrimary }]}>{s}</Text>
                  </View>
                ))}
              </View>

              <View style={styles.detailMacroRow}>
                {(() => {
                  const pKcal = selectedMeal.totalProteinG * 4;
                  const cKcal = selectedMeal.totalCarbsG * 4;
                  const fKcal = selectedMeal.totalFatG * 9;
                  const total = Math.max(1, pKcal + cKcal + fKcal);
                  const frac = (v: number) => Math.max(0.08, Math.min(1, v / total));
                  const macros = [
                    { name: 'Protein', value: Math.round(selectedMeal.totalProteinG), frac: frac(pKcal), color: tokens.success },
                    { name: 'Carbs', value: Math.round(selectedMeal.totalCarbsG), frac: frac(cKcal), color: '#0EA5E9' },
                    { name: 'Fat', value: Math.round(selectedMeal.totalFatG), frac: frac(fKcal), color: '#F59E0B' },
                  ];
                  return macros.map((m) => (
                    <Card key={m.name} compact style={styles.detailMacroCard}>
                      <Text style={[styles.detailMacroName, { color: tokens.textPrimary }]}>{m.name}</Text>
                      <ProgressRing
                        size={64}
                        strokeWidth={7}
                        progress={m.frac}
                        label={`${m.value}`}
                        sublabel="g"
                        color={m.color}
                      />
                    </Card>
                  ));
                })()}
              </View>

              {!!selectedMeal.notes && (
                <Text style={[styles.detailNotes, { color: tokens.textSecondary }]}>
                  {selectedMeal.notes}
                </Text>
              )}

              <Text style={[styles.detailSectionLabel, { color: tokens.textSecondary }]}>
                Ingredients ({selectedMeal.items.length})
              </Text>
              {selectedMeal.items.length === 0 ? (
                <Text style={[styles.detailEmptyHint, { color: tokens.textSecondary }]}>
                  No ingredient breakdown saved for this meal.
                </Text>
              ) : (
                <View style={styles.detailIngredientsList}>
                  {selectedMeal.items.map((it) => (
                    <View
                      key={it.id}
                      style={[
                        styles.detailIngredientRow,
                        {
                          backgroundColor: tokens.surfaceElevated,
                          borderColor: tokens.border,
                        },
                      ]}
                    >
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text
                          style={[styles.detailIngredientName, { color: tokens.textPrimary }]}
                          numberOfLines={1}
                        >
                          {it.foodName}
                        </Text>
                        <Text style={[styles.detailIngredientMeta, { color: tokens.textSecondary }]}>
                          {it.grams}g · P: {Math.round(it.proteinPer100g * it.grams / 100 * 10) / 10}g | C: {Math.round(it.carbsPer100g * it.grams / 100 * 10) / 10}g | F: {Math.round(it.fatPer100g * it.grams / 100 * 10) / 10}g
                        </Text>
                      </View>
                      <Text style={[styles.detailIngredientKcal, { color: tokens.textPrimary }]}>
                        {Math.round((it.kcalPer100g * it.grams) / 100)}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>

            <View
              style={[
                styles.detailFooter,
                {
                  borderTopColor: tokens.border,
                  backgroundColor: tokens.surface,
                },
              ]}
            >
              <Button
                fullWidth
                size="lg"
                variant="success"
                disabled={shareState[selectedMeal.id] === 'sharing'}
                onPress={() => openShare(selectedMeal)}
              >
                {shareState[selectedMeal.id] === 'sharing' ? 'Sharing…' : 'Share with Client'}
              </Button>
              <Button
                fullWidth
                variant="destructive"
                onPress={() => {
                  coachDb.deleteLibraryRecipe(selectedMeal.id);
                  persist();
                  setSelectedMeal(null);
                }}
              >
                Delete Meal
              </Button>
            </View>
          </View>
        )}
      </BottomSheet>

      <ClientPickerPopup
        isOpen={sharePickerOpen}
        onClose={() => setSharePickerOpen(false)}
        title="Share with client"
        onSelect={handleShareMeal}
      />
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
  sectionLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  list: {
    gap: 12,
  },
  mealCard: {
    gap: 8,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  kcalBadge: {
    minWidth: 60,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 14,
    alignItems: 'center',
    borderWidth: 1,
  },
  kcalValue: {
    fontSize: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  kcalLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  cardMain: {
    flex: 1,
    gap: 3,
  },
  cardName: {
    fontSize: 15,
    fontWeight: '700',
  },
  cardNotes: {
    fontSize: 12,
    marginTop: 1,
  },
  cardMeta: {
    fontSize: 11,
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  macroPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  macroPillText: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  detailFooterWrap: {
    flex: 1,
  },
  detailScroll: {
    flex: 1,
  },
  detailScrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
    gap: 12,
  },
  detailRingCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
  },
  statRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  statPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  statText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  detailMacroRow: {
    flexDirection: 'row',
    gap: 8,
  },
  detailMacroCard: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    paddingVertical: 12,
  },
  detailMacroName: {
    fontSize: 11,
    fontWeight: '700',
  },
  detailNotes: {
    fontSize: 13,
    fontStyle: 'italic',
    lineHeight: 18,
  },
  detailSectionLabel: {
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  detailEmptyHint: {
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 12,
    fontStyle: 'italic',
  },
  detailIngredientsList: {
    gap: 8,
  },
  detailIngredientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  detailIngredientName: {
    fontSize: 13,
    fontWeight: '700',
  },
  detailIngredientMeta: {
    fontSize: 10,
    marginTop: 2,
  },
  detailIngredientKcal: {
    fontSize: 14,
    fontWeight: '800',
  },
  detailFooter: {
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    gap: 8,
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
});

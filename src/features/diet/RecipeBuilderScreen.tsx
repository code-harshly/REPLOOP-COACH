import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { useTheme } from '../../theme/tokens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Recipe, CustomFood } from '../../types';
import { generateId } from '../../db/localDb';
import { coachDb } from '../../db/coachDb';
import { coachSync } from '../../sync/coachSync';
import { USDA_CACHED_FOODS } from '../../data/usdaFoods';
import {
  Button,
  Card,
  Input,
  NumberInput,
  IconButton,
  Screen,
} from '../../components/ui/BasicComponents';
import { ChevronLeft, Plus, Trash2 } from 'lucide-react-native';

/** One ingredient line, before it is persisted as a RecipeItem. */
interface DraftIngredient {
  key: string;
  foodName: string;
  grams: number;
  kcalPer100g: number;
  proteinPer100g: number;
  carbsPer100g: number;
  fatPer100g: number;
}

/** A searchable food, normalised to the per-100g shape both sources share. */
type FoodOption = Omit<DraftIngredient, 'key' | 'grams'> & { source: 'usda' | 'custom' };

const DEFAULT_SERVING_G = 100;

interface RecipeBuilderScreenProps {
  onBack: () => void;
  onSaved?: (recipe: Recipe) => void;
}

/**
 * Full-screen meal builder (create-only). Same form math as the old modal,
 * but with room to work: scrolling form, uncapped search results, live
 * totals, and a pinned footer so Save is always reachable.
 */
export const RecipeBuilderScreen: React.FC<RecipeBuilderScreenProps> = ({ onBack, onSaved }) => {
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();
  const [, setTick] = useState(0);
  const [recipeName, setRecipeName] = useState('');
  const [recipeNotes, setRecipeNotes] = useState('');
  const [ingredients, setIngredients] = useState<DraftIngredient[]>([]);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const unsub = coachDb.subscribe(() => setTick((t) => t + 1));
    return unsub;
  }, []);

  const customFoods: CustomFood[] = coachDb.getLibraryFoods();
  const coachId = coachDb.getCoachId() ?? 'coach';

  /** Built-in foods plus the coach's own custom foods, deduplicated by name. */
  const foodOptions = useMemo<FoodOption[]>(() => {
    const seen = new Set<string>();
    const out: FoodOption[] = [];
    for (const f of USDA_CACHED_FOODS) {
      const key = f.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        foodName: f.name,
        kcalPer100g: f.kcalPer100g,
        proteinPer100g: f.proteinPer100g,
        carbsPer100g: f.carbsPer100g,
        fatPer100g: f.fatPer100g,
        source: 'usda',
      });
    }
    for (const f of customFoods) {
      const key = f.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        foodName: f.name,
        kcalPer100g: f.kcalPer100g,
        proteinPer100g: f.proteinPer100g,
        carbsPer100g: f.carbsPer100g,
        fatPer100g: f.fatPer100g,
        source: 'custom',
      });
    }
    return out;
  }, [customFoods]);

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return foodOptions.slice(0, 40);
    return foodOptions
      .filter((f) => f.foodName.toLowerCase().includes(q))
      .slice(0, 40);
  }, [foodOptions, query]);

  const totals = useMemo(() => {
    let grams = 0;
    let kcal = 0;
    let protein = 0;
    let carbs = 0;
    let fat = 0;
    for (const it of ingredients) {
      grams += it.grams;
      const factor = it.grams / 100;
      kcal += it.kcalPer100g * factor;
      protein += it.proteinPer100g * factor;
      carbs += it.carbsPer100g * factor;
      fat += it.fatPer100g * factor;
    }
    return {
      totalGrams: Math.round(grams),
      totalKcal: Math.round(kcal),
      totalProteinG: Math.round(protein),
      totalCarbsG: Math.round(carbs),
      totalFatG: Math.round(fat),
    };
  }, [ingredients]);

  const canSave = recipeName.trim().length > 0 && ingredients.length > 0;

  const addIngredient = (food: FoodOption) => {
    setIngredients((prev) => [
      ...prev,
      {
        key: generateId(),
        foodName: food.foodName,
        grams: DEFAULT_SERVING_G,
        kcalPer100g: food.kcalPer100g,
        proteinPer100g: food.proteinPer100g,
        carbsPer100g: food.carbsPer100g,
        fatPer100g: food.fatPer100g,
      },
    ]);
    setQuery('');
  };

  const updateGrams = (key: string, grams: number) => {
    setIngredients((prev) => prev.map((it) => (it.key === key ? { ...it, grams } : it)));
  };

  const removeIngredient = (key: string) => {
    setIngredients((prev) => prev.filter((it) => it.key !== key));
  };

  const handleSaveRecipe = () => {
    if (!canSave) return;
    const now = new Date().toISOString();
    const id = generateId();
    const trimmedNotes = recipeNotes.trim().slice(0, 500);
    const recipe: Recipe = {
      id,
      userId: coachId,
      name: recipeName.trim(),
      ...totals,
      notes: trimmedNotes ? trimmedNotes : undefined,
      items: ingredients.map((it, idx) => ({
        id: generateId(),
        recipeId: id,
        foodName: it.foodName,
        grams: it.grams,
        kcalPer100g: it.kcalPer100g,
        proteinPer100g: it.proteinPer100g,
        carbsPer100g: it.carbsPer100g,
        fatPer100g: it.fatPer100g,
        sortOrder: idx,
      })),
      createdAt: now,
      updatedAt: now,
    };
    coachDb.upsertLibraryRecipe(recipe);
    void coachSync.triggerSync('coach_diet_edit');
    onSaved?.(recipe);
  };

  const perIngredient = (it: DraftIngredient) => {
    const factor = it.grams / 100;
    return {
      kcal: Math.round(it.kcalPer100g * factor),
      protein: Math.round(it.proteinPer100g * factor),
    };
  };

  return (
    <Screen style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Pressable
            onPress={onBack}
            accessibilityLabel="Back to meals"
            style={[
              styles.backBtn,
              { backgroundColor: tokens.surfaceElevated, borderColor: tokens.border },
            ]}
          >
            <ChevronLeft size={20} color={tokens.textPrimary} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={[styles.headerTitle, { color: tokens.textPrimary }]}>
              New Meal
            </Text>
            <Text style={[styles.headerSubtitle, { color: tokens.textSecondary }]}>
              {ingredients.length === 0
                ? 'Name it, then add ingredients'
                : `${ingredients.length} ingredient${ingredients.length === 1 ? '' : 's'} · ${totals.totalKcal} kcal`}
            </Text>
          </View>
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Input
          label="Recipe Title"
          placeholder="e.g. High Protein Power Oats"
          value={recipeName}
          onChange={setRecipeName}
        />
        <Input
          label="Note (optional)"
          placeholder="e.g. Soak oats overnight, top with berries…"
          value={recipeNotes}
          onChange={setRecipeNotes}
          multiline
          numberOfLines={3}
          maxLength={500}
        />

        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionLabel, { color: tokens.textSecondary }]}>
            Ingredients{ingredients.length > 0 ? ` (${ingredients.length})` : ''}
          </Text>
        </View>

        <Input
          placeholder="Search foods to add…"
          value={query}
          onChange={setQuery}
        />
        {query.trim().length > 0 && (
          <View style={styles.resultsList}>
            {searchResults.map((f) => (
              <Pressable
                key={`${f.source}-${f.foodName}`}
                onPress={() => addIngredient(f)}
                accessibilityLabel={`Add ${f.foodName}`}
                style={({ pressed }) => [
                  styles.pickerRow,
                  {
                    backgroundColor: pressed ? tokens.surfaceElevated : tokens.surface,
                    borderColor: tokens.border,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <View style={styles.ingredientInfo}>
                  <Text
                    style={[styles.ingredientName, { color: tokens.textPrimary }]}
                    numberOfLines={1}
                  >
                    {f.foodName}
                  </Text>
                  <Text style={[styles.ingredientMeta, { color: tokens.textSecondary }]}>
                    per 100g · {f.kcalPer100g} kcal · P {f.proteinPer100g}g
                  </Text>
                </View>
                <Plus size={16} color={tokens.accent} />
              </Pressable>
            ))}
            {searchResults.length === 0 && (
              <Text style={[styles.emptyText, { color: tokens.textSecondary }]}>
                {`No foods match "${query.trim()}".`}
              </Text>
            )}
          </View>
        )}

        {ingredients.length === 0 ? (
          <View
            style={[
              styles.emptyIngredients,
              { borderColor: tokens.border, backgroundColor: tokens.surface },
            ]}
          >
            <Text style={[styles.emptyText, { color: tokens.textSecondary }]}>
              No ingredients yet. Add foods to calculate this meal's macros.
            </Text>
          </View>
        ) : (
          <View style={styles.ingredientList}>
            {ingredients.map((it) => {
              const per = perIngredient(it);
              return (
                <View
                  key={it.key}
                  style={[
                    styles.ingredientRow,
                    { backgroundColor: tokens.surfaceElevated, borderColor: tokens.border },
                  ]}
                >
                  <View style={styles.ingredientInfo}>
                    <Text
                      style={[styles.ingredientName, { color: tokens.textPrimary }]}
                      numberOfLines={1}
                    >
                      {it.foodName}
                    </Text>
                    <Text style={[styles.ingredientMeta, { color: tokens.textSecondary }]}>
                      {per.kcal} kcal · P {per.protein}g
                    </Text>
                  </View>
                  <NumberInput
                    value={it.grams}
                    onChange={(g) => updateGrams(it.key, g)}
                    step={5}
                    min={0}
                    unit="g"
                    style={styles.gramsInput}
                  />
                  <IconButton
                    size="sm"
                    variant="destructive"
                    label={`Remove ${it.foodName}`}
                    icon={<Trash2 size={14} color="#FFFFFF" />}
                    onPress={() => removeIngredient(it.key)}
                  />
                </View>
              );
            })}
          </View>
        )}

        <Card style={styles.totalsCard}>
          <Text style={[styles.totalsLabel, { color: tokens.textSecondary }]}>
            Combined Total
          </Text>
          <Text style={[styles.totalsValue, { color: tokens.textPrimary }]}>
            {totals.totalKcal} kcal · {totals.totalGrams}g · P: {totals.totalProteinG}g | C:{' '}
            {totals.totalCarbsG}g | F: {totals.totalFatG}g
          </Text>
        </Card>
      </ScrollView>

      {/* Pinned footer: totals + save stay reachable on long lists */}
      <View
        style={[
          styles.footer,
          {
            borderTopColor: tokens.border,
            backgroundColor: tokens.surface,
            paddingBottom: Math.max(insets.bottom, 12),
          },
        ]}
      >
        {!canSave && (
          <Text style={[styles.hint, { color: tokens.textSecondary }]}>
            Name your meal and add at least one ingredient to save
          </Text>
        )}
        <Button fullWidth size="lg" variant="success" disabled={!canSave} onPress={handleSaveRecipe}>
          Save Meal
        </Button>
      </View>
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
    marginBottom: 12,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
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
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  headerSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    gap: 12,
    paddingBottom: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  resultsList: {
    gap: 6,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  emptyIngredients: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
  },
  ingredientList: {
    gap: 8,
  },
  ingredientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  ingredientInfo: {
    flex: 1,
  },
  ingredientName: {
    fontSize: 13,
    fontWeight: '600',
  },
  ingredientMeta: {
    fontSize: 11,
    marginTop: 2,
  },
  gramsInput: {
    width: 92,
  },
  totalsCard: {
    gap: 4,
  },
  totalsLabel: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  totalsValue: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  footer: {
    paddingTop: 12,
    paddingHorizontal: 0,
    borderTopWidth: 1,
    gap: 8,
  },
  hint: {
    fontSize: 12,
    textAlign: 'center',
  },
});

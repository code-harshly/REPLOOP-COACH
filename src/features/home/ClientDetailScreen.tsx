import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, RefreshControl } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { useTheme } from '../../theme/tokens';
import {
  Screen,
  Card,
  Button,
  SectionHeader,
  NumberInput,
} from '../../components/ui/BasicComponents';
import { ProgressRing, PRLineChart } from '../../components/ui/DataVisuals';
import { SPACING, BORDER_RADIUS } from '../../theme/spacing';
import { BottomSheet } from '../../components/ui/Modals';
import { GlassToggle } from '../../components/ui/GlassToggle';
import { coachDb } from '../../db/coachDb';
import { generateId } from '../../db/localDb';
import { coachSync, type CoachSyncStatus } from '../../sync/coachSync';
import { notifyClientOfUpdate, buildMacroSnapshot } from '../chat/chatService';
import { fetchLinks } from '../coach/coachService';
import { fillWeightSeries } from '../../lib/weight';
import { EXERCISE_LIBRARY } from '../../data/exercises';
import { ExerciseThumbnail } from '../workout/ExerciseThumbnail';
import { ChevronLeft, ChevronDown, ChevronRight, MessageCircle, Sparkles, Trash2 } from 'lucide-react-native';
import { toLocalDateKey, shiftDateKey } from '../../lib/dates';
import { isLinkLive } from '../../types';

const initialsOf = (name?: string) => {
  const first = name?.trim().split(' ')[0] || '';
  if (!first) return 'AT';
  return first.slice(0, 2).toUpperCase();
};

interface ClientDetailScreenProps {
  clientId: string;
  onBack: () => void;
  onOpenChat: (clientId: string) => void;
  onOpenAi: (clientId: string) => void;
}

export const ClientDetailScreen: React.FC<ClientDetailScreenProps> = ({
  clientId,
  onBack,
  onOpenChat,
  onOpenAi,
}) => {
  const { tokens } = useTheme();
  const [tick, setTick] = useState(0);
  const [macroRange, setMacroRange] = useState<7 | 30>(7);
  const [isTargetsOpen, setIsTargetsOpen] = useState(false);
  const [targetKcal, setTargetKcal] = useState(2400);
  const [targetProtein, setTargetProtein] = useState(160);
  const [targetCarbs, setTargetCarbs] = useState(240);
  const [targetFat, setTargetFat] = useState(65);
  const [isVolumeOpen, setIsVolumeOpen] = useState(false);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [isDayFoodOpen, setIsDayFoodOpen] = useState(false);
  const [macroDate, setMacroDate] = useState(() => toLocalDateKey());
  const [refreshing, setRefreshing] = useState(false);
  const [assignTab, setAssignTab] = useState<'workout' | 'diet'>('workout');
  const [unassignError, setUnassignError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<CoachSyncStatus | null>(null);
  const [lastRun, setLastRun] = useState<{ rows: number; error: string | null } | null>(null);
  const wasSyncing = React.useRef(false);

  useEffect(() => {
    const unsubDb = coachDb.subscribe(() => setTick((t) => t + 1));
    const unsubSync = coachSync.subscribe((s) => {
      setSyncState(s);
      if (wasSyncing.current && !s.syncing) {
        setLastRun({ rows: s.lastPulledRows, error: s.lastError });
      }
      wasSyncing.current = s.syncing;
    });
    return () => { unsubDb(); unsubSync(); };
  }, []);

  // Refresh both data and sharing/AI-consent state on open.
  useEffect(() => {
    let cancelled = false;
    void fetchLinks()
      .then((links) => {
        if (!cancelled) coachDb.setLinks(links);
      })
      .catch(() => {
        if (!cancelled) setSyncError('Could not refresh client access settings. Pull to refresh and retry.');
      });
    void coachSync.syncNow().catch(() => {
      if (!cancelled) setSyncError('Could not sync this client. Pull to refresh and retry.');
    });
    return () => { cancelled = true; };
  }, [clientId]);

  // Reset the macro-ring day whenever a different client is opened, and
  // clamp past selection forward on midnight rollover.
  useEffect(() => {
    setMacroDate(toLocalDateKey());
  }, [clientId]);

  // Full re-pull for this client (cursor rewind + immediate sync). Recovers
  // rows skipped while RLS hid them; re-delivery re-merges via LWW.
  const handleRefresh = async () => {
    setRefreshing(true);
    setSyncError(null);
    try {
      coachDb.resetCursor(clientId);
      const [res, links] = await Promise.all([coachSync.syncNow(), fetchLinks()]);
      coachDb.setLinks(links);
      if (!res.success) setSyncError('Sync failed. Check connection and retry.');
    } catch {
      setSyncError('Sync failed. Check connection and retry.');
    } finally {
      setRefreshing(false);
    }
  };

  const profile = coachDb.getClientProfile(clientId);
  const name = profile?.name?.trim() ? profile!.name : 'Athlete';
  const todayKey = toLocalDateKey();

  // ── Macro ring day navigation (today + 6 prior days, read-only) ──
  // Same 7-day window as the client DietScreen. No future days.
  const earliestMacroDate = shiftDateKey(todayKey, -6);
  const effectiveMacroDate = macroDate > todayKey ? todayKey : macroDate < earliestMacroDate ? earliestMacroDate : macroDate;
  const canMacroGoBack = effectiveMacroDate > earliestMacroDate;
  const canMacroGoForward = effectiveMacroDate < todayKey;
  const isMacroToday = effectiveMacroDate === todayKey;
  const handleMacroDateShift = (deltaDays: number) => {
    setMacroDate((prev) => {
      const next = shiftDateKey(prev, deltaDays);
      if (next > todayKey) return todayKey;
      if (next < earliestMacroDate) return earliestMacroDate;
      return next;
    });
  };

  const completed = useMemo(
    () =>
      coachDb
        .getSessions(clientId)
        .filter((s) => s.status === 'completed' && !s.deletedAt)
        .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1)),
    // tick: recompute after every store change (pull merges, shares,
    // deletes) or the screen would keep showing pre-sync snapshots.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clientId, tick]
  );

  // ── 3. Weight ──────────────────────────────────────────────
  // Skipped days carry the last weight forward, so the graph stays flat
  // instead of jumping across gaps. tick keeps this fresh after pulls.
  const weightSeries = useMemo(() => {
    return fillWeightSeries(
      coachDb
        .getBodyMeasurements(clientId)
        .filter((m) => !m.deletedAt)
        .map((m) => ({ date: m.date, weightKg: m.weightKg }))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, tick]);
  const currentWeight = weightSeries.length > 0
    ? weightSeries[weightSeries.length - 1].value
    : profile?.weightKg || 0;

  // ── 1. Diet rings (editable targets) ───────────────────────
  const dietProfile = coachDb.getDietProfile(clientId);
  const tKcal = dietProfile?.calorieTarget || 2400;
  const tProtein = dietProfile?.proteinG || 160;
  const tCarbs = dietProfile?.carbsG || 240;
  const tFat = dietProfile?.fatG || 65;

  const dayLogs = coachDb
    .getFoodLogs(clientId, effectiveMacroDate)
    .filter((l) => !l.deletedAt);
  const dayTotals = dayLogs.reduce(
    (acc, log) => {
      acc.kcal += log.kcal;
      acc.protein += log.proteinG;
      acc.carbs += log.carbsG;
      acc.fat += log.fatG;
      return acc;
    },
    { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  );

  const openTargets = () => {
    setTargetKcal(tKcal);
    setTargetProtein(tProtein);
    setTargetCarbs(tCarbs);
    setTargetFat(tFat);
    setIsTargetsOpen(true);
  };

  const handleSaveTargets = () => {
    const now = new Date().toISOString();
    const before = dietProfile;
    coachDb.saveDietProfile(clientId, {
      id: dietProfile?.id || generateId(),
      userId: clientId,
      goal: dietProfile?.goal || 'maintenance',
      activityLevel: dietProfile?.activityLevel || 3,
      calorieTarget: targetKcal,
      proteinG: targetProtein,
      carbsG: targetCarbs,
      fatG: targetFat,
      isManualOverride: true,
      createdAt: dietProfile?.createdAt || now,
      updatedAt: now,
    });
    setIsTargetsOpen(false);
    void coachSync.triggerSync('coach_diet_edit');
    // Tell the client's message box about the macro change (best-effort).
    void notifyClientOfUpdate(
      clientId,
      'macros',
      buildMacroSnapshot(before, {
        calorieTarget: targetKcal,
        proteinG: targetProtein,
        carbsG: targetCarbs,
        fatG: targetFat,
      })
    );
  };

  // ── 2. Macro compliance ────────────────────────────────────
  const macroCompliance = useMemo(() => {
    const days: { date: string; kcal: number; protein: number }[] = [];
    for (let i = macroRange - 1; i >= 0; i--) {
      const date = shiftDateKey(todayKey, -i);
      const logs = coachDb.getFoodLogs(clientId, date).filter((l) => !l.deletedAt);
      days.push({
        date,
        kcal: Math.round(logs.reduce((s, l) => s + l.kcal, 0)),
        protein: Math.round(logs.reduce((s, l) => s + l.proteinG, 0) * 10) / 10,
      });
    }
    const loggedDays = days.filter((d) => d.kcal > 0);
    const avgProtein =
      loggedDays.length > 0
        ? Math.round((loggedDays.reduce((s, d) => s + d.protein, 0) / loggedDays.length) * 10) / 10
        : 0;
    const inTarget =
      tKcal > 0
        ? loggedDays.filter((d) => Math.abs(d.kcal - tKcal) / tKcal <= 0.1).length
        : 0;
    return {
      kcalSeries: days.map((d) => ({ date: d.date, value: d.kcal })),
      avgProtein,
      loggedDays: loggedDays.length,
      inTarget,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, macroRange, todayKey, tKcal, tick]);

  // ── 4. Training volume ─────────────────────────────────────
  const volumeTrend = useMemo(() => {
    return completed.slice(0, 12).reverse().map((s) => {
      const sets = coachDb.getSets(clientId, s.id).filter((st) => !st.deletedAt && st.type !== 'warmup');
      const vol = sets.reduce((sum, st) => sum + st.weightKg * st.reps, 0);
      return { date: s.startedAt.slice(0, 10), value: Math.round(vol) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, completed, tick]);

  const sessionExerciseSummary = (sessionId: string) => {
    const sets = coachDb.getSets(clientId, sessionId).filter((st) => !st.deletedAt);
    const byExercise = new Map<string, typeof sets>();
    for (const st of sets) {
      const list = byExercise.get(st.exerciseId) ?? [];
      list.push(st);
      byExercise.set(st.exerciseId, list);
    }
    return [...byExercise.entries()].map(([exerciseId, exSets]) => {
      const working = exSets.filter((s) => s.type !== 'warmup');
      const best = working.reduce(
        (a, b) => (b.weightKg * b.reps > a.weightKg * a.reps ? b : a),
        working[0] ?? exSets[0]
      );
      const vol = working.reduce((sum, s) => sum + s.weightKg * s.reps, 0);
      return {
        exerciseId,
        name: EXERCISE_LIBRARY.find((e) => e.id === exerciseId)?.name || 'Exercise',
        setCount: exSets.length,
        line: `${best.weightKg} kg × ${best.reps}`,
        volume: Math.round(vol),
      };
    });
  };

  const rings = [
    { key: 'protein', label: 'Protein', value: Math.round(dayTotals.protein), target: tProtein, color: tokens.success },
    { key: 'carbs', label: 'Carbs', value: Math.round(dayTotals.carbs), target: tCarbs, color: '#0EA5E9' },
    { key: 'fat', label: 'Fat', value: Math.round(dayTotals.fat), target: tFat, color: '#F59E0B' },
  ];
  const myCoachId = coachDb.getCoachId();
  const clientLink = coachDb.getLinks().find((link) => link.clientId === clientId);
  const canUseAi = !!clientLink && isLinkLive(clientLink) && clientLink.aiDataProcessing;

  // ── Assigned Workout / Diet ────────────────────────────────
  // Rows this coach stamped (assignedBy === own id); the client's own
  // routines and other coaches' stamps never show here.
  const assignedTemplates = useMemo(
    () =>
      coachDb
        .getTemplates(clientId)
        .filter((t) => !t.deletedAt && (t as any).assignedBy === myCoachId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clientId, myCoachId, tick]
  );
  const assignedRecipes = useMemo(
    () =>
      coachDb
        .getRecipes(clientId)
        .filter((r) => !r.deletedAt && (r as any).assignedBy === myCoachId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clientId, myCoachId, tick]
  );
  // Recent perf: last 5 completed sessions + last 5 logged days, compact.
  const recentSessions = useMemo(() => completed.slice(0, 5), [completed]);
  const recentMealDays = useMemo(() => {
    const byDate = new Map<string, { kcal: number; protein: number; carbs: number; fat: number; count: number }>();
    for (const l of coachDb.getFoodLogs(clientId).filter((x) => !x.deletedAt)) {
      const row = byDate.get(l.date) ?? { kcal: 0, protein: 0, carbs: 0, fat: 0, count: 0 };
      row.kcal += l.kcal;
      row.protein += l.proteinG;
      row.carbs += l.carbsG;
      row.fat += l.fatG;
      row.count += 1;
      byDate.set(l.date, row);
    }
    return [...byDate.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .slice(0, 5)
      .map(([date, totals]) => ({ date, ...totals }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, tick]);

  const sessionVolumeKg = (sessionId: string) =>
    Math.round(
      coachDb
        .getSets(clientId, sessionId)
        .filter((st) => !st.deletedAt && st.type !== 'warmup')
        .reduce((sum, st) => sum + st.weightKg * st.reps, 0)
    );

  const handleUnassignTemplate = (templateId: string) => {
    setUnassignError(null);
    try {
      coachDb.deleteTemplate(clientId, templateId);
      void coachSync.triggerSync('coach_unassign');
    } catch {
      setUnassignError('Could not unassign. Pull to refresh and retry.');
    }
  };

  const handleUnassignRecipe = (recipeId: string) => {
    setUnassignError(null);
    try {
      coachDb.deleteRecipe(clientId, recipeId);
      void coachSync.triggerSync('coach_unassign');
    } catch {
      setUnassignError('Could not unassign. Pull to refresh and retry.');
    }
  };

  return (
    <Screen>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ gap: SPACING.sectionGap, paddingBottom: 48, paddingTop: SPACING.md }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => { void handleRefresh(); }} tintColor={tokens.textSecondary} />
        }
      >
        {syncError ? (
          <Text style={{ fontSize: 12, color: tokens.destructive, textAlign: 'center' }}>
            {syncError}
          </Text>
        ) : null}
        {syncState?.syncing ? (
          <Text style={{ fontSize: 12, color: tokens.textSecondary, textAlign: 'center' }}>
            Syncing…
          </Text>
        ) : syncState?.lastError ? (
          <Text style={{ fontSize: 12, color: tokens.destructive, textAlign: 'center' }}>
            Sync failed: {syncState.lastError}
          </Text>
        ) : lastRun ? (
          <Text style={{ fontSize: 12, color: tokens.textSecondary, textAlign: 'center' }}>
            Last sync pulled {lastRun.rows} row{lastRun.rows === 1 ? '' : 's'}
          </Text>
        ) : null}
        {/* Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Pressable
              onPress={onBack}
              accessibilityLabel="Back to clients"
              style={{
                width: 40, height: 40, borderRadius: 20,
                alignItems: 'center', justifyContent: 'center',
                backgroundColor: tokens.surfaceElevated,
                borderWidth: 1, borderColor: tokens.border,
              }}
            >
              <ChevronLeft size={20} color={tokens.textPrimary} />
            </Pressable>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View
                style={{
                  width: 48, height: 48, borderRadius: 24,
                  alignItems: 'center', justifyContent: 'center',
                  backgroundColor: tokens.accent,
                  overflow: 'hidden',
                }}
              >
                {profile?.avatarUrl ? (
                  <ExpoImage
                    source={{ uri: profile.avatarUrl }}
                    style={{ width: 48, height: 48, borderRadius: 24 }}
                    contentFit="cover"
                    accessibilityLabel={`${name} profile picture`}
                  />
                ) : (
                  <Text style={{ fontWeight: '800', fontSize: 16, color: tokens.onAccent }}>
                    {initialsOf(name)}
                  </Text>
                )}
              </View>
              <View>
                <Text style={{ fontSize: 20, fontWeight: '800', color: tokens.textPrimary }} numberOfLines={1}>
                  {name}
                </Text>
                <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                  {completed.length} workouts{currentWeight > 0 ? ` · ${currentWeight} kg` : ''}
                </Text>
              </View>
            </View>
          </View>
          <Pressable
            onPress={() => onOpenChat(clientId)}
            accessibilityLabel="Message client"
            style={{
              width: 40, height: 40, borderRadius: 20,
              alignItems: 'center', justifyContent: 'center',
              backgroundColor: tokens.surfaceElevated,
              borderWidth: 1, borderColor: tokens.border,
            }}
          >
            <MessageCircle size={18} color={tokens.textPrimary} />
          </Pressable>
        </View>

        {/* 1. Diet rings (same layout as the client app: big calorie ring
            + three small macro rings; tap any ring for the selected day's food).
            Date navigator above the card steps back up to 7 days. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Pressable
            onPress={() => handleMacroDateShift(-1)}
            disabled={!canMacroGoBack}
            accessibilityLabel="Previous day"
            style={{
              width: 40, height: 40, borderRadius: 20,
              alignItems: 'center', justifyContent: 'center',
              backgroundColor: tokens.surfaceElevated,
              borderWidth: 1, borderColor: tokens.border,
              opacity: canMacroGoBack ? 1 : 0.4,
            }}
          >
            <ChevronLeft size={20} color={tokens.textPrimary} />
          </Pressable>
          <Text style={{ fontSize: 14, fontWeight: '800', color: tokens.textPrimary }}>
            {isMacroToday
              ? 'Today'
              : new Date(effectiveMacroDate + 'T00:00:00').toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  weekday: 'short',
                })}
          </Text>
          <Pressable
            onPress={() => handleMacroDateShift(1)}
            disabled={!canMacroGoForward}
            accessibilityLabel="Next day"
            style={{
              width: 40, height: 40, borderRadius: 20,
              alignItems: 'center', justifyContent: 'center',
              backgroundColor: tokens.surfaceElevated,
              borderWidth: 1, borderColor: tokens.border,
              opacity: canMacroGoForward ? 1 : 0.4,
            }}
          >
            <ChevronRight size={20} color={tokens.textPrimary} />
          </Pressable>
        </View>
        <Card style={styles.energyCard}>
          <Text style={[styles.energyLabel, { color: tokens.textSecondary }]}>
            Energy Balance
          </Text>

          <ProgressRing
            size={180}
            strokeWidth={14}
            progress={tKcal > 0 ? dayTotals.kcal / tKcal : 0}
            label={`${Math.round(dayTotals.kcal)}`}
            sublabel="Kcal Consumed"
            color="#EC4899"
            onPress={() => setIsDayFoodOpen(true)}
          />

          <View style={styles.energyStats}>
            <Text style={[styles.energyStatText, { color: tokens.textSecondary }]}>
              Consumed: <Text style={{ color: tokens.textPrimary, fontWeight: '700' }}>{Math.round(dayTotals.kcal)}</Text>
            </Text>
            <Text style={[styles.energyDivider, { color: tokens.textSecondary }]}>•</Text>
            <Text style={[styles.energyStatText, { color: tokens.textSecondary }]}>
              Target: <Text style={{ color: tokens.textPrimary, fontWeight: '700' }}>{tKcal}</Text>
              {dietProfile && dietProfile.assignedBy === myCoachId ? (
                <Text style={{ color: tokens.textSecondary }}> · set by you</Text>
              ) : null}
            </Text>
          </View>
        </Card>

        <View style={styles.macroGrid}>
          {rings.map((r) => (
            <Card key={r.key} style={styles.macroCard}>
              <Text style={[styles.macroLabel, { color: tokens.textPrimary }]}>{r.label}</Text>
              <ProgressRing
                size={80}
                strokeWidth={8}
                progress={r.target > 0 ? r.value / r.target : 0}
                label={`${r.value}`}
                sublabel="g"
                color={r.color}
                onPress={() => setIsDayFoodOpen(true)}
              />
              <Text style={[styles.macroTarget, { color: tokens.textSecondary }]}>
                Target: {r.target}g
              </Text>
            </Card>
          ))}
        </View>

        <Button fullWidth variant="secondary" onPress={openTargets}>
          Edit Targets
        </Button>

        {/* 2. Macro compliance */}
        <Card style={{ gap: SPACING.elementGap }}>
          <SectionHeader title="Macro Compliance" subtitle="Daily intake vs target" />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {([7, 30] as const).map((r) => (
              <Pressable
                key={r}
                onPress={() => setMacroRange(r)}
                style={{
                  paddingVertical: 6,
                  paddingHorizontal: 12,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: macroRange === r ? tokens.accent : tokens.border,
                  backgroundColor: macroRange === r ? tokens.accent : 'transparent',
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '700',
                    color: macroRange === r ? tokens.onAccent : tokens.textSecondary,
                  }}
                >
                  {r}d
                </Text>
              </Pressable>
            ))}
          </View>
          <PRLineChart unit="kcal" data={macroCompliance.kcalSeries} />
          <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
            {macroCompliance.loggedDays}/{macroRange} days logged
            {tKcal > 0
              ? ` · ${macroCompliance.inTarget} in target (±10%)`
              : ' · no target set'}
            {` · avg P ${macroCompliance.avgProtein}g/day`}
          </Text>
        </Card>

        {/* 3. Weight (below macro compliance) */}
        <Card style={{ gap: SPACING.elementGap }}>
          <SectionHeader
            title="Weight"
            subtitle={currentWeight > 0 ? `Current ${currentWeight} kg` : undefined}
          />
          {weightSeries.length === 0 ? (
            <Text style={{ fontSize: 13, color: tokens.textSecondary }}>
              No weight entries yet. The client logs weight from their profile.
              Just logged? Pull down to refresh.
            </Text>
          ) : (
            <PRLineChart unit="kg" data={weightSeries} />
          )}
        </Card>

        {/* 4. Training volume (tap for session breakdown) */}
        <Card style={{ gap: SPACING.elementGap }}>
          <SectionHeader title="Training Volume" subtitle="Last 12 sessions · tap for breakdown" />
          <Pressable onPress={() => { setExpandedSessionId(null); setIsVolumeOpen(true); }}>
            <PRLineChart unit="kg" data={volumeTrend} />
          </Pressable>
        </Card>

        {/* Assigned Workout / Diet toggle (above the Message button) */}
        <View style={{ gap: 12 }}>
          <GlassToggle<'workout' | 'diet'>
            options={[
              { value: 'workout', label: `Assigned Workout (${assignedTemplates.length})` },
              { value: 'diet', label: `Assigned Diet (${assignedRecipes.length})` },
            ]}
            value={assignTab}
            onChange={setAssignTab}
          />
          {unassignError ? (
            <Text style={{ fontSize: 12, color: tokens.destructive, textAlign: 'center' }}>
              {unassignError}
            </Text>
          ) : null}

          {assignTab === 'workout' ? (
            <View style={{ gap: 12 }}>
              <Card style={{ gap: SPACING.elementGap }}>
                <SectionHeader title="Assigned Templates" subtitle="Programs you assigned" />
                {assignedTemplates.length === 0 ? (
                  <Text style={{ fontSize: 13, color: tokens.textSecondary }}>
                    No workouts assigned yet — assign from the Workout tab.
                  </Text>
                ) : (
                  assignedTemplates.map((t) => {
                    const sets = t.exercises.reduce((s, e) => s + (e.plannedSets || 0), 0);
                    const firstEx = EXERCISE_LIBRARY.find((e) => e.id === t.exercises[0]?.exerciseId);
                    return (
                      <View
                        key={t.id}
                        style={{
                          flexDirection: 'row', alignItems: 'center',
                          paddingVertical: 8,
                          borderBottomWidth: 1, borderBottomColor: tokens.border,
                          gap: 10,
                        }}
                      >
                        <ExerciseThumbnail name={firstEx?.name || t.name} images={firstEx?.images} size={40} />
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 14, fontWeight: '700', color: tokens.textPrimary }} numberOfLines={1}>
                            {t.name}
                          </Text>
                          <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                            {t.exercises.length} exercises · {sets} sets
                          </Text>
                        </View>
                        <Pressable
                          onPress={() => handleUnassignTemplate(t.id)}
                          accessibilityLabel={`Unassign ${t.name}`}
                          style={{ padding: 8 }}
                        >
                          <Trash2 size={16} color={tokens.destructive} />
                        </Pressable>
                      </View>
                    );
                  })
                )}
              </Card>
              <Card style={{ gap: SPACING.elementGap }}>
                <SectionHeader title="Recent Workouts" subtitle="Last 5 performed" />
                {recentSessions.length === 0 ? (
                  <Text style={{ fontSize: 13, color: tokens.textSecondary }}>
                    No completed workouts yet.
                  </Text>
                ) : (
                  recentSessions.map((s) => (
                    <View
                      key={s.id}
                      style={{
                        flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
                        paddingVertical: 8,
                        borderBottomWidth: 1, borderBottomColor: tokens.border,
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 14, fontWeight: '700', color: tokens.textPrimary }} numberOfLines={1}>
                          {s.name}
                        </Text>
                        <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                          {s.startedAt.slice(0, 10)} · {Math.round((s.durationSeconds || 0) / 60)} min
                        </Text>
                      </View>
                      <Text style={{ fontSize: 13, fontWeight: '700', color: tokens.textPrimary }}>
                        {sessionVolumeKg(s.id).toLocaleString()} kg
                      </Text>
                    </View>
                  ))
                )}
              </Card>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              <Card style={{ gap: SPACING.elementGap }}>
                <SectionHeader title="Assigned Meals" subtitle="Meals you assigned" />
                {assignedRecipes.length === 0 ? (
                  <Text style={{ fontSize: 13, color: tokens.textSecondary }}>
                    No meals assigned yet — assign from the Diet tab.
                  </Text>
                ) : (
                  assignedRecipes.map((r) => (
                    <View
                      key={r.id}
                      style={{
                        flexDirection: 'row', alignItems: 'center',
                        paddingVertical: 8,
                        borderBottomWidth: 1, borderBottomColor: tokens.border,
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 14, fontWeight: '700', color: tokens.textPrimary }} numberOfLines={1}>
                          {r.name}
                        </Text>
                        <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                          {r.totalKcal} kcal · P {Math.round(r.totalProteinG)}g · {r.items.length} items
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => handleUnassignRecipe(r.id)}
                        accessibilityLabel={`Unassign ${r.name}`}
                        style={{ padding: 8 }}
                      >
                        <Trash2 size={16} color={tokens.destructive} />
                      </Pressable>
                    </View>
                  ))
                )}
              </Card>
              <Card style={{ gap: SPACING.elementGap }}>
                <SectionHeader title="Recent Meal Log" subtitle="Last 5 logged days" />
                {recentMealDays.length === 0 ? (
                  <Text style={{ fontSize: 13, color: tokens.textSecondary }}>
                    Nothing logged yet.
                  </Text>
                ) : (
                  recentMealDays.map((d) => (
                    <View
                      key={d.date}
                      style={{
                        flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
                        paddingVertical: 8,
                        borderBottomWidth: 1, borderBottomColor: tokens.border,
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 14, fontWeight: '700', color: tokens.textPrimary }}>
                          {d.date}
                        </Text>
                        <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                          {d.count} item{d.count === 1 ? '' : 's'} · P {Math.round(d.protein)}g · C {Math.round(d.carbs)}g · F {Math.round(d.fat)}g
                        </Text>
                      </View>
                      <Text style={{ fontSize: 13, fontWeight: '700', color: tokens.textPrimary }}>
                        {Math.round(d.kcal)} kcal
                      </Text>
                    </View>
                  ))
                )}
              </Card>
            </View>
          )}
        </View>

        <Button fullWidth size="lg" variant="success" onPress={() => onOpenChat(clientId)}>
          Message {name.split(' ')[0] || 'Client'}
        </Button>
        <Card style={{ gap: SPACING.elementGap }}>
          <SectionHeader
            title="AI Coach"
            subtitle="Ask about this client's shared training and progress data"
          />
          {canUseAi ? (
            <Button fullWidth size="lg" onPress={() => onOpenAi(clientId)}>
              <Sparkles size={17} color={tokens.onAccent} />
              {'  '}Ask AI about {name.split(' ')[0] || 'this client'}
            </Button>
          ) : (
            <Text style={{ fontSize: 13, lineHeight: 19, color: tokens.textSecondary }}>
              The client must enable Coach AI in their My Coach sharing settings before their records can be sent to Gemini.
            </Text>
          )}
        </Card>
      </ScrollView>

      {/* Targets editor */}
      <BottomSheet
        isOpen={isTargetsOpen}
        onClose={() => setIsTargetsOpen(false)}
        title={`Targets — ${name.split(' ')[0] || 'Client'}`}
        size="md"
      >
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <NumberInput label="Calories" value={targetKcal} onChange={setTargetKcal} step={50} min={1000} max={6000} />
            </View>
            <View style={{ flex: 1 }}>
              <NumberInput label="Protein (g)" value={targetProtein} onChange={setTargetProtein} step={5} min={30} max={400} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <NumberInput label="Carbs (g)" value={targetCarbs} onChange={setTargetCarbs} step={10} min={0} max={800} />
            </View>
            <View style={{ flex: 1 }}>
              <NumberInput label="Fat (g)" value={targetFat} onChange={setTargetFat} step={5} min={10} max={300} />
            </View>
          </View>
          <Button fullWidth size="lg" variant="success" onPress={handleSaveTargets}>
            Assign Targets
          </Button>
        </View>
      </BottomSheet>

      {/* Day food breakdown (from macro rings, follows selected day) */}
      <BottomSheet
        isOpen={isDayFoodOpen}
        onClose={() => setIsDayFoodOpen(false)}
        title={isMacroToday ? `Today — ${effectiveMacroDate}` : effectiveMacroDate}
        size="md"
      >
        <View style={{ gap: 12 }}>
          <Text style={{ fontSize: 13, color: tokens.textSecondary }}>
            {dayTotals.kcal} kcal · P {Math.round(dayTotals.protein)}g · C {Math.round(dayTotals.carbs)}g · F {Math.round(dayTotals.fat)}g
          </Text>
          {dayLogs.length === 0 ? (
            <Text style={{ fontSize: 13, color: tokens.textSecondary }}>Nothing logged this day.</Text>
          ) : (
            dayLogs.map((l) => (
              <View
                key={l.id}
                style={{
                  flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
                  paddingVertical: 8,
                  borderBottomWidth: 1, borderBottomColor: tokens.border,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: tokens.textPrimary }} numberOfLines={1}>
                    {l.name}
                  </Text>
                  <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                    {l.mealSlot} · P {Math.round(l.proteinG)}g · C {Math.round(l.carbsG)}g · F {Math.round(l.fatG)}g
                  </Text>
                </View>
                <Text style={{ fontSize: 13, fontWeight: '700', color: tokens.textPrimary }}>
                  {l.kcal} kcal
                </Text>
              </View>
            ))
          )}
          <Button variant="secondary" fullWidth onPress={() => setIsDayFoodOpen(false)}>
            Close
          </Button>
        </View>
      </BottomSheet>

      {/* Volume breakdown: recent sessions with per-exercise analysis */}
      <BottomSheet
        isOpen={isVolumeOpen}
        onClose={() => setIsVolumeOpen(false)}
        title="Recent Workouts"
        size="lg"
      >
        <View style={{ gap: 8 }}>
          {completed.length === 0 ? (
            <Text style={{ fontSize: 13, color: tokens.textSecondary }}>No completed workouts yet.</Text>
          ) : (
            completed.slice(0, 12).map((s) => {
              const expanded = expandedSessionId === s.id;
              const summary = expanded ? sessionExerciseSummary(s.id) : [];
              return (
                <View
                  key={s.id}
                  style={{
                    borderWidth: 1, borderColor: tokens.border, borderRadius: 14,
                    backgroundColor: tokens.surfaceElevated,
                  }}
                >
                  <Pressable
                    onPress={() => setExpandedSessionId(expanded ? null : s.id)}
                    style={{
                      flexDirection: 'row', alignItems: 'center',
                      paddingHorizontal: 12, paddingVertical: 12, gap: 8,
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 14, fontWeight: '700', color: tokens.textPrimary }} numberOfLines={1}>
                        {s.name}
                      </Text>
                      <Text style={{ fontSize: 12, color: tokens.textSecondary }}>
                        {s.startedAt.slice(0, 10)} · {Math.round((s.durationSeconds || 0) / 60)} min
                      </Text>
                    </View>
                    {expanded
                      ? <ChevronDown size={18} color={tokens.textSecondary} />
                      : <ChevronRight size={18} color={tokens.textSecondary} />}
                  </Pressable>
                  {expanded && (
                    <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 6 }}>
                      {summary.length === 0 ? (
                        <Text style={{ fontSize: 12, color: tokens.textSecondary }}>No sets logged.</Text>
                      ) : (
                        summary.map((row) => (
                          <View
                            key={row.exerciseId}
                            style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
                          >
                            <Text style={{ fontSize: 13, color: tokens.textPrimary, flex: 1 }} numberOfLines={1}>
                              {row.name} · {row.setCount} sets
                            </Text>
                            <Text style={{ fontSize: 12, fontWeight: '700', color: tokens.textSecondary }}>
                              {row.line} · {row.volume} kg
                            </Text>
                          </View>
                        ))
                      )}
                    </View>
                  )}
                </View>
              );
            })
          )}
          <Button variant="secondary" fullWidth onPress={() => setIsVolumeOpen(false)}>
            Close
          </Button>
        </View>
      </BottomSheet>
    </Screen>
  );
};

const styles = StyleSheet.create({
  energyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.xl,
    borderRadius: BORDER_RADIUS.lg,
  },
  energyLabel: {
    fontSize: 10,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: SPACING.lg,
  },
  energyStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.elementGap,
    marginTop: SPACING.lg,
  },
  energyStatText: {
    fontSize: 12,
  },
  energyDivider: {
    fontSize: 12,
    opacity: 0.5,
  },
  macroGrid: {
    flexDirection: 'row',
    gap: SPACING.elementGap,
  },
  macroCard: {
    flex: 1,
    alignItems: 'center',
    padding: SPACING.elementGap,
    gap: SPACING.sm,
    borderRadius: BORDER_RADIUS.lg,
  },
  macroLabel: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  macroTarget: {
    fontSize: 10,
    fontWeight: '600',
    marginTop: 4,
  },
});

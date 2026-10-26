import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, RefreshControl } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { useTheme } from '../../theme/tokens';
import type { CoachProfile, CoachReview, CoachStats } from '../../types';
import { updateCoachProfile, fetchMyStats, fetchMyReviews, COACH_DESCRIPTION_MAX_LENGTH } from '../coach/coachService';
import {
  Screen,
  Card,
  Button,
  Input,
  SectionHeader,
  Chip,
} from '../../components/ui/BasicComponents';
import { SPACING, BORDER_RADIUS } from '../../theme/spacing';
import { ChevronLeft, Crown, Pencil } from 'lucide-react-native';
import { localDb } from '../../db/localDb';
import { CoachPremiumSheet } from '../coach/CoachPremiumSheet';
import { activeCoachPlanId, COACH_PLANS } from '../../lib/premium';
import { pickProfilePicture, uploadProfilePicture, removeProfilePicture } from './profilePictureService';

interface CoachProfileScreenProps {
  coachProfile: CoachProfile;
  onBack: () => void;
  onChanged: (profile: CoachProfile) => void;
}

const SPECIALTY_OPTIONS = [
  'Strength',
  'Hypertrophy',
  'Fat Loss',
  'Powerlifting',
  'Nutrition',
  'Conditioning',
  'Mobility',
];

const initialsOf = (name?: string) => {
  const first = name?.trim().split(' ')[0] || '';
  if (!first) return 'CP';
  return first.slice(0, 2).toUpperCase();
};

export const CoachProfileScreen: React.FC<CoachProfileScreenProps> = ({
  coachProfile,
  onBack,
  onChanged,
}) => {
  const { tokens } = useTheme();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(coachProfile.name);
  const [gym, setGym] = useState(coachProfile.gym);
  const [bio, setBio] = useState(coachProfile.bio);
  const [description, setDescription] = useState(coachProfile.description ?? '');
  const [specialties, setSpecialties] = useState<string[]>(coachProfile.specialties);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pictureBusy, setPictureBusy] = useState(false);
  const [pictureUrl, setPictureUrl] = useState(coachProfile.avatarUrl ?? null);
  const [stats, setStats] = useState<CoachStats | null>(null);
  const [reviews, setReviews] = useState<CoachReview[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [showPremium, setShowPremium] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    const unsub = localDb.subscribe(() => setTick((t) => t + 1));
    return unsub;
  }, []);

  const planId = activeCoachPlanId(localDb.getUser());
  const plan = COACH_PLANS.find((p) => p.id === planId);

  const loadStats = async () => {
    try {
      const [s, r] = await Promise.all([fetchMyStats(), fetchMyReviews().catch(() => [] as CoachReview[])]);
      setStats(s);
      setReviews(r);
    } catch {
      // offline — listing still renders below
    }
  };

  useEffect(() => {
    void loadStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    void loadStats().finally(() => setRefreshing(false));
  };

  useEffect(() => {
    setPictureUrl(coachProfile.avatarUrl ?? null);
  }, [coachProfile.avatarUrl]);

  const handleChangePicture = async () => {
    if (pictureBusy) return;
    setPictureBusy(true);
    setError(null);
    try {
      const asset = await pickProfilePicture();
      if (!asset) return;
      const avatarUrl = await uploadProfilePicture(asset);
      const updated = await updateCoachProfile({ avatarUrl });
      setPictureUrl(avatarUrl);
      onChanged(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update your profile picture.');
    } finally {
      setPictureBusy(false);
    }
  };

  const handleRemovePicture = async () => {
    if (pictureBusy) return;
    setPictureBusy(true);
    setError(null);
    try {
      await removeProfilePicture();
      const updated = await updateCoachProfile({ avatarUrl: null });
      setPictureUrl(null);
      onChanged(updated);
      await removeProfilePicture();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove your profile picture.');
    } finally {
      setPictureBusy(false);
    }
  };

  const toggleSpecialty = (s: string) => {
    setSpecialties((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]
    );
  };

  const handleSave = async () => {
    setError(null);
    if (!name.trim()) {
      setError('Please enter your coaching name.');
      return;
    }
    setSaving(true);
    try {
      const updated = await updateCoachProfile({
        name: name.trim(),
        gym: gym.trim(),
        specialties,
        bio: bio.trim(),
        description,
      });
      onChanged(updated);
      setEditing(false);
    } catch {
      setError('Could not save. Check your connection and retry.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setName(coachProfile.name);
    setGym(coachProfile.gym);
    setBio(coachProfile.bio);
    setDescription(coachProfile.description ?? '');
    setSpecialties(coachProfile.specialties);
    setError(null);
    setEditing(false);
  };

  return (
    <Screen style={{ paddingTop: 4 }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ gap: SPACING.sectionGap, paddingBottom: 60, paddingTop: SPACING.md }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tokens.textSecondary} />
        }
      >
        {/* Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: SPACING.xs }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Pressable
              onPress={onBack}
              accessibilityLabel="Back"
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: tokens.surfaceElevated,
                borderWidth: 1,
                borderColor: tokens.border,
              }}
            >
              <ChevronLeft size={20} color={tokens.textPrimary} />
            </Pressable>
            <View>
              <Text style={{ fontSize: 24, fontWeight: '800', letterSpacing: -0.5, color: tokens.textPrimary }}>
                Profile
              </Text>
              <Text style={{ fontSize: 12, marginTop: 2, color: tokens.textSecondary }}>
                Your public coaching listing
              </Text>
            </View>
          </View>
          {!editing && (
            <Button size="sm" variant="secondary" onPress={() => setEditing(true)}>
              Edit
            </Button>
          )}
        </View>

        {error && (
          <View
            style={{
              padding: 12,
              borderRadius: BORDER_RADIUS.md,
              borderWidth: 1,
              backgroundColor: tokens.surfaceElevated,
              borderColor: tokens.destructive,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: '700', color: tokens.destructive }}>{error}</Text>
          </View>
        )}

        {/* Identity */}
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Pressable
            onPress={() => void handleChangePicture()}
            disabled={pictureBusy}
            accessibilityRole="button"
            accessibilityLabel={pictureUrl ? 'Change profile picture' : 'Add profile picture'}
            style={{
              width: 56,
              height: 56,
              borderRadius: 28,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: tokens.accent,
              overflow: 'hidden',
            }}
          >
            {pictureUrl ? (
              <ExpoImage source={{ uri: pictureUrl }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
            ) : (
              <Text style={{ fontWeight: '800', fontSize: 18, color: tokens.onAccent }}>
                {initialsOf(editing ? name : coachProfile.name)}
              </Text>
            )}
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: tokens.textPrimary }}>
              {editing ? name.trim() || 'Coach' : coachProfile.name}
            </Text>
            <Text style={{ fontSize: 12, marginTop: 2, color: tokens.textSecondary }}>
              {editing ? gym.trim() || 'Gym / studio' : coachProfile.gym || 'Independent coach'}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 6 }}>
              <Pressable onPress={() => void handleChangePicture()} disabled={pictureBusy}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: tokens.accent }}>
                  {pictureBusy ? 'Saving photo…' : pictureUrl ? 'Change photo' : 'Add photo'}
                </Text>
              </Pressable>
              {pictureUrl ? (
                <Pressable onPress={() => void handleRemovePicture()} disabled={pictureBusy}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: tokens.destructive }}>Remove</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
          {!editing && <Pencil size={16} color={tokens.textSecondary} />}
        </Card>

        {/* Membership */}
        <Card
          style={{
            gap: 8,
            borderColor: plan ? (tokens.premium ?? tokens.accent) : tokens.border,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View
              style={{
                width: 40, height: 40, borderRadius: 20,
                alignItems: 'center', justifyContent: 'center',
                backgroundColor: `${tokens.premium ?? tokens.accent}1A`,
                borderWidth: 1, borderColor: `${tokens.premium ?? tokens.accent}44`,
              }}
            >
              <Crown size={20} color={tokens.premium ?? tokens.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '800', color: tokens.textPrimary }}>
                {plan ? plan.label : 'Free plan'}
              </Text>
              <Text style={{ fontSize: 12, marginTop: 2, color: tokens.textSecondary }}>
                {plan
                  ? plan.maxClients === null
                    ? 'Unlimited client seats'
                    : `Up to ${plan.maxClients} client seats`
                  : 'Up to 3 client seats'}
              </Text>
            </View>
          </View>
          <Button size="sm" variant="secondary" fullWidth onPress={() => setShowPremium(true)}>
            {plan ? 'Manage Membership' : 'Get Membership'}
          </Button>
        </Card>
        <CoachPremiumSheet
          isOpen={showPremium}
          onClose={() => setShowPremium(false)}
          need={null}
        />

        {editing ? (
          <Card style={{ gap: 4 }}>
            <SectionHeader title="Identity" />
            <Input label="Coaching Name" value={name} onChange={setName} placeholder="Alex Morgan" />
            <Input label="Gym / Studio" value={gym} onChange={setGym} placeholder="Iron Works, Austin" />
            <Input label="Bio" value={bio} onChange={setBio} placeholder="10 years coaching strength…" />
            <Input
              label="Description (optional)"
              value={description}
              onChange={setDescription}
              placeholder="Coaching style, who you work best with…"
              multiline
              numberOfLines={4}
              maxLength={COACH_DESCRIPTION_MAX_LENGTH}
            />
          </Card>
        ) : (
          coachProfile.bio ? (
            <Card style={{ gap: SPACING.elementGap }}>
              <SectionHeader title="Bio" />
              <Text style={{ fontSize: 14, lineHeight: 20, color: tokens.textPrimary }}>
                {coachProfile.bio}
              </Text>
            </Card>
          ) : null
        )}

        {!editing && coachProfile.description ? (
          <Card style={{ gap: SPACING.elementGap }}>
            <SectionHeader title="Description" />
            <Text style={{ fontSize: 14, lineHeight: 20, color: tokens.textPrimary }}>
              {coachProfile.description}
            </Text>
          </Card>
        ) : null}

        {/* Specialties */}
        <Card style={{ gap: SPACING.elementGap }}>
          <SectionHeader
            title="Specialties"
            subtitle={editing ? 'Pick any that apply' : undefined}
          />
          {editing ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {SPECIALTY_OPTIONS.map((s) => (
                <Chip
                  key={s}
                  label={s}
                  selected={specialties.includes(s)}
                  onPress={() => toggleSpecialty(s)}
                />
              ))}
            </View>
          ) : coachProfile.specialties.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {coachProfile.specialties.map((s) => (
                <Chip key={s} label={s} selected={false} />
              ))}
            </View>
          ) : (
            <Text style={{ fontSize: 13, color: tokens.textSecondary }}>
              No specialties set — tap Edit to add some.
            </Text>
          )}
        </Card>

        {/* Invite code */}
        <Card style={{ gap: SPACING.elementGap }}>
          <SectionHeader title="Invite Code" subtitle="Clients enter this in REPLOOP to pair" />
          <Text style={{ fontSize: 26, fontWeight: '800', letterSpacing: 3, color: tokens.textPrimary }}>
            {coachProfile.inviteCode || '••••••'}
          </Text>
        </Card>

        {/* Public stats (what clients see in the directory) */}
        <Card style={{ gap: SPACING.elementGap }}>
          <SectionHeader title="Your Stats" subtitle="Live from clients, follows and reviews" />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1, alignItems: 'center', padding: 10, borderRadius: 12, borderWidth: 1, borderColor: tokens.border, backgroundColor: tokens.surface }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: tokens.textPrimary }}>
                {(stats?.reviewCount ?? 0) > 0 ? (stats!.avgRating ?? 0).toFixed(1) : 'New'}
              </Text>
              <Text style={{ fontSize: 10, color: tokens.textSecondary }}>Rating</Text>
            </View>
            <View style={{ flex: 1, alignItems: 'center', padding: 10, borderRadius: 12, borderWidth: 1, borderColor: tokens.border, backgroundColor: tokens.surface }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: tokens.textPrimary }}>
                {stats?.reviewCount ?? 0}
              </Text>
              <Text style={{ fontSize: 10, color: tokens.textSecondary }}>Reviews</Text>
            </View>
            <View style={{ flex: 1, alignItems: 'center', padding: 10, borderRadius: 12, borderWidth: 1, borderColor: tokens.border, backgroundColor: tokens.surface }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: tokens.textPrimary }}>
                {stats?.followerCount ?? 0}
              </Text>
              <Text style={{ fontSize: 10, color: tokens.textSecondary }}>Followers</Text>
            </View>
            <View style={{ flex: 1, alignItems: 'center', padding: 10, borderRadius: 12, borderWidth: 1, borderColor: tokens.border, backgroundColor: tokens.surface }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: tokens.textPrimary }}>
                {stats?.successRate != null ? `${Math.round(stats.successRate * 100)}%` : '—'}
              </Text>
              <Text style={{ fontSize: 10, color: tokens.textSecondary }}>Success</Text>
            </View>
          </View>
        </Card>

        {/* Reviews left on me */}
        <Card style={{ gap: SPACING.elementGap }}>
          <SectionHeader title="Reviews" subtitle={reviews.length > 0 ? `${reviews.length} total` : undefined} />
          {reviews.length === 0 ? (
            <Text style={{ fontSize: 13, color: tokens.textSecondary }}>
              No reviews yet — they appear here once clients rate you.
            </Text>
          ) : (
            reviews.slice(0, 5).map((r) => (
              <View
                key={r.id}
                style={{
                  padding: 10, borderRadius: 12, borderWidth: 1,
                  borderColor: tokens.border, backgroundColor: tokens.surface,
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '800', color: tokens.textPrimary }}>
                  {'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}
                </Text>
                {r.body ? (
                  <Text style={{ fontSize: 13, marginTop: 4, lineHeight: 18, color: tokens.textPrimary }}>
                    {r.body}
                  </Text>
                ) : null}
              </View>
            ))
          )}
        </Card>

        {editing && (
          <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
            <View style={{ flex: 1 }}>
              <Button size="lg" variant="secondary" fullWidth onPress={handleCancel}>
                Cancel
              </Button>
            </View>
            <View style={{ flex: 1 }}>
              <Button size="lg" fullWidth onPress={handleSave} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </View>
          </View>
        )}
      </ScrollView>
    </Screen>
  );
};

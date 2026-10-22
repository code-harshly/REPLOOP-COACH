import React, { useState } from 'react';
import { View, Text, ScrollView } from 'react-native';
import { useTheme } from '../../theme/tokens';
import {
  Screen,
  Card,
  Button,
  Input,
  SectionHeader,
  Chip,
} from '../../components/ui/BasicComponents';
import { SPACING, BORDER_RADIUS } from '../../theme/spacing';
import { createCoachProfile, checkCoachBackend, COACH_DESCRIPTION_MAX_LENGTH } from './coachService';
import type { CoachProfile } from '../../types';

const SPECIALTY_OPTIONS = [
  'Strength',
  'Hypertrophy',
  'Fat Loss',
  'Powerlifting',
  'Nutrition',
  'Conditioning',
  'Mobility',
];

interface CoachOnboardingProps {
  onDone: (profile: CoachProfile) => void;
}

export const CoachOnboarding: React.FC<CoachOnboardingProps> = ({ onDone }) => {
  const { tokens } = useTheme();
  const [name, setName] = useState('');
  const [gym, setGym] = useState('');
  const [bio, setBio] = useState('');
  const [description, setDescription] = useState('');
  const [specialties, setSpecialties] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [backendError, setBackendError] = useState<string | null>(null);

  // Preflight on mount: if the SQL migration was never applied, say so
  // directly instead of letting the save fail with a generic message.
  React.useEffect(() => {
    let cancelled = false;
    void checkCoachBackend().then((problem) => {
      if (!cancelled) setBackendError(problem);
    });
    return () => { cancelled = true; };
  }, []);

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
      const profile = await createCoachProfile({
        name,
        gym,
        specialties,
        bio,
        description,
      });
      onDone(profile);
    } catch (e: any) {
      if (e?.message === 'NO_SESSION') {
        setError('Not signed in. Please sign in again.');
      } else {
        // Re-check the backend so a missing migration / RLS misconfig shows
        // its actionable diagnosis instead of this generic fallback.
        const problem = await checkCoachBackend().catch(() => null);
        setError(problem || `Could not save your profile (${e?.message || 'unknown error'}). Retry when online.`);
        if (problem) setBackendError(problem);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ gap: SPACING.sectionGap, paddingBottom: 48, paddingTop: SPACING.md }}
      >
        <View>
          <Text style={{ fontSize: 24, fontWeight: '800', letterSpacing: -0.5, color: tokens.textPrimary }}>
            Build your coach profile
          </Text>
          <Text style={{ fontSize: 12, marginTop: 4, color: tokens.textSecondary }}>
            Clients see this listing before pairing with you.
          </Text>
        </View>

        {backendError && (
          <View
            style={{
              padding: 12,
              borderRadius: BORDER_RADIUS.md,
              borderWidth: 1,
              backgroundColor: tokens.surfaceElevated,
              borderColor: tokens.premium ?? tokens.textSecondary,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: '700', color: tokens.textPrimary }}>
              Setup needed
            </Text>
            <Text style={{ fontSize: 12, marginTop: 4, lineHeight: 17, color: tokens.textSecondary }}>
              {backendError}
            </Text>
          </View>
        )}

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

        <Card style={{ gap: 4 }}>
          <SectionHeader title="Identity" />
          <Input label="Coaching Name" value={name} onChange={setName} placeholder="Alex Morgan" />
          <Input label="Gym / Studio (optional)" value={gym} onChange={setGym} placeholder="Iron Works, Austin" />
          <Input label="Bio (optional)" value={bio} onChange={setBio} placeholder="10 years coaching strength…" />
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

        <Card style={{ gap: SPACING.elementGap }}>
          <SectionHeader title="Specialties" subtitle="Pick any that apply" />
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
        </Card>

        <Button fullWidth size="lg" onPress={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Create Coach Profile'}
        </Button>
      </ScrollView>
    </Screen>
  );
};

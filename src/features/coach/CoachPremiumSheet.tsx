import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { useTheme } from '../../theme/tokens';
import { SPACING, BORDER_RADIUS } from '../../theme/spacing';
import { Button, Card } from '../../components/ui/BasicComponents';
import { BottomSheet } from '../../components/ui/Modals';
import { localDb } from '../../db/localDb';
import { Crown, Check, Users, Infinity as InfinityIcon } from 'lucide-react-native';
import {
  COACH_FREE_CLIENT_LIMIT,
  COACH_PLANS,
  activeCoachPlanId,
  expiryForCoachPlan,
  type CoachPlanId,
  type CoachTier,
} from '../../lib/premium';

interface CoachPremiumSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Tier that triggered the paywall (highlights the right plans). */
  need?: Exclude<CoachTier, 'free'> | null;
}

/**
 * Coach paywall (stub billing): Standard covers up to 5 clients, Pro is
 * unlimited. Choosing a plan activates it locally on the coach's profile.
 * Real Play Billing plugs in later behind the same onChoose boundary
 * without touching gating logic.
 */
export const CoachPremiumSheet: React.FC<CoachPremiumSheetProps> = ({ isOpen, onClose, need = null }) => {
  const { tokens } = useTheme();
  const [busyId, setBusyId] = useState<CoachPlanId | null>(null);
  const user = localDb.getUser();
  const current = activeCoachPlanId(user);

  const handleChoose = (planId: CoachPlanId) => {
    if (!user || busyId) return;
    setBusyId(planId);
    try {
      const now = new Date().toISOString();
      localDb.setUser({
        ...user,
        premiumPlan: planId,
        premiumExpiresAt: expiryForCoachPlan(planId),
        updatedAt: now,
      });
    } finally {
      setBusyId(null);
      onClose();
    }
  };

  const groups: { tier: Exclude<CoachTier, 'free'>; title: string }[] = [
    { tier: 'standard', title: 'Standard · up to 5 clients' },
    { tier: 'pro', title: 'Pro · unlimited clients' },
  ];

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Coach Membership"
      size="md"
    >
      <View style={styles.content}>
        <View style={[styles.hero, { backgroundColor: tokens.surfaceElevated, borderColor: tokens.border }]}>
          <View style={[styles.crownWrap, { backgroundColor: `${tokens.premium ?? tokens.accent}1A`, borderColor: `${tokens.premium ?? tokens.accent}44` }]}>
            <Crown size={28} color={tokens.premium ?? tokens.accent} />
          </View>
          <Text style={[styles.heroTitle, { color: tokens.textPrimary }]}>
            {current ? 'Membership active' : 'Grow beyond 3 clients'}
          </Text>
          <Text style={[styles.heroSubtitle, { color: tokens.textSecondary }]}>
            {current
              ? 'Your plan covers new clients up to its limit.'
              : `Free covers ${COACH_FREE_CLIENT_LIMIT} clients. Standard unlocks 4–5, Pro is unlimited.`}
          </Text>
          {!current && (
            <View style={styles.benefits}>
              {[
                { icon: <Users size={13} color={tokens.premium ?? tokens.accent} />, label: 'Standard: 4th and 5th client seats' },
                { icon: <InfinityIcon size={13} color={tokens.premium ?? tokens.accent} />, label: 'Pro: unlimited client seats' },
              ].map((b) => (
                <View key={b.label} style={styles.benefitRow}>
                  {b.icon}
                  <Text style={[styles.benefitText, { color: tokens.textPrimary }]}>{b.label}</Text>
                </View>
              ))}
            </View>
          )}
        </View>

        {groups.map((g) => (
          <View key={g.tier} style={{ gap: 8 }}>
            <Text style={[styles.groupTitle, { color: tokens.textSecondary }]}>
              {g.title.toUpperCase()}
            </Text>
            {COACH_PLANS.filter((p) => p.tier === g.tier).map((plan) => {
              const isCurrent = current === plan.id;
              const recommended = need === plan.tier && !current;
              return (
                <Card key={plan.id} style={[styles.planCard, recommended ? { borderColor: tokens.premium ?? tokens.accent, borderWidth: 1.5 } : null]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.planLabel, { color: tokens.textPrimary }]}>
                      {plan.label}
                    </Text>
                    <Text style={[styles.planDetail, { color: tokens.textSecondary }]}>
                      {plan.detail}
                    </Text>
                  </View>
                  <Text style={[styles.planPrice, { color: tokens.textPrimary }]}>
                    {plan.price}
                  </Text>
                  <Button
                    size="sm"
                    variant={isCurrent ? 'secondary' : 'primary'}
                    disabled={!!busyId || isCurrent}
                    onPress={() => handleChoose(plan.id)}
                    icon={isCurrent ? <Check size={14} color={tokens.textPrimary} /> : undefined}
                  >
                    {isCurrent ? 'Active' : busyId === plan.id ? '…' : 'Choose'}
                  </Button>
                </Card>
              );
            })}
          </View>
        ))}

        <Pressable onPress={onClose} accessibilityLabel="Close premium">
          <Text style={[styles.testNote, { color: tokens.textSecondary }]}>
            Test mode — choosing a plan activates it instantly. Real billing coming soon.
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
};

const styles = StyleSheet.create({
  content: {
    gap: SPACING.md,
    paddingBottom: SPACING.xl,
  },
  hero: {
    alignItems: 'center',
    padding: SPACING.xl,
    borderRadius: BORDER_RADIUS.lg,
    borderWidth: 1,
    gap: SPACING.sm,
  },
  crownWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  benefits: {
    gap: 8,
    marginTop: 4,
    alignSelf: 'stretch',
  },
  benefitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  benefitText: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  groupTitle: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  heroTitle: {
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center',
  },
  heroSubtitle: {
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },
  planCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  planLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
  planDetail: {
    fontSize: 11,
    marginTop: 2,
  },
  planPrice: {
    fontSize: 15,
    fontWeight: '800',
  },
  testNote: {
    fontSize: 11,
    textAlign: 'center',
    lineHeight: 16,
  },
});

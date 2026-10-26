import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { useTheme } from '../../theme/tokens';
import { SPACING } from '../../theme/spacing';
import { Button } from '../../components/ui/BasicComponents';
import { BottomSheet } from '../../components/ui/Modals';
import { localDb } from '../../db/localDb';
import { Crown, Check, Users, Infinity as InfinityIcon, Sparkles, Zap } from 'lucide-react-native';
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
      size="lg"
      sideMargin={12}
    >
      <View style={styles.content}>
        <View style={styles.hero}>
          <View style={styles.heroArtOne} />
          <View style={styles.heroArtTwo} />
          <View style={styles.heroTopline}>
            <View style={styles.brandPill}>
              <Zap size={11} color="#151515" fill="#151515" />
              <Text style={styles.brandText}>COACH MODE: ON</Text>
            </View>
            <View style={styles.crownWrap}>
              <Crown size={23} color="#D7FF3F" />
            </View>
          </View>
          <Text style={styles.heroTitle}>
            {current ? 'YOU’RE IN.' : need === 'pro' ? 'BIG ROSTER.\nBIGGER MOVES.' : 'BUILD YOUR\nEMPIRE.'}
          </Text>
          <Text style={styles.heroSubtitle}>
            {current
              ? 'Your next client is just around the corner.'
              : `Start with ${COACH_FREE_CLIENT_LIMIT} free seats. Scale when you’re ready.`}
          </Text>
        </View>
        {!current && (
          <View style={styles.benefitStrip}>
            {[
              { icon: <Users size={15} color="#D7FF3F" />, label: 'MORE\nCLIENTS' },
              { icon: <InfinityIcon size={17} color="#D7FF3F" />, label: 'NO ROSTER\nCEILING' },
            ].map((b) => (
              <View key={b.label} style={[styles.benefitTile, { backgroundColor: tokens.surfaceElevated, borderColor: tokens.border }]}>
                {b.icon}
                <Text style={[styles.benefitText, { color: tokens.textPrimary }]}>{b.label}</Text>
              </View>
            ))}
          </View>
        )}
        <View style={styles.sectionHeading}>
          <Text style={[styles.sectionTitle, { color: tokens.textPrimary }]}>CHOOSE YOUR NEXT TIER</Text>
          <Text style={[styles.sectionHint, { color: tokens.textSecondary }]}>Scale on your terms</Text>
        </View>

        {groups.map((g) => (
          <View key={g.tier} style={{ gap: 8 }}>
            <Text style={[styles.groupTitle, { color: tokens.textSecondary }]}>
              {g.title.toUpperCase()}
            </Text>
            {COACH_PLANS.filter((p) => p.tier === g.tier).map((plan) => {
              const isCurrent = current === plan.id;
              const featured = !current && plan.id.endsWith('_yearly') &&
                (need ? need === plan.tier : plan.tier === 'standard');
              return (
                <View key={plan.id} style={{ gap: 0 }}>
                  {featured && (
                    <View style={styles.popularTag}>
                      <Sparkles size={10} color="#151515" />
                      <Text style={styles.popularText}>YEARLY · BEST VALUE</Text>
                    </View>
                  )}
                  <View
                    style={[
                      styles.planCard,
                      {
                        backgroundColor: featured ? '#D7FF3F' : tokens.surfaceElevated,
                        borderColor: featured ? '#D7FF3F' : tokens.border,
                      },
                      isCurrent && { borderColor: tokens.success, backgroundColor: tokens.surfaceElevated },
                    ]}
                  >
                    <View style={styles.planInfo}>
                      <Text style={[styles.planLabel, { color: featured ? '#151515' : tokens.textPrimary }]}>{plan.label}</Text>
                      <Text style={[styles.planDetail, { color: featured ? '#424A20' : tokens.textSecondary }]}>{plan.detail}</Text>
                    </View>
                    <Text style={[styles.planPrice, { color: featured ? '#151515' : tokens.textPrimary }]}>{plan.price}</Text>
                    <Button
                      size="sm"
                      variant={isCurrent ? 'secondary' : 'primary'}
                      style={featured && !isCurrent ? styles.featuredButton : undefined}
                      textColor={featured && !isCurrent ? '#D7FF3F' : undefined}
                      disabled={!!busyId || isCurrent}
                      onPress={() => handleChoose(plan.id)}
                      icon={isCurrent ? <Check size={14} color={tokens.textPrimary} /> : undefined}
                    >
                      {isCurrent ? 'Active' : busyId === plan.id ? '…' : 'UNLOCK'}
                    </Button>
                  </View>
                </View>
              );
            })}
          </View>
        ))}

        <Pressable onPress={onClose} accessibilityLabel="Close premium">
          <View style={[styles.testNote, { backgroundColor: tokens.surfaceElevated, borderColor: tokens.border }]}>
            <Text style={[styles.testNoteTitle, { color: tokens.textPrimary }]}>Preview pricing</Text>
            <Text style={[styles.testNoteText, { color: tokens.textSecondary }]}>
              Test mode — choosing a plan activates it instantly. Real billing coming soon.
            </Text>
          </View>
        </Pressable>
      </View>
    </BottomSheet>
  );
};

const styles = StyleSheet.create({
  content: {
    gap: 11,
    paddingHorizontal: 4,
    paddingBottom: SPACING.md,
  },
  hero: {
    backgroundColor: '#101114',
    padding: 18,
    minHeight: 188,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#34363A',
    gap: 8,
    overflow: 'hidden',
    position: 'relative',
  },
  heroArtOne: {
    position: 'absolute',
    width: 156,
    height: 156,
    borderRadius: 78,
    right: -42,
    top: 48,
    borderWidth: 1,
    borderColor: '#D7FF3F55',
    backgroundColor: '#D7FF3F12',
  },
  heroArtTwo: {
    position: 'absolute',
    width: 106,
    height: 106,
    borderRadius: 53,
    right: -16,
    top: 73,
    borderWidth: 1,
    borderColor: '#D7FF3F88',
    backgroundColor: '#D7FF3F0A',
  },
  heroTopline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  brandPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#D7FF3F',
  },
  brandText: {
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1.2,
    color: '#151515',
  },
  crownWrap: {
    width: 46,
    height: 46,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#D7FF3F1A',
    borderWidth: 1,
    borderColor: '#D7FF3F66',
  },
  benefitStrip: {
    flexDirection: 'row',
    gap: 8,
  },
  benefitTile: {
    flex: 1,
    minHeight: 70,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 14,
    borderWidth: 1,
  },
  benefitText: {
    fontSize: 8,
    fontWeight: '900',
    letterSpacing: 0.7,
    textAlign: 'center',
    lineHeight: 11,
  },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 3,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
  },
  sectionHint: {
    fontSize: 10,
  },
  popularTag: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
    marginLeft: 14,
    marginBottom: -1,
    backgroundColor: '#D7FF3F',
  },
  popularText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: '#151515',
  },
  groupTitle: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.1,
    marginBottom: 2,
  },
  heroTitle: {
    fontSize: 31,
    fontWeight: '900',
    letterSpacing: -0.9,
    lineHeight: 32,
    maxWidth: '78%',
    color: '#F7F7F5',
  },
  heroSubtitle: {
    fontSize: 12,
    lineHeight: 18,
    color: '#B8BAC0',
    maxWidth: '75%',
    marginTop: 2,
  },
  planCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    minHeight: 68,
  },
  planInfo: {
    flex: 1,
  },
  planLabel: {
    fontSize: 14,
    fontWeight: '900',
  },
  planDetail: {
    fontSize: 10,
    marginTop: 4,
  },
  planPrice: {
    fontSize: 15,
    fontWeight: '900',
  },
  featuredButton: {
    backgroundColor: '#151515',
    borderColor: '#151515',
  },
  testNote: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  testNoteTitle: {
    fontSize: 11,
    fontWeight: '800',
    marginBottom: 3,
    textAlign: 'center',
  },
  testNoteText: {
    fontSize: 10,
    lineHeight: 15,
    textAlign: 'center',
  },
});

import {
  COACH_FREE_CLIENT_LIMIT,
  COACH_STANDARD_CLIENT_LIMIT,
  COACH_PLANS,
  activeCoachPlanId,
  canCoachTakeClient,
  coachTierForPlan,
  expiryForCoachPlan,
  maxClientsForPlan,
} from '../../lib/premium';

const user = (plan: string | null, expiresAt: string | null = '2999-01-01T00:00:00.000Z') => ({
  premiumPlan: plan,
  premiumExpiresAt: expiresAt,
});

describe('coach membership tiers', () => {
  it('caps free coaches at 3 clients', () => {
    expect(COACH_FREE_CLIENT_LIMIT).toBe(3);
    expect(maxClientsForPlan(null)).toBe(3);
    expect(canCoachTakeClient(2, null)).toEqual({ ok: true });
    expect(canCoachTakeClient(3, null)).toEqual({ ok: false, need: 'standard' });
  });

  it('standard covers the 4th and 5th client but not the 6th', () => {
    const monthly = user('standard_monthly');
    const yearly = user('standard_yearly');
    expect(canCoachTakeClient(3, monthly)).toEqual({ ok: true });
    expect(canCoachTakeClient(4, monthly)).toEqual({ ok: true });
    expect(canCoachTakeClient(4, yearly)).toEqual({ ok: true });
    expect(canCoachTakeClient(5, monthly)).toEqual({ ok: false, need: 'pro' });
    expect(maxClientsForPlan('standard_monthly')).toBe(COACH_STANDARD_CLIENT_LIMIT);
  });

  it('pro is unlimited', () => {
    expect(maxClientsForPlan('pro_monthly')).toBeNull();
    expect(maxClientsForPlan('pro_yearly')).toBeNull();
    expect(canCoachTakeClient(5, user('pro_monthly'))).toEqual({ ok: true });
    expect(canCoachTakeClient(50, user('pro_yearly'))).toEqual({ ok: true });
  });

  it('treats expired, unknown and missing plans as free', () => {
    expect(activeCoachPlanId(user('standard_monthly', '2000-01-01T00:00:00.000Z'))).toBeNull();
    expect(activeCoachPlanId(user('standard_monthly', null))).toBeNull();
    expect(activeCoachPlanId(user('not_a_plan'))).toBeNull();
    expect(activeCoachPlanId(null)).toBeNull();
    expect(canCoachTakeClient(3, user('standard_monthly', '2000-01-01T00:00:00.000Z')))
      .toEqual({ ok: false, need: 'standard' });
  });

  it('resolves tiers from plan ids', () => {
    expect(coachTierForPlan('standard_yearly')).toBe('standard');
    expect(coachTierForPlan('pro_monthly')).toBe('pro');
    expect(coachTierForPlan(null)).toBe('free');
    expect(coachTierForPlan('monthly')).toBe('free');
  });

  it('prices match the policy (2k/20k standard, 5k/50k pro)', () => {
    const byId = new Map(COACH_PLANS.map((p) => [p.id, p]));
    expect(byId.get('standard_monthly')).toMatchObject({ price: '₹2,000', months: 1 });
    expect(byId.get('standard_yearly')).toMatchObject({ price: '₹20,000', months: 12 });
    expect(byId.get('pro_monthly')).toMatchObject({ price: '₹5,000', months: 1 });
    expect(byId.get('pro_yearly')).toMatchObject({ price: '₹50,000', months: 12 });
  });

  it('computes expiries a month / year out', () => {
    const from = new Date('2026-01-15T00:00:00.000Z');
    expect(expiryForCoachPlan('standard_monthly', from)).toBe('2026-02-15T00:00:00.000Z');
    expect(expiryForCoachPlan('pro_yearly', from)).toBe('2027-01-15T00:00:00.000Z');
    expect(expiryForCoachPlan('nope' as any, from)).toBeNull();
  });
});

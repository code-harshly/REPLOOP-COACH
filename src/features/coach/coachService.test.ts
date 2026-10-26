jest.mock('../auth/authService', () => ({
  ensureSupabaseSession: jest.fn(),
}));

import { ensureSupabaseSession } from '../auth/authService';
import { clampProgramMonths, cleanDescription, COACH_DESCRIPTION_MAX_LENGTH, fetchMyFollowers } from './coachService';

const mockEnsureSession = jest.mocked(ensureSupabaseSession);
let nextCoachId = 0;
let query: {
  select: jest.Mock;
  eq: jest.Mock;
  order: jest.Mock;
};
let from: jest.Mock;

beforeEach(() => {
  nextCoachId += 1;
  query = {
    select: jest.fn(),
    eq: jest.fn(),
    order: jest.fn(),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  from = jest.fn(() => query);
  mockEnsureSession.mockResolvedValue({
    client: { from } as never,
    userId: `coach-cache-test-${nextCoachId}`,
    accessToken: 'test-token',
  });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('fetchMyFollowers cache', () => {
  it('reuses a fresh coach-scoped result when the screen is reopened', async () => {
    query.order.mockResolvedValue({
      data: [{ client_id: 'client-1', created_at: '2026-10-26T10:00:00.000Z' }],
      error: null,
    });

    const first = await fetchMyFollowers();
    const reopened = await fetchMyFollowers();

    expect(reopened).toEqual(first);
    expect(from).toHaveBeenCalledTimes(1);
  });

  it('bypasses the cache for an explicit refresh', async () => {
    query.order
      .mockResolvedValueOnce({ data: [{ client_id: 'client-1', created_at: '2026-10-26T10:00:00.000Z' }], error: null })
      .mockResolvedValueOnce({ data: [{ client_id: 'client-2', created_at: '2026-10-27T10:00:00.000Z' }], error: null });

    const first = await fetchMyFollowers();
    const refreshed = await fetchMyFollowers({ force: true });

    expect(first.map((row) => row.clientId)).toEqual(['client-1']);
    expect(refreshed.map((row) => row.clientId)).toEqual(['client-2']);
    expect(from).toHaveBeenCalledTimes(2);
  });

  it('refreshes the cached result after five minutes', async () => {
    jest.useFakeTimers();
    query.order
      .mockResolvedValueOnce({ data: [{ client_id: 'client-1', created_at: '2026-10-26T10:00:00.000Z' }], error: null })
      .mockResolvedValueOnce({ data: [{ client_id: 'client-2', created_at: '2026-10-27T10:00:00.000Z' }], error: null });

    await fetchMyFollowers();
    jest.setSystemTime(Date.now() + 5 * 60 * 1000 + 1);
    const refreshed = await fetchMyFollowers();

    expect(refreshed.map((row) => row.clientId)).toEqual(['client-2']);
    expect(from).toHaveBeenCalledTimes(2);
  });
});

describe('clampProgramMonths', () => {
  it('passes normal durations through', () => {
    expect(clampProgramMonths(3)).toBe(3);
    expect(clampProgramMonths(9)).toBe(9);
  });

  it('rounds fractional input', () => {
    expect(clampProgramMonths(5.6)).toBe(6);
  });

  it('clamps to the 1–36 column range', () => {
    expect(clampProgramMonths(0)).toBe(1);
    expect(clampProgramMonths(-4)).toBe(1);
    expect(clampProgramMonths(48)).toBe(36);
  });

  it('falls back to 3 for non-finite input', () => {
    expect(clampProgramMonths(NaN)).toBe(3);
    expect(clampProgramMonths(Infinity)).toBe(3);
  });
});

describe('cleanDescription', () => {
  it('trims and defaults missing input to empty', () => {
    expect(cleanDescription(undefined)).toBe('');
    expect(cleanDescription(null)).toBe('');
    expect(cleanDescription('  hello  ')).toBe('hello');
  });

  it('clamps to the 500-char column budget', () => {
    expect(COACH_DESCRIPTION_MAX_LENGTH).toBe(500);
    expect(cleanDescription('x'.repeat(600))).toHaveLength(500);
  });
});

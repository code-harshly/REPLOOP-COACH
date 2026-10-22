import { clampProgramMonths, cleanDescription, COACH_DESCRIPTION_MAX_LENGTH } from './coachService';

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

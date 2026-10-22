import { localDb } from './localDb';
import type { WorkoutTemplate } from '../types';

const assignedTemplate: WorkoutTemplate = {
  id: 'tmpl_coach_assigned',
  userId: 'user_1',
  assignedBy: 'coach_1',
  name: 'Coach plan',
  sortOrder: 10,
  exercises: [],
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
};

beforeEach(async () => {
  await localDb.wipe();
});

describe('onboarding starter templates', () => {
  it('gives beginners the full-body starter instead of the PPL set', () => {
    localDb.seedTemplatesForLevel('user_1', 'beginner');

    const templates = localDb.getTemplates();
    expect(templates.map((template) => template.id)).toEqual(['tmpl_fullbody_beginner_a']);
    expect(templates[0].userId).toBe('user_1');
    expect(templates[0].exercises).toHaveLength(6);
  });

  it('keeps the standard starter set for intermediate and advanced users', () => {
    localDb.seedTemplatesForLevel('user_1', 'intermediate');

    expect(localDb.getTemplates().map((template) => template.id)).toEqual([
      'tmpl_push_a',
      'tmpl_pull_a',
      'tmpl_legs_a',
    ]);
  });

  it('does not replace user-edited starter templates', () => {
    const pushTemplate = localDb.getTemplates()[0];
    localDb.upsertTemplate({
      ...pushTemplate,
      name: 'My Push Day',
      updatedAt: '2026-10-02T00:00:00.000Z',
    });

    localDb.seedTemplatesForLevel('user_1', 'beginner');

    expect(localDb.getTemplates().map((template) => template.id)).toEqual([
      'tmpl_push_a',
      'tmpl_pull_a',
      'tmpl_legs_a',
    ]);
    expect(localDb.getTemplates()[0].name).toBe('My Push Day');
  });

  it('preserves coach-assigned templates when changing starter level', () => {
    localDb.upsertTemplate(assignedTemplate);

    localDb.seedTemplatesForLevel('user_1', 'beginner');

    expect(localDb.getTemplates().map((template) => template.id)).toEqual([
      'tmpl_fullbody_beginner_a',
      'tmpl_coach_assigned',
    ]);
  });
});

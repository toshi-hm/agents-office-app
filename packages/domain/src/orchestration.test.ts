import { describe, expect, test } from 'bun:test';
import { getDelegates, getNextFallback, TIER_MODELS } from './index.ts';
import type { Agent } from './index.ts';

const agent = (
  id: string,
  role: Agent['role'],
  teamId: string | null,
  provider: Agent['provider'] = 'claude',
) => ({ id, role, teamId, provider }) as Agent;

const office = [
  agent('president', 'president', null),
  agent('secretary', 'employee', 'exec'),
  agent('dev-lead', 'dept_manager', 'dev'),
  agent('dev-1', 'employee', 'dev'),
  agent('demo', 'employee', 'dev', 'demo'),
  agent('note-lead', 'dept_manager', 'note'),
  agent('note-1', 'employee', 'note'),
];
const reach = (id: string) =>
  getDelegates(
    office.find((a) => a.id === id)!,
    office,
  ).map((a) => a.id);

describe('delegation', () => {
  test('goes from the president to department heads, and from a head to their staff', () => {
    expect(reach('president')).toEqual(['secretary', 'dev-lead', 'note-lead']);
    expect(reach('dev-lead')).toEqual(['dev-1']);
    expect(reach('dev-1')).toEqual([]);
  });

  test('lets the president reach the staff of a department without a head', () => {
    // The executive team has no head here, so its secretary is reached directly.
    expect(reach('president')).toContain('secretary');
    expect(reach('secretary')).toEqual([]);
  });

  test('lets the president reach the staff of a department whose head is a demo', () => {
    const agents = office.map((other) =>
      other.id === 'note-lead' ? { ...other, provider: 'demo' as const } : other,
    );
    expect(getDelegates(agents[0]!, agents).map((a) => a.id)).toEqual([
      'secretary',
      'dev-lead',
      'note-1',
    ]);
  });
});

describe('model fallback', () => {
  test('moves to another vendor of the same tier first', () => {
    expect(getNextFallback('dept_manager', [TIER_MODELS.high[0]!])).toEqual(TIER_MODELS.high[1]!);
    expect(getNextFallback('employee', [TIER_MODELS.standard[1]!])).toEqual(
      TIER_MODELS.standard[0]!,
    );
  });

  test('uses the other tier once every vendor was tried, then gives up', () => {
    expect(getNextFallback('employee', TIER_MODELS.standard)).toEqual(TIER_MODELS.high[0]!);
    expect(getNextFallback('employee', [...TIER_MODELS.standard, ...TIER_MODELS.high])).toBeNull();
  });
});

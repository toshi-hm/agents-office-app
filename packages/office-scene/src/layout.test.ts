import { describe, expect, test } from 'bun:test';
import {
  CHAIR_OFFSET,
  MAX_MEMBERS,
  STAND_OFFSET,
  buildOfficeLayout,
  departmentRank,
  getLayoutSignature,
} from './layout/index.ts';
import { ROSTER, TEAMS, member } from './test-fixtures.ts';
import type { OfficeLayout } from './types.ts';

const expectInsideFloor = (layout: OfficeLayout) => {
  const halfWidth = layout.floor.width / 2;
  const halfDepth = layout.floor.depth / 2;
  for (const placement of layout.members) {
    for (const [x, , z] of [
      placement.position,
      placement.deskPosition,
      placement.chairPosition,
    ]) {
      expect(Math.abs(x)).toBeLessThan(halfWidth - 0.2);
      expect(Math.abs(z)).toBeLessThan(halfDepth - 0.2);
    }
  }
};

describe('buildOfficeLayout', () => {
  test('orders zones with the president first, then the executive team and departments', () => {
    const layout = buildOfficeLayout(ROSTER, [...TEAMS].reverse());
    expect(layout.zones.map((zone) => zone.teamName)).toEqual([
      '社長',
      '経営',
      '開発部',
      'note部',
      'YouTube部',
    ]);
  });

  test('places managers before employees inside a team', () => {
    const layout = buildOfficeLayout(ROSTER, TEAMS);
    const dev = layout.members.filter((p) => p.member.teamId === 'dev').map((p) => p.member.id);
    expect(dev).toEqual(['dev1', 'dev2', 'dev3']);
  });

  test('keeps every station inside the floor and apart from the others', () => {
    const roster = Array.from({ length: 24 }, (_, i) =>
      member(`m${String(i).padStart(2, '0')}`, TEAMS[i % TEAMS.length]!.id),
    );
    const layout = buildOfficeLayout(roster, TEAMS);
    expectInsideFloor(layout);
    for (const [index, left] of layout.members.entries()) {
      for (const right of layout.members.slice(index + 1)) {
        const distance = Math.hypot(
          left.deskPosition[0] - right.deskPosition[0],
          left.deskPosition[2] - right.deskPosition[2],
        );
        expect(distance).toBeGreaterThan(1.9);
      }
    }
  });

  test('keeps each station inside its own rug', () => {
    const layout = buildOfficeLayout(ROSTER, TEAMS);
    for (const placement of layout.members) {
      const zone = layout.zones.find((z) => z.id === placement.zoneId)!;
      for (const [x, , z] of [placement.position, placement.chairPosition]) {
        expect(Math.abs(x - zone.center[0])).toBeLessThanOrEqual(zone.width / 2);
        expect(Math.abs(z - zone.center[2])).toBeLessThanOrEqual(zone.depth / 2);
      }
    }
  });

  test('gives the president a seat of their own at the back, facing the room', () => {
    const layout = buildOfficeLayout(ROSTER, TEAMS);
    const ceo = layout.members.find((p) => p.member.role === 'president')!;
    const others = layout.members.filter((p) => p.member.role !== 'president');
    // On the centre line, give or take the nudge that keeps the standing spot clear.
    expect(Math.abs(ceo.deskPosition[0])).toBeLessThan(0.3);
    expect(ceo.rotationY).toBe(Math.PI);
    // Seated behind the desk, looking towards +Z where everyone else works.
    expect(ceo.chairPosition[2]).toBeLessThan(ceo.deskPosition[2]);
    for (const other of others) {
      expect(other.rotationY).toBe(0);
      expect(other.chairPosition[2]).toBeGreaterThan(ceo.deskPosition[2] + 1);
    }
    const head = layout.zones.find((zone) => zone.id === ceo.zoneId)!;
    expect(head.teamId).toBeNull();
    expect(layout.members.filter((p) => p.zoneId === head.id)).toHaveLength(1);
  });

  test('keeps a central aisle clear between the department columns', () => {
    const roster = Array.from({ length: 24 }, (_, i) =>
      member(`m${String(i).padStart(2, '0')}`, TEAMS[1 + (i % 3)]!.id),
    );
    const layout = buildOfficeLayout([...roster, member('ceo', null, 'president')], TEAMS);
    const aisle = layout.aisle!;
    expect(aisle.center[0]).toBeCloseTo(0, 9);
    expect(aisle.center[2] + aisle.depth / 2).toBeCloseTo(layout.floor.depth / 2, 9);
    const halfAisle = aisle.width / 2;
    for (const zone of layout.zones.filter((z) => z.kind === 'department')) {
      const [x] = zone.center;
      expect(Math.abs(x) - zone.width / 2).toBeGreaterThanOrEqual(halfAisle - 1e-9);
    }
    for (const placement of layout.members.filter((p) => p.member.role !== 'president')) {
      for (const [x] of [placement.position, placement.deskPosition, placement.chairPosition]) {
        expect(Math.abs(x)).toBeGreaterThan(halfAisle);
      }
    }
    const left = layout.zones.filter((z) => z.center[0] < 0).length;
    const right = layout.zones.filter((z) => z.center[0] > 0).length;
    expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
  });

  test('seats new executive members in their own zone, never beside the president', () => {
    const layout = buildOfficeLayout(
      [...ROSTER, member('sec', 'exec'), member('cfo', 'exec', 'dept_manager')],
      TEAMS,
    );
    const ceo = layout.members.find((p) => p.member.role === 'president')!;
    expect(layout.members.filter((p) => p.zoneId === ceo.zoneId)).toEqual([ceo]);
    const exec = layout.members.filter((p) => p.member.teamId === 'exec');
    expect(exec).toHaveLength(2);
    for (const placement of exec) {
      expect(placement.zoneId).toBe('exec');
      expect(placement.rotationY).toBe(0);
    }
  });

  test('still gives a president who is filed under a team their own seat', () => {
    const layout = buildOfficeLayout([member('ceo', 'exec', 'president'), member('sec', 'exec')], TEAMS);
    const ceo = layout.members.find((p) => p.member.id === 'ceo')!;
    const sec = layout.members.find((p) => p.member.id === 'sec')!;
    expect(ceo.zoneId).toBe('president');
    expect(sec.zoneId).toBe('exec');
  });

  test('has no aisle without departments', () => {
    const layout = buildOfficeLayout([member('ceo', null, 'president')], []);
    expect(layout.aisle).toBeNull();
  });

  test('derives chair and standing spots from the desk', () => {
    const { members } = buildOfficeLayout(ROSTER, TEAMS);
    const first = members.find((p) => p.member.role !== 'president')!;
    const desk = first.deskPosition;
    expect(first.chairPosition).toEqual([desk[0], 0, desk[2] + CHAIR_OFFSET[2]]);
    expect(first.position).toEqual([desk[0] + STAND_OFFSET[0], 0, desk[2] + STAND_OFFSET[2]]);
    // The president's station is the same one turned round.
    const ceo = members.find((p) => p.member.role === 'president')!;
    const [x, , z] = ceo.deskPosition;
    expect(ceo.chairPosition[0]).toBeCloseTo(x, 9);
    expect(ceo.chairPosition[2]).toBeCloseTo(z - CHAIR_OFFSET[2], 9);
    expect(ceo.position[0]).toBeCloseTo(x - STAND_OFFSET[0], 9);
    expect(ceo.position[2]).toBeCloseTo(z - STAND_OFFSET[2], 9);
  });

  test('is deterministic regardless of input order', () => {
    const forward = buildOfficeLayout(ROSTER, TEAMS);
    const backward = buildOfficeLayout([...ROSTER].reverse(), [...TEAMS].reverse());
    expect(backward).toEqual(forward);
  });

  test('keeps a zone for a team without members and creates one for an unknown team', () => {
    const layout = buildOfficeLayout([member('x', 'ghost')], TEAMS);
    expect(layout.zones).toHaveLength(TEAMS.length + 1);
    expect(layout.zones.at(-1)?.teamName).toBe('ghost');
    expect(layout.members).toHaveLength(1);
  });

  test('builds an empty room', () => {
    const layout = buildOfficeLayout([]);
    expect(layout.members).toHaveLength(0);
    expect(layout.floor.width).toBeGreaterThan(0);
    expect(layout.floor.depth).toBeGreaterThan(0);
  });

  test('rejects duplicates and oversized rosters', () => {
    expect(() => buildOfficeLayout([member('a', 'dev'), member('a', 'dev')])).toThrow(TypeError);
    const crowd = Array.from({ length: MAX_MEMBERS + 1 }, (_, i) => member(`m${i}`, 'dev'));
    expect(() => buildOfficeLayout(crowd)).toThrow(RangeError);
  });

  test('freezes the result', () => {
    const layout = buildOfficeLayout(ROSTER, TEAMS);
    expect(Object.isFrozen(layout)).toBe(true);
    expect(Object.isFrozen(layout.members[0])).toBe(true);
  });
});

describe('layout helpers', () => {
  test('ranks the known departments', () => {
    expect(['経営', '開発部', 'note部', 'YouTube部', '総務'].map(departmentRank)).toEqual([
      0, 1, 2, 3, 4,
    ]);
  });

  test('signature ignores unrelated fields but tracks identity changes', () => {
    const base = getLayoutSignature(ROSTER, TEAMS);
    const noisy = ROSTER.map((m) => ({ ...m, statusNote: 'busy', updatedAt: 'now' }));
    expect(getLayoutSignature(noisy, TEAMS)).toBe(base);
    const renamed = ROSTER.map((m, i) => (i === 0 ? { ...m, displayName: '改名' } : m));
    expect(getLayoutSignature(renamed, TEAMS)).not.toBe(base);
  });
});

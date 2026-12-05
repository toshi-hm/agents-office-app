import type { OfficeLayout, SceneMember, SceneTeam } from '../types.ts';
import { buildDecor } from './build-decor.ts';
import { MAX_MEMBERS, WALL_HEIGHT } from './constants.ts';
import { point } from './geometry.ts';
import { placeStations, placeZone } from './place-zone.ts';
import { getZoneBounds } from './zone-bounds.ts';
import { draftZones } from './zone-drafts.ts';

const assertValidRoster = (members: readonly SceneMember[]): void => {
  if (members.length > MAX_MEMBERS) {
    throw new RangeError(`Office layout supports at most ${MAX_MEMBERS} members.`);
  }
  const ids = new Set<string>();
  for (const member of members) {
    if (ids.has(member.id)) throw new TypeError(`Duplicate scene member id: ${member.id}`);
    ids.add(member.id);
  }
};

/**
 * Deterministic, immutable arrangement of the roster: the president's own seat at the back,
 * facing the room, and the department zones on both sides of a central aisle. Only identity
 * fields matter, so activity updates never move desks.
 */
export const buildOfficeLayout = (
  members: readonly SceneMember[],
  teams: readonly SceneTeam[] = [],
): OfficeLayout => {
  assertValidRoster(members);
  const { head, departments } = draftZones(members, teams);
  const bounds = getZoneBounds(head, departments);
  const placed = [
    ...(head && bounds.head ? [{ draft: head, area: bounds.head }] : []),
    ...departments.map((draft, index) => ({ draft, area: bounds.departments[index]! })),
  ];
  const { floor, aisle } = bounds;

  return Object.freeze({
    members: Object.freeze(placed.flatMap(({ draft, area }) => placeStations(draft, area))),
    zones: Object.freeze(placed.map(({ draft, area }) => placeZone(draft, area))),
    aisle:
      aisle &&
      Object.freeze({
        center: point(aisle.x0 + aisle.width / 2, 0, aisle.z0 + aisle.depth / 2),
        width: aisle.width,
        depth: aisle.depth,
      }),
    decor: buildDecor(floor.width, floor.depth),
    floor: Object.freeze({ ...floor, center: point(0, 0, 0) }),
    wallHeight: WALL_HEIGHT,
  });
};

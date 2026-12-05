import {
  AISLE_WIDTH,
  BACK_MARGIN,
  CROSS_AISLE_DEPTH,
  FRONT_MARGIN,
  MIN_FLOOR_DEPTH,
  MIN_FLOOR_WIDTH,
  MIN_ZONE_WIDTH,
  SIDE_MARGIN,
  ZONE_GAP,
} from './constants.ts';
import { sum } from './geometry.ts';
import type { ZoneDraft } from './zone-drafts.ts';

/** The rug rectangle of one zone: its left and back edges plus its size. */
export type ZoneBounds = Readonly<{ x0: number; z0: number; width: number; depth: number }>;

/** The clear strip between the two department columns, as a rectangle on the floor. */
export type AisleBounds = Readonly<{ x0: number; z0: number; width: number; depth: number }>;

/**
 * Room plan, seen from above with the back wall at the top:
 *
 *              [ president ]           <- own seat, facing the room
 *   ------------ cross aisle -----------
 *   [ dept 1 ]  |  central   |  [ dept 2 ]
 *   [ dept 3 ]  |   aisle    |  [ dept 4 ]
 *
 * Departments alternate left and right so the aisle stays on the centre line, right in front of
 * the president's desk.
 */
export const getZoneBounds = (head: ZoneDraft | null, departments: readonly ZoneDraft[]) => {
  const rows = Math.ceil(departments.length / 2);
  const columnWidth = Math.max(MIN_ZONE_WIDTH, ...departments.map((zone) => zone.width));
  const rowDepths = Array.from({ length: rows }, (_, row) =>
    Math.max(...departments.slice(row * 2, row * 2 + 2).map((zone) => zone.depth)),
  );
  const hasDepartments = departments.length > 0;
  const departmentsWidth = hasDepartments ? columnWidth * 2 + AISLE_WIDTH : 0;
  const departmentsDepth = sum(rowDepths) + Math.max(0, rows - 1) * ZONE_GAP;
  const headWidth = head?.width ?? 0;
  const headDepth = head?.depth ?? 0;
  const headGap = head && hasDepartments ? CROSS_AISLE_DEPTH : 0;

  const contentWidth = Math.max(departmentsWidth, headWidth);
  const contentDepth = headDepth + headGap + departmentsDepth;
  const width = Math.max(MIN_FLOOR_WIDTH, contentWidth + SIDE_MARGIN * 2);
  const depth = Math.max(MIN_FLOOR_DEPTH, contentDepth + BACK_MARGIN + FRONT_MARGIN);
  const originZ =
    -depth / 2 + BACK_MARGIN + (depth - BACK_MARGIN - FRONT_MARGIN - contentDepth) / 2;
  const departmentsZ = originZ + headDepth + headGap;

  const headBounds: ZoneBounds | null = head && {
    x0: -headWidth / 2,
    z0: originZ,
    width: headWidth,
    depth: headDepth,
  };
  const departmentBounds = departments.map((draft, index): ZoneBounds => {
    const row = Math.floor(index / 2);
    const left = index % 2 === 0;
    return {
      x0: left ? -AISLE_WIDTH / 2 - columnWidth : AISLE_WIDTH / 2,
      z0: departmentsZ + sum(rowDepths.slice(0, row)) + row * ZONE_GAP,
      width: columnWidth,
      depth: rowDepths[row] ?? draft.depth,
    };
  });
  // The aisle runs from the president's desk to the front edge of the floor.
  const aisleZ0 = head ? originZ + headDepth : departmentsZ;
  const aisle: AisleBounds | null = hasDepartments
    ? { x0: -AISLE_WIDTH / 2, z0: aisleZ0, width: AISLE_WIDTH, depth: depth / 2 - aisleZ0 }
    : null;
  return { floor: { width, depth }, head: headBounds, departments: departmentBounds, aisle };
};

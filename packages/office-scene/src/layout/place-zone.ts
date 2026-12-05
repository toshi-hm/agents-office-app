import type { ScenePlacement, ScenePosition, SceneZone } from '../types.ts';
import {
  CHAIR_OFFSET,
  STAND_OFFSET,
  STATION_PITCH_X,
  STATION_PITCH_Z,
  ZONE_BACK_PADDING,
} from './constants.ts';
import { add, point } from './geometry.ts';
import type { ZoneBounds } from './zone-bounds.ts';
import type { ZoneDraft } from './zone-drafts.ts';

export const placeZone = (draft: ZoneDraft, bounds: ZoneBounds): SceneZone => {
  const { x0, z0, width, depth } = bounds;
  return Object.freeze({
    id: draft.id,
    teamId: draft.team.id,
    teamName: draft.team.name,
    color: draft.team.color,
    kind: draft.team.kind,
    center: point(x0 + width / 2, 0, z0 + depth / 2),
    width,
    depth,
    // Front-right corner of the rug: clear of the nameplates floating above the desks.
    labelPosition: point(x0 + width - 0.62, 0.05, z0 + depth - 0.16),
  });
};

/** Turns a point half a circle around the zone centre, for zones that face the room. */
const turnAround = (position: ScenePosition, bounds: ZoneBounds): ScenePosition =>
  point(
    2 * (bounds.x0 + bounds.width / 2) - position[0],
    position[1],
    2 * (bounds.z0 + bounds.depth / 2) - position[2],
  );

/** Desk, chair and standing spot for every member of one zone. */
export const placeStations = (draft: ZoneDraft, bounds: ZoneBounds): ScenePlacement[] => {
  const centerX = bounds.x0 + bounds.width / 2;
  const facingFront = draft.facing === 'front';
  const orient = (position: ScenePosition) =>
    facingFront ? turnAround(position, bounds) : position;
  return draft.members.map((member, memberIndex) => {
    const stationColumn = memberIndex % draft.columns;
    const stationRow = Math.floor(memberIndex / draft.columns);
    // The station footprint extends left (standing spot) and forward (chair) of the desk.
    const desk = point(
      centerX + (stationColumn - (draft.columns - 1) / 2) * STATION_PITCH_X + 0.2,
      0,
      bounds.z0 + ZONE_BACK_PADDING + stationRow * STATION_PITCH_Z + 0.56,
    );
    return Object.freeze({
      member: Object.freeze({
        id: member.id,
        displayName: member.displayName,
        role: member.role,
        teamId: member.teamId,
        teamName: member.teamName,
        provider: member.provider,
        avatarColor: member.avatarColor,
      }),
      zoneId: draft.id,
      position: orient(add(desk, STAND_OFFSET)),
      deskPosition: orient(desk),
      chairPosition: orient(add(desk, CHAIR_OFFSET)),
      rotationY: facingFront ? Math.PI : 0,
      // Columns further right already sit lower on screen; lifting the left ones widens that gap.
      labelLift: Math.min(0.6, (draft.columns - 1 - stationColumn) * 0.36),
    });
  });
};

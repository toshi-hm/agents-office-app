import type { ScenePlacement } from '../types.ts';
import { clamp } from './clamp.ts';

/** Fraction of the transition spent walking; the rest is spent sitting down. */
export const WALK_END = 0.76;
/** Seated thigh mesh at y = 0.418 rests on the fitted chair's y = 0.369 cushion. */
export const SEAT_DROP = 0.049;

export const sampleMemberMotion = (
  placement: ScenePlacement,
  progress: number,
  towardDesk = true,
) => {
  const [x, , z] = placement.position;
  const [chairX, , chairZ] = placement.chairPosition;
  const travel = clamp(progress / WALK_END);
  const seat = clamp((progress - WALK_END) / (1 - WALK_END));
  const stride = travel > 0 && travel < 1 ? Math.sin(travel * Math.PI * 6) : 0;
  const walkingHeading = Math.atan2(chairX - x, chairZ - z) + (towardDesk ? 0 : Math.PI);
  return {
    x: x + (chairX - x) * travel,
    y: Math.abs(stride) * 0.04 - seat * SEAT_DROP,
    z: z + (chairZ - z) * travel,
    /** Null while standing still (face the viewer); seated, face the desk from the chair. */
    heading: progress === 0 ? null : travel === 1 ? Math.PI + placement.rotationY : walkingHeading,
    seat,
    stride,
  };
};

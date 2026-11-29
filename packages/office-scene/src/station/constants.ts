export const DESK_WIDTH = 1.38;
export const PRESIDENT_DESK_WIDTH = 1.52;
export const CHAIR_WIDTH = 0.5;
/**
 * The chair sits this far behind the seated character (+Z, away from the desk) so the backrest
 * clears the torso instead of cutting through it.
 */
export const CHAIR_SETBACK = 0.06;
export const SCREEN_WIDTH = 0.52;
export const KEYBOARD_WIDTH = 0.43;
export const LAPTOP_WIDTH = 0.46;
/** Desk top height for the standard width (source ratio 0.3844 / 0.7345). */
export const DESK_HEIGHT_RATIO = 0.3844 / 0.7345;

export const EFFECT_COLORS = {
  approval: '#ff8a00',
  error: '#e5262c',
  external: '#1fb6a8',
} as const;

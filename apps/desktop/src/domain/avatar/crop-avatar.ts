export const AVATAR_SIZE = 256;

/** Square crop from the centre of a picture, as the face icons are round. */
export const centreSquare = (width: number, height: number) => {
  const side = Math.min(width, height);
  return { x: (width - side) / 2, y: (height - side) / 2, side };
};

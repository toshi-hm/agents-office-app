import { useMemo } from 'react';
import { Color } from 'three';
import type { SceneAisle } from '../types.ts';
import type { Palette } from './palettes.ts';

/** A plain runner down the central aisle, so the walkway reads as part of the floor plan. */
export const AisleRunner = ({ aisle, palette }: { aisle: SceneAisle; palette: Palette }) => {
  const colors = useMemo(() => {
    const trim = new Color(palette.wallTrim);
    return {
      border: `#${new Color(palette.rugBase).lerp(trim, 0.45).getHexString()}`,
      fill: `#${new Color(palette.rugBase).lerp(trim, 0.18).getHexString()}`,
    };
  }, [palette.rugBase, palette.wallTrim]);
  const [x, , z] = aisle.center;
  // Leave a little floor showing on both sides so the runner never touches the rugs.
  const width = Math.max(0.4, aisle.width - 0.5);
  return (
    <group name="office-aisle">
      <mesh position={[x, 0.004, z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[width, aisle.depth]} />
        <meshStandardMaterial color={colors.border} roughness={1} />
      </mesh>
      <mesh position={[x, 0.008, z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[width - 0.12, aisle.depth - 0.12]} />
        <meshStandardMaterial color={colors.fill} roughness={1} />
      </mesh>
    </group>
  );
};

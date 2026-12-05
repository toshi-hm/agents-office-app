import type { ThreeElements } from '@react-three/fiber';
import type { Ref } from 'react';
import type { Group, Object3D } from 'three';
import type { ScenePosition } from '../types.ts';

/** The member's figure; the station's frame loop moves and poses it through `ref`. */
export const AnimatedCharacter = ({
  ref,
  memberId,
  position,
  model,
  ...pointer
}: {
  ref: Ref<Group>;
  memberId: string;
  position: ScenePosition;
  model: Object3D;
} & Pick<ThreeElements['group'], 'onPointerOver' | 'onPointerOut'>) => {
  return (
    <group {...pointer} ref={ref} position={[...position]} name={`figure-${memberId}`}>
      <primitive object={model} dispose={null} />
    </group>
  );
};

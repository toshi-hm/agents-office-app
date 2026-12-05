import { FittedAsset } from '../FittedAsset.tsx';
import { SCENE_ASSET_URLS } from '../asset-manifest.ts';
import type { ScenePlacement } from '../types.ts';
import {
  CHAIR_SETBACK,
  CHAIR_WIDTH,
  DESK_HEIGHT_RATIO,
  DESK_WIDTH,
  PRESIDENT_DESK_WIDTH,
} from './constants.ts';
import { DesktopComputer } from './DesktopComputer.tsx';
import { PresidentLaptop } from './PresidentLaptop.tsx';

/**
 * Desk, chair and computer, drawn around the desk and turned with the station. The president
 * gets a wider desk and a laptop.
 */
export const DeskSetup = ({
  placement,
  screenGlow,
}: {
  placement: ScenePlacement;
  screenGlow: number;
}) => {
  const { member, deskPosition, chairPosition, rotationY } = placement;
  const president = member.role === 'president';
  const deskWidth = president ? PRESIDENT_DESK_WIDTH : DESK_WIDTH;
  const deskTop = deskWidth * DESK_HEIGHT_RATIO;
  // The chair in the station's own frame: undo the turn applied to the world position.
  const dx = chairPosition[0] - deskPosition[0];
  const dz = chairPosition[2] - deskPosition[2];
  const cos = Math.cos(rotationY);
  const sin = Math.sin(rotationY);
  const chairX = dx * cos - dz * sin;
  const chairZ = dx * sin + dz * cos;
  const Computer = president ? PresidentLaptop : DesktopComputer;
  return (
    <group position={[...deskPosition]} rotation={[0, rotationY, 0]}>
      <FittedAsset url={SCENE_ASSET_URLS.desk} width={deskWidth} />
      <FittedAsset
        url={SCENE_ASSET_URLS.chair}
        width={CHAIR_WIDTH}
        position={[chairX, chairPosition[1], chairZ + CHAIR_SETBACK]}
        rotationY={Math.PI}
      />
      <Computer deskX={0} deskTop={deskTop} deskZ={0} screenGlow={screenGlow} />
    </group>
  );
};

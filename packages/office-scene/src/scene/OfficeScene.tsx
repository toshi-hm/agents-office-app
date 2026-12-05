import { TeamLabels } from '../OfficeLabels.tsx';
import type { SceneTheme } from '../decor/palettes.ts';
import { RoomDecor } from '../decor/RoomDecor.tsx';
import { isAnimatedActivity } from '../motion/seating-rules.ts';
import { shouldShowMemberLabel } from '../scene-labels.ts';
import type { LabelMode } from '../scene-labels.ts';
import { MemberStation } from '../station/MemberStation.tsx';
import type { OfficeLayout, SceneActivities, SceneSpeeches } from '../types.ts';
import { SceneLights } from './SceneLights.tsx';
import { useSceneFrames } from './use-scene-frames.ts';

export type OfficeSceneProps = Readonly<{
  layout: OfficeLayout;
  activities: SceneActivities;
  speeches?: SceneSpeeches | undefined;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onReady?: () => void;
  labelMode: LabelMode;
  compact: boolean;
  reducedMotion: boolean;
  theme: SceneTheme;
}>;

export const OfficeScene = (props: OfficeSceneProps) => {
  const { layout, activities, selectedId, labelMode, compact, reducedMotion, theme } = props;
  const animated =
    !reducedMotion &&
    layout.members.some(({ member }) => isAnimatedActivity(activities[member.id] ?? 'idle'));
  useSceneFrames({ ...props, animated, onReady: props.onReady });

  // Bubbles overlap when many talk at once: only the selected member and the newest speaker
  // are shown in full, the rest as a single line that opens on hover.
  const newest = Object.entries(props.speeches ?? {}).reduce<[string, number] | null>(
    (best, [id, speech]) => (!best || speech.order > best[1] ? [id, speech.order] : best),
    null,
  )?.[0];

  return (
    <group>
      <SceneLights floor={layout.floor} dark={theme === 'dark'} />
      <RoomDecor layout={layout} theme={theme} />
      {/* The mini office stays uncluttered until every nameplate is asked for. */}
      <TeamLabels
        zones={layout.zones}
        compact={compact}
        visible={!compact || labelMode === 'all'}
      />
      {layout.members.map((placement) => {
        const id = placement.member.id;
        const activity = activities[id] ?? 'idle';
        return (
          <MemberStation
            key={id}
            placement={placement}
            activity={activity}
            speech={props.speeches?.[id]}
            speechExpanded={id === selectedId || id === newest}
            selected={id === selectedId}
            showLabel={shouldShowMemberLabel(labelMode, id, selectedId)}
            compact={compact}
            reducedMotion={reducedMotion}
            onSelect={props.onSelect}
          />
        );
      })}
    </group>
  );
};

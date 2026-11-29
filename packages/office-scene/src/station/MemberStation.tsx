import { useState } from 'react';
import type { AgentActivity } from '@agents-office-app/domain';
import { MemberLabel, MemberSpeech } from '../OfficeLabels.tsx';
import { sampleActivityEffect } from '../motion/activity-effect.ts';
import { getDestination, isSeatedActivity } from '../motion/seating-rules.ts';
import type { ScenePlacement, SceneSpeech } from '../types.ts';
import { ActivityBeacon } from './ActivityBeacon.tsx';
import { AnimatedCharacter } from './AnimatedCharacter.tsx';
import { DeskSetup } from './DeskSetup.tsx';
import { getLabelHeight, isAlert } from './label-height.ts';
import { StatusRing } from './StatusRing.tsx';
import { useCharacter } from './use-character.ts';
import { useStationMotion } from './use-station-motion.ts';
import { useStationPointer } from './use-station-pointer.ts';

/** Height of the speech bubble's tail above the nameplate. */
const SPEECH_LIFT = 0.34;

export type MemberStationProps = Readonly<{
  placement: ScenePlacement;
  activity: AgentActivity;
  speech?: SceneSpeech | undefined;
  /** Full bubble rather than a one-line summary. */
  speechExpanded?: boolean | undefined;
  selected: boolean;
  showLabel: boolean;
  compact: boolean;
  reducedMotion: boolean;
  onSelect: (id: string) => void;
}>;

/** One member's desk, figure, floor markers and nameplate. */
export const MemberStation = (props: MemberStationProps) => {
  const { placement, activity, selected, onSelect } = props;
  const { member } = placement;
  const { model, pose } = useCharacter(member.avatarColor);
  const refs = useStationMotion({ ...props, pose });
  const [hovered, setHovered] = useState(false);
  const pointer = useStationPointer(member.id, onSelect, setHovered);
  const { beacon, screenGlow } = sampleActivityEffect(activity, 0, true);
  const destination = getDestination(placement, activity);
  const labelHeight = getLabelHeight(
    isSeatedActivity(activity),
    placement.labelLift,
    isAlert(beacon),
  );

  return (
    <group name={`office-member-${member.id}`} onClick={pointer.onClick}>
      <DeskSetup placement={placement} screenGlow={screenGlow} />
      <StatusRing
        ref={refs.footing}
        pulseRef={refs.pulseRing}
        position={destination}
        member={member}
        selected={selected}
        beacon={beacon}
      />
      {isAlert(beacon) && (
        <ActivityBeacon ref={refs.beacon} kind={beacon} destination={destination} />
      )}
      <AnimatedCharacter
        onPointerOver={pointer.onPointerOver}
        onPointerOut={pointer.onPointerOut}
        ref={refs.figure}
        memberId={member.id}
        position={destination}
        model={model}
      />
      <group ref={refs.labelAnchor} position={[destination[0], 0, destination[2]]}>
        <MemberLabel
          visible={hovered || props.showLabel}
          interactive={props.showLabel}
          position={[0, labelHeight, 0]}
          member={member}
          activity={activity}
          selected={selected}
          compact={props.compact}
          onSelect={onSelect}
        />
        {props.speech && (
          <MemberSpeech
            position={[0, labelHeight + SPEECH_LIFT, 0]}
            speech={props.speech}
            name={member.displayName}
            compact={props.compact}
            expanded={props.speechExpanded ?? true}
            reducedMotion={props.reducedMotion}
            onSelect={() => onSelect(member.id)}
          />
        )}
      </group>
    </group>
  );
};

import { Html } from '@react-three/drei';
import { Nameplate } from './Nameplate.tsx';
import type { NameplateProps } from './Nameplate.tsx';
import { SpeechBubble } from './SpeechBubble.tsx';
import type { ScenePosition, SceneSpeech, SceneZone } from './types.ts';

/** Floating team signs, anchored to a front corner of each rug. */
export const TeamLabels = ({
  zones,
  compact,
  visible,
}: {
  zones: readonly SceneZone[];
  compact: boolean;
  visible: boolean;
}) => {
  return (
    <group name="team-labels">
      {zones.map((zone) => (
        <Html
          key={zone.id}
          position={[...zone.labelPosition]}
          center
          zIndexRange={[4, 1]}
          wrapperClass="ao-label-layer"
          style={{ pointerEvents: 'none' }}
        >
          <div
            className="ao-team-label"
            data-compact={compact}
            hidden={!visible}
            data-scene-label="team"
            aria-hidden="true"
          >
            <span className="ao-team-label__dot" style={{ background: zone.color }} />
            {zone.teamName}
          </div>
        </Html>
      ))}
    </group>
  );
};

/**
 * Hidden rather than unmounted: drei tears its DOM root down synchronously, which React reports as
 * an error when it happens during a render.
 */
export const MemberLabel = ({
  position,
  visible,
  interactive = true,
  ...props
}: NameplateProps & { position: ScenePosition; visible: boolean; interactive?: boolean }) => {
  return (
    <Html
      position={[...position]}
      center
      zIndexRange={props.selected ? [30, 22] : [20, 6]}
      wrapperClass="ao-label-layer"
      style={{ pointerEvents: 'none' }}
    >
      <div hidden={!visible} data-interactive={interactive} inert={!interactive}>
        <Nameplate {...props} />
      </div>
    </Html>
  );
};

/** A speech bubble anchored above a member, its tail pointing at the nameplate. */
export const MemberSpeech = ({
  position,
  speech,
  name,
  compact,
  expanded,
  reducedMotion,
  onSelect,
}: {
  position: ScenePosition;
  speech: SceneSpeech;
  name: string;
  compact: boolean;
  expanded: boolean;
  reducedMotion: boolean;
  onSelect: () => void;
}) => {
  return (
    <Html
      position={[...position]}
      zIndexRange={expanded ? [44, 36] : [34, 26]}
      wrapperClass="ao-label-layer ao-speech-layer"
      // Anchored at the tail: the bubble grows upwards from the member.
      style={{ pointerEvents: 'none', transform: 'translate(-50%, -100%)' }}
    >
      <div className="ao-speech-anchor" data-compact={compact}>
        <SpeechBubble
          speech={speech}
          name={name}
          expanded={expanded}
          reducedMotion={reducedMotion}
          onSelect={onSelect}
        />
      </div>
    </Html>
  );
};

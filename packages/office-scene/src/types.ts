import type { Agent, AgentActivity, Team } from '@agents-office-app/domain';

/** The identity fields the diorama needs. A domain `Agent` satisfies this as-is. */
export type SceneMember = Pick<
  Agent,
  'id' | 'displayName' | 'role' | 'teamId' | 'teamName' | 'provider' | 'avatarColor'
>;

/** A domain `Team` satisfies this as-is. */
export type SceneTeam = Pick<Team, 'id' | 'name' | 'kind' | 'color' | 'sortOrder'>;

/** A member's latest remark, shown as a speech bubble above them. */
export type SceneSpeech = Readonly<{
  /** Changes with each new remark, so the bubble shows again. */
  key: string;
  text: string;
  /** How long the bubble stays up, in milliseconds. */
  durationMs: number;
  /** Grows with each remark across the office; the newest remark is shown in full. */
  order: number;
}>;

/** Remarks by member id. Members without one show no bubble. */
export type SceneSpeeches = Readonly<Record<string, SceneSpeech>>;

/** Same shape as `OfficeSnapshot.agentActivities`. */
export type SceneActivities = Readonly<Record<string, AgentActivity>>;

export type ScenePosition = readonly [x: number, y: number, z: number];

export type ScenePlacement = Readonly<{
  member: SceneMember;
  /** The `SceneZone.id` this station stands on. */
  zoneId: string;
  /** Where the character stands while it has nothing to do. */
  position: ScenePosition;
  deskPosition: ScenePosition;
  chairPosition: ScenePosition;
  /**
   * Turn of the whole station around the desk. 0 seats the member facing -Z (towards the back
   * wall); π turns them round to face +Z, which the president uses to look over the office.
   */
  rotationY: number;
  /** Extra nameplate height, used to stagger neighbouring labels. */
  labelLift: number;
}>;

export type SceneZone = Readonly<{
  /** Stable key: the team id, or 'president' for the president's own seat. */
  id: string;
  /** Null for the president's seat, which belongs to no department. */
  teamId: string | null;
  teamName: string;
  color: string;
  kind: Team['kind'];
  center: ScenePosition;
  width: number;
  depth: number;
  labelPosition: ScenePosition;
}>;

export type SceneDecor = Readonly<{
  kind: 'bookcase' | 'plant' | 'lamp';
  position: ScenePosition;
  rotationY: number;
}>;

/** The walkway kept clear between the left and right department columns. */
export type SceneAisle = Readonly<{
  center: ScenePosition;
  width: number;
  depth: number;
}>;

export type OfficeLayout = Readonly<{
  members: readonly ScenePlacement[];
  zones: readonly SceneZone[];
  /** Null when there are no department zones to split. */
  aisle: SceneAisle | null;
  decor: readonly SceneDecor[];
  floor: Readonly<{
    width: number;
    depth: number;
    center: ScenePosition;
  }>;
  wallHeight: number;
}>;

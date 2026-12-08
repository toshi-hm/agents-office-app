import { useState } from 'react';
import { OfficeViewport } from '@agents-office-app/office-scene';
import type { LabelMode, SceneSpeeches } from '@agents-office-app/office-scene';
import type { OfficeSnapshot } from '@agents-office-app/domain';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import type { ConnectionState } from '../../domain/office/connection.ts';
import type { ResolvedTheme } from '../../domain/shell/theme.ts';
import { ConnectionCard } from '../molecules/ConnectionCard.tsx';
import { MiniAgentPopover } from '../organisms/MiniAgentPopover.tsx';
import { MiniOfficeHud } from '../organisms/MiniOfficeHud.tsx';
import { MiniOfficeLayout } from '../templates/MiniOfficeLayout.tsx';
import type { KeyCombo } from '../../domain/shell/shortcuts.ts';

/** Mini floating office page wiring the diorama, HUD bar and selected agent popover into the template. */
export const MiniOfficePage = (props: {
  snapshot: OfficeSnapshot | null;
  speeches: SceneSpeeches;
  avatarUrls?: Readonly<Record<string, string>> | undefined;
  connection: ConnectionState;
  error: string | null;
  selectedId: string | null;
  deskVisit?: { agentId: string } | null;
  theme: ResolvedTheme;
  /** Native windows keep the traffic lights, so the bar starts to their right. */
  native: boolean;
  pinned: boolean;
  actions: OfficeActions;
  onTogglePin: () => void;
  onExpand: () => void;
  onRetry: () => void;
  expandShortcut?: KeyCombo | null | undefined;
}) => {
  const { snapshot, avatarUrls, connection, selectedId, actions, onExpand } = props;
  const [labelMode, setLabelMode] = useState<LabelMode>('focus');
  const selected = snapshot?.agents.find((agent) => agent.id === selectedId) ?? null;

  return (
    <MiniOfficeLayout
      native={props.native}
      stage={
        snapshot ? (
          <OfficeViewport
            compact
            members={snapshot.agents}
            teams={snapshot.teams}
            activities={snapshot.agentActivities}
            speeches={props.speeches}
            selectedId={selectedId}
            deskVisit={props.deskVisit ?? null}
            onSelect={actions.select}
            theme={props.theme}
            labelMode={labelMode}
          />
        ) : (
          <ConnectionCard connection={connection} error={props.error} onRetry={props.onRetry} />
        )
      }
      hud={
        <MiniOfficeHud
          snapshot={snapshot}
          connection={connection}
          labelMode={labelMode}
          pinned={props.pinned}
          actions={actions}
          onLabelModeChange={setLabelMode}
          onTogglePin={props.onTogglePin}
          onExpand={onExpand}
          expandShortcut={props.expandShortcut}
        />
      }
      popover={
        snapshot &&
        selected && (
          <MiniAgentPopover
            snapshot={snapshot}
            agent={selected}
            avatarUrl={avatarUrls?.[selected.id]}
            actions={actions}
            onExpand={onExpand}
          />
        )
      }
    />
  );
};

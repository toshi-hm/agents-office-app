import { X } from 'lucide-react';
import { ROLE_LABELS } from '@agents-office-app/domain';
import type { Agent, AgentActivity, ExternalSession } from '@agents-office-app/domain';
import {
  describeExternalLocation,
  describeExternalSessionDetail,
} from '../../domain/office/external-location.ts';
import { ActivityBadge } from '../atoms/ActivityBadge.tsx';
import { Avatar } from '../atoms/Avatar.tsx';
import { IconButton } from '../atoms/IconButton.tsx';

export const AgentInspectorHeader = ({
  agent,
  avatarUrl,
  activity,
  externalSession,
  onClose,
}: {
  agent: Agent;
  avatarUrl?: string | null | undefined;
  activity: AgentActivity;
  /** The CLI session the agent runs outside the office, shown while `activity` is external. */
  externalSession?: ExternalSession | undefined;
  onClose: () => void;
}) => (
  <>
    <header className="profile">
      <Avatar name={agent.displayName} color={agent.avatarColor} src={avatarUrl} size="lg" />
      <div className="profile__text">
        <h2>{agent.displayName}</h2>
        <p>
          {ROLE_LABELS[agent.role]}
          {agent.teamName && `・${agent.teamName}`}
        </p>
        <ActivityBadge activity={activity} />
        {activity === 'external' && externalSession && (
          <p className="profile__external" title={describeExternalSessionDetail(externalSession)}>
            {describeExternalLocation(externalSession)}
          </p>
        )}
      </div>
      <IconButton aria-label="選択を解除" title="選択を解除 (esc)" onClick={onClose}>
        <X size={15} aria-hidden="true" />
      </IconButton>
    </header>
    {agent.statusNote && <p className="profile__note">{agent.statusNote}</p>}
  </>
);

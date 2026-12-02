import { X } from 'lucide-react';
import { ROLE_LABELS } from '@agents-office-app/domain';
import type { Agent, AgentActivity } from '@agents-office-app/domain';
import { ActivityBadge } from '../atoms/ActivityBadge.tsx';
import { Avatar } from '../atoms/Avatar.tsx';
import { IconButton } from '../atoms/IconButton.tsx';

export const AgentInspectorHeader = ({
  agent,
  avatarUrl,
  activity,
  onClose,
}: {
  agent: Agent;
  avatarUrl?: string | null | undefined;
  activity: AgentActivity;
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
      </div>
      <IconButton aria-label="選択を解除" title="選択を解除 (esc)" onClick={onClose}>
        <X size={15} aria-hidden="true" />
      </IconButton>
    </header>
    {agent.statusNote && <p className="profile__note">{agent.statusNote}</p>}
  </>
);

import type { Agent, Team } from '@agents-office-app/domain';
import { AVATAR_COLORS } from '../../domain/agent/agent-form.ts';
import type { AgentForm } from '../../domain/agent/agent-form.ts';
import { getModelForProvider } from '../../domain/agent/provider-models.ts';
import { ColorSwatches } from '../atoms/ColorSwatches.tsx';
import { TextField } from '../atoms/TextField.tsx';
import { WorkspaceField } from '../atoms/WorkspaceField.tsx';
import { AvatarField } from './AvatarField.tsx';
import { ProviderModelFields } from './ProviderModelFields.tsx';
import { RoleTeamFields } from './RoleTeamFields.tsx';

export const AgentFormFields = ({
  form,
  agent,
  savedAvatarUrl,
  teams,
  canBrowse,
  onResizeAvatar,
  onPatch,
  onBrowse,
}: {
  form: AgentForm;
  agent: Agent | undefined;
  savedAvatarUrl?: string | null | undefined;
  teams: readonly Team[];
  canBrowse: boolean;
  onResizeAvatar: (file: File) => Promise<Blob>;
  onPatch: (next: Partial<AgentForm>) => void;
  onBrowse: () => void;
}) => (
  <>
    <TextField
      label="名前"
      data-autofocus
      value={form.displayName}
      maxLength={40}
      placeholder="例: 佐藤 みどり"
      onChange={(displayName) => onPatch({ displayName })}
    />
    <AvatarField
      hasSavedAvatar={Boolean(agent?.avatarUpdatedAt)}
      savedAvatarUrl={savedAvatarUrl}
      displayName={form.displayName}
      avatarColor={form.avatarColor}
      value={form.avatar}
      onResizeAvatar={onResizeAvatar}
      onChange={(avatar) => onPatch({ avatar })}
    />
    <RoleTeamFields
      role={form.role}
      teamId={form.teamId}
      teams={teams}
      onRole={(role) => onPatch({ role })}
      onTeam={(teamId) => onPatch({ teamId })}
    />
    <ProviderModelFields
      provider={form.provider}
      model={form.model}
      effort={form.effort}
      agent={agent}
      onProvider={(provider) =>
        onPatch({ provider, model: getModelForProvider(provider, agent) })
      }
      onModel={(model) => onPatch({ model })}
      onEffort={(effort) => onPatch({ effort })}
    />
    <WorkspaceField
      value={form.workspacePath}
      placeholder={agent ? '空欄なら変更しません' : '空欄で既定のフォルダ'}
      canBrowse={canBrowse}
      onChange={(workspacePath) => onPatch({ workspacePath })}
      onBrowse={onBrowse}
    />
    <ColorSwatches
      legend="テーマカラー"
      colors={AVATAR_COLORS}
      value={form.avatarColor}
      onChange={(avatarColor) => onPatch({ avatarColor })}
    />
  </>
);

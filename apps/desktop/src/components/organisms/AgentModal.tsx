import { useRef, useState } from 'react';
import type { Agent, Team } from '@agents-office-app/domain';
import { useDialogForm } from '../../application/hooks/useDialogForm.ts';
import { createAgentForm, validateAgentForm } from '../../domain/agent/agent-form.ts';
import type { AgentForm } from '../../domain/agent/agent-form.ts';
import { resizeAvatar } from '../../infrastructure/avatar/resize-avatar.ts';
import { AgentFormFields } from '../molecules/AgentFormFields.tsx';
import { ModalDialog } from './ModalDialog.tsx';

export const AgentModal = ({
  agent,
  savedAvatarUrl,
  teams,
  canBrowse,
  onPickDirectory,
  onResizeAvatar = resizeAvatar,
  onSubmit,
  onClose,
}: {
  /** Undefined creates a new agent. */
  agent: Agent | undefined;
  savedAvatarUrl?: string | null | undefined;
  teams: readonly Team[];
  canBrowse: boolean;
  onPickDirectory: (current: string) => Promise<string | null>;
  onResizeAvatar?: (file: File) => Promise<Blob>;
  /** `created` lives as long as the dialog; see `submitAgent`. */
  onSubmit: (form: AgentForm, created: { current: Agent | null }) => Promise<void>;
  onClose: () => void;
}) => {
  const [form, setForm] = useState(() => createAgentForm(agent, teams));
  const { busy, error, submit, browse } = useDialogForm(onPickDirectory);
  const created = useRef<Agent | null>(null);
  const patch = (next: Partial<AgentForm>) => setForm((current) => ({ ...current, ...next }));

  return (
    <ModalDialog
      title={agent ? '社員を編集' : '社員を追加'}
      submitLabel={busy ? '保存中…' : agent ? '保存する' : '追加する'}
      canSubmit={!busy && validateAgentForm(form) === null}
      busy={busy}
      error={error}
      onSubmit={() => void submit(() => onSubmit(form, created))}
      onClose={onClose}
    >
      <AgentFormFields
        form={form}
        agent={agent}
        savedAvatarUrl={savedAvatarUrl}
        teams={teams}
        canBrowse={canBrowse}
        onResizeAvatar={onResizeAvatar}
        onPatch={patch}
        onBrowse={() => browse(form.workspacePath, (workspacePath) => patch({ workspacePath }))}
      />
    </ModalDialog>
  );
};

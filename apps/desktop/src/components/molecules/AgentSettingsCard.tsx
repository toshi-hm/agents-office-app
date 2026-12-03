import { BookOpen, Pencil, Trash2 } from 'lucide-react';
import type { Agent } from '@agents-office-app/domain';
import { ConfirmButton } from '../atoms/ConfirmButton.tsx';
import { AgentMetaGrid } from './AgentMetaGrid.tsx';
import { WorkspaceButtons } from './WorkspaceButtons.tsx';

export const AgentSettingsCard = ({
  agent,
  deleteBusy,
  onEdit,
  onDelete,
  onOpenInFinder,
  onOpenInTerminal,
}: {
  agent: Agent;
  deleteBusy: boolean;
  onEdit: (agentId: string) => void;
  onDelete: (agentId: string) => void;
  onOpenInFinder: (path: string) => void;
  onOpenInTerminal: (path: string) => void;
}) => (
  <section className="card">
    <h3 className="section-title">設定</h3>
    <AgentMetaGrid agent={agent} />
    <WorkspaceButtons
      path={agent.workspacePath}
      onOpenInFinder={onOpenInFinder}
      onOpenInTerminal={onOpenInTerminal}
    />
    {agent.profilePath && (
      <div className="button-row">
        <button
          type="button"
          className="button"
          title={agent.profilePath}
          onClick={() => onOpenInFinder(agent.profilePath!)}
        >
          <BookOpen size={13} aria-hidden="true" />
          指示・記憶のフォルダ
        </button>
      </div>
    )}
    <div className="button-row button-row--end">
      <button type="button" className="button" onClick={() => onEdit(agent.id)}>
        <Pencil size={13} aria-hidden="true" />
        編集
      </button>
      <ConfirmButton
        confirmLabel="本当に削除する"
        disabled={deleteBusy}
        onConfirm={() => onDelete(agent.id)}
      >
        <Trash2 size={13} aria-hidden="true" />
        削除
      </ConfirmButton>
    </div>
  </section>
);

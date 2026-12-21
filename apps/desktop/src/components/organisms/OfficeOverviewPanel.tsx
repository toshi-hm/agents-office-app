import { useNow } from '../../application/hooks/useNow.ts';
import { formatUsage } from '../../domain/shared/format-usage.ts';
import { TemplatePicker } from './TemplatePicker.tsx';
import type { OfficeSnapshot } from '@agents-office-app/domain';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import { getPendingApprovals } from '../../domain/approval/pending-approvals.ts';
import { countByActivity } from '../../domain/office/office-summary.ts';
import { ApprovalQueue } from '../molecules/ApprovalQueue.tsx';
import { DemoCard } from '../molecules/DemoCard.tsx';
import { OfficeStats } from '../molecules/OfficeStats.tsx';
import { QuickTaskForm } from '../molecules/QuickTaskForm.tsx';
import { renderAttachments } from './AttachmentBar.tsx';
import { renderVoice } from './VoiceButton.tsx';

/** Shown in the inspector while no agent is selected. */
export const OfficeOverviewPanel = ({
  snapshot,
  actions,
}: {
  snapshot: OfficeSnapshot;
  actions: OfficeActions;
}) => {
  const today = new Date(useNow(true, 60_000)).toDateString();
  const approvals = getPendingApprovals(snapshot.approvals);
  const counts = countByActivity(snapshot);
  const president = snapshot.agents.find((agent) => agent.role === 'president');
  return (
    <div className="inspector__scroll">
      <header className="summary">
        <h2>オフィスの様子</h2>
        <p>社員を選ぶと、仕事の依頼やログの確認ができます。</p>
        {snapshot.health.operatingState === 'degraded' && (
          <p className="notice notice--error">バックエンドが縮退運転中です。</p>
        )}
      </header>
      {president && (
        <QuickTaskForm
          projects={snapshot.projects}
          agent={president}
          busy={actions.isBusy(`assign:${president.id}`)}
          onAssign={actions.assign}
          onOpenTaskModal={actions.openTaskModal}
          voice={renderVoice}
          agents={snapshot.agents}
          teams={snapshot.teams}
          templates={(insert) => <TemplatePicker onInsert={insert} />}
          attachments={renderAttachments}
          title="社長に依頼"
        />
      )}
      <OfficeStats
        workingCount={counts.working}
        queuedTasks={snapshot.health.queuedTasks}
        pendingApprovals={approvals.length}
        externalSessionsCount={snapshot.health.externalSessionsCount}
      />
      <p className="empty">
        今日のトークンと費用
        <br />
        {formatUsage(
          snapshot.executions.filter(
            (run) => run.finishedAt && new Date(run.finishedAt).toDateString() === today,
          ),
        )}
      </p>
      <ApprovalQueue
        approvals={approvals}
        agents={snapshot.agents}
        isApprovalBusy={(approvalId) => actions.isBusy(`approval:${approvalId}`)}
        onDecide={actions.decide}
        onSelectAgent={actions.select}
      />
      <DemoCard busy={actions.isBusy('demo')} onRunDemo={actions.runDemo} />
    </div>
  );
};

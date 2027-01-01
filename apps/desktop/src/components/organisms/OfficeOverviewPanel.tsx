import { useContext } from 'react';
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
import { PlanDraftsContext } from './plan-drafts.ts';
import { KeptDraft } from './KeptDraft.tsx';
import { renderVoice } from './VoiceButton.tsx';

/** Shown in the inspector while no agent is selected. */
export const OfficeOverviewPanel = ({
  snapshot,
  actions,
}: {
  snapshot: OfficeSnapshot;
  actions: OfficeActions;
}) => {
  const drafts = useContext(PlanDraftsContext);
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
        <KeptDraft id="president">
          {(draft) => (
            <QuickTaskForm
              projects={snapshot.projects}
              agent={president}
              busy={actions.isBusy(`assign:${president.id}`)}
              onAssign={actions.assign}
              onOpenTaskModal={(agentId, quick) => actions.openTaskModal(agentId, undefined, quick)}
              voice={renderVoice}
              agents={snapshot.agents}
              teams={snapshot.teams}
              templates={(insert) => <TemplatePicker onInsert={insert} />}
              attachments={renderAttachments}
              title="社長に依頼"
              keptDraft={draft}
            />
          )}
        </KeptDraft>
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
        {formatUsage(snapshot.costBudget ? [snapshot.costBudget.todayUsage] : [])}
        {snapshot.costBudget?.todayPartial && '（一部不明）'}
        <br />
        今月の既知の費用 ${Number((snapshot.costBudget?.monthlyCostUsd ?? 0).toPrecision(8))}
      </p>
      <ApprovalQueue
        approvals={approvals}
        agents={snapshot.agents}
        drafts={drafts}
        isApprovalBusy={(approvalId) => actions.isBusy(`approval:${approvalId}`)}
        onDecide={actions.decide}
        onSelectAgent={actions.select}
      />
      <DemoCard busy={actions.isBusy('demo')} onRunDemo={actions.runDemo} />
    </div>
  );
};

import { useEffect, useRef, useState, useContext } from 'react';
import type { ReactNode } from 'react';
import type { Agent, ExecutionLog, OfficeSnapshot } from '@agents-office-app/domain';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import { useNow } from '../../application/hooks/useNow.ts';
import { summarizeAgentWork } from '../../domain/agent/agent-stats.ts';
import { getPendingApprovals } from '../../domain/approval/pending-approvals.ts';
import type { InspectorTab } from '../../domain/shell/ui-state.ts';
import { getCurrentTask, isTaskActive } from '../../domain/task/task-filter.ts';
import { AgentSettingsCard } from '../molecules/AgentSettingsCard.tsx';
import { AgentStatsCard } from '../molecules/AgentStatsCard.tsx';
import { ApprovalCard } from '../molecules/ApprovalCard.tsx';
import { InspectorTabs, inspectorPanelId, inspectorTabId } from '../molecules/InspectorTabs.tsx';
import { QuickTaskForm } from '../molecules/QuickTaskForm.tsx';
import type { VoiceSlot } from '../molecules/voice-slot.ts';
import { renderAttachments } from './AttachmentBar.tsx';
import { KeptDraft } from './KeptDraft.tsx';
import { PlanDraftsContext } from './plan-drafts.ts';
import { renderVoice } from './VoiceButton.tsx';
import { CurrentTaskCard } from './CurrentTaskCard.tsx';

const Panel = ({
  id,
  active,
  children,
}: {
  id: InspectorTab;
  active: boolean;
  children: ReactNode;
}) => (
  // Every panel stays mounted so a draft or the chat's scroll position survives a tab switch.
  <div
    id={inspectorPanelId(id)}
    className={`inspector__panel inspector__panel--${id}`}
    role="tabpanel"
    aria-labelledby={inspectorTabId(id)}
    hidden={!active}
  >
    {children}
  </div>
);

/**
 * Approvals stay above the tabs; the tabs fit the rest into the window without scrolling the
 * inspector: asking for work, the request conversation with its reply box, and the agent itself.
 */
export const AgentInspectorBody = ({
  snapshot,
  agent,
  avatarUrls,
  taskId,
  taskOpens = 0,
  onNavigate,
  onHoldTask,
  logs,
  actions,
  now: fixedNow,
}: {
  snapshot: OfficeSnapshot;
  agent: Agent;
  avatarUrls?: Readonly<Record<string, string>> | undefined;
  /** The request to show; null shows the agent's current one. */
  taskId: string | null;
  /** Bumped on every explicit open of a request, which brings its conversation tab up. */
  taskOpens?: number;
  /** Told when the user switches tabs, so a late result does not override that choice. */
  onNavigate?: () => void;
  /** Keeps showing this request while a reply to it is being written. */
  onHoldTask?: ((taskId: string) => void) | undefined;
  logs: readonly ExecutionLog[];
  actions: OfficeActions;
  /** For deterministic tests; otherwise follows the clock once a minute. */
  now?: number | undefined;
}) => {
  const drafts = useContext(PlanDraftsContext);
  const statsClock = useNow(fixedNow === undefined, 60_000);
  const now = fixedNow ?? statsClock;
  const approvals = getPendingApprovals(snapshot.approvals, agent.id);
  const history = snapshot.tasks.filter((t) => t.agentId === agent.id && !t.archivedAt);
  const chosen = taskId
    ? snapshot.tasks.find((t) => t.id === taskId && t.agentId === agent.id)
    : undefined;
  // Requests are never deleted, so a chosen one missing here has just been created and is still on
  // its way. Falling back to older work would put its reply box under the wrong request.
  const loading = taskId !== null && !snapshot.tasks.some((t) => t.id === taskId);
  const task = loading ? null : (chosen ?? getCurrentTask(snapshot.tasks, agent.id));
  const queued = snapshot.tasks.filter((t) => t.agentId === agent.id && t.status === 'queued');
  const stats = summarizeAgentWork(
    snapshot.agentWork?.[agent.id],
    snapshot.executions,
    agent.id,
    now,
  );
  // A new agent has nothing to talk about yet, so it opens on asking for work.
  const [tab, setTab] = useState<InspectorTab>(task || loading ? 'conversation' : 'quick');

  // Opening a request from anywhere (the task list, a handoff, the picker, a new request) shows
  // its conversation, even when it is the request already selected.
  const seenOpens = useRef(taskOpens);
  useEffect(() => {
    if (taskOpens !== seenOpens.current) setTab('conversation');
    seenOpens.current = taskOpens;
  }, [taskOpens]);

  const choose = (next: InspectorTab) => {
    onNavigate?.();
    setTab(next);
  };

  // Hidden panels stay mounted, so leaving one must take its button away to end the recording.
  const voiceOn = (id: InspectorTab): VoiceSlot => (tab === id ? renderVoice : () => null);

  return (
    <>
      {approvals.length > 0 && (
        <div className="inspector__approvals">
          {approvals.map((approval) => (
            <ApprovalCard
              key={approval.id}
              approval={approval}
              agents={snapshot.agents}
              drafts={drafts}
              busy={actions.isBusy(`approval:${approval.id}`)}
              onDecide={actions.decide}
            />
          ))}
        </div>
      )}
      <InspectorTabs tab={tab} live={task ? isTaskActive(task.status) : false} onChange={choose} />
      <Panel id="quick" active={tab === 'quick'}>
        <KeptDraft id={`quick:${agent.id}`}>
          {(draft) => (
            <QuickTaskForm
              projects={snapshot.projects}
              agent={agent}
              busy={actions.isBusy(`assign:${agent.id}`)}
              onAssign={actions.assign}
              onOpenTaskModal={(agentId, quick) => actions.openTaskModal(agentId, undefined, quick)}
              voice={voiceOn('quick')}
              attachments={renderAttachments}
              keptDraft={draft}
            />
          )}
        </KeptDraft>
      </Panel>
      <Panel id="conversation" active={tab === 'conversation'}>
        <CurrentTaskCard
          task={task}
          history={task && !history.includes(task) ? [task, ...history] : history}
          allTasks={snapshot.tasks}
          executions={snapshot.executions}
          agents={snapshot.agents}
          avatarUrls={avatarUrls}
          queuedCount={queued.length}
          logs={logs}
          actions={actions}
          loading={loading}
          visible={tab === 'conversation'}
          voice={voiceOn('conversation')}
          now={fixedNow}
          onAskNew={() => choose('quick')}
          onHoldTask={onHoldTask}
        />
      </Panel>
      <Panel id="settings" active={tab === 'settings'}>
        <AgentSettingsCard
          agent={agent}
          deleteBusy={actions.isBusy(`delete:${agent.id}`)}
          onEdit={actions.openAgentModal}
          onDelete={actions.deleteAgent}
          onOpenInFinder={actions.openInFinder}
          onOpenInTerminal={actions.openInTerminal}
        />
        <AgentStatsCard stats={stats} now={now} />
      </Panel>
    </>
  );
};

import type {
  ApprovalDecision,
  DelegationPlanItem,
  RelayStep,
  Task,
} from '@agents-office-app/domain';
import type { DemoKind, OfficeRepository } from '../../domain/ports/office-repository.ts';
import type { QuickRequest } from '../../domain/shell/ui-state.ts';

/** User intents shared across full and mini office pages/organisms. `isBusy` guards double submission. */
export type OfficeActions = Readonly<{
  select: (agentId: string | null) => void;
  /** Shows one request's conversation in the inspector, selecting its agent. */
  openTask: (taskId: string) => void;
  decide: (
    approvalId: string,
    decision: ApprovalDecision,
    delegations?: readonly DelegationPlanItem[],
  ) => void;
  archiveTask: (taskId: string, archived: boolean) => void;
  instructTask: (taskId: string, prompt: string) => Promise<boolean>;
  stopTask: (taskId: string) => void;
  taskChanges: OfficeRepository['taskChanges'];
  retryTask: (taskId: string) => void;
  resumeTask: (taskId: string) => void;
  /** Sends a reserved request right away. */
  sendReservation: (scheduleId: string) => void;
  cancelReservation: (scheduleId: string) => void;
  assign: (
    agentId: string,
    prompt: string,
    projectId?: string,
    relay?: readonly RelayStep[],
  ) => Promise<boolean>;
  /** `quick` carries over what was written in a quick form. */
  openTaskModal: (agentId?: string, source?: Task, quick?: QuickRequest) => void;
  openAgentModal: (agentId?: string) => void;
  openSettingsModal: () => void;
  openWorktreesModal: (projectId: string, focusTarget?: string) => void;
  deleteAgent: (agentId: string) => void;
  openInFinder: (path: string) => void;
  openInTerminal: (path: string) => void;
  runDemo: (kind: DemoKind) => void;
  isBusy: (key: string) => boolean;
}>;

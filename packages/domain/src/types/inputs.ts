import type { AgentRole, ProviderKind, ReasoningEffort } from './agent.ts';
import type { ApprovalDecision, DelegationPlanItem } from './execution.ts';
import type { TaskKind } from './task.ts';

export type CreateAgentInput = Readonly<{
  displayName: string;
  role: AgentRole;
  /** Required for everyone but the president, who belongs to no department. */
  teamId?: string | null;
  provider: ProviderKind;
  model?: string;
  effort?: ReasoningEffort;
  workspacePath?: string;
  avatarColor?: string;
}>;

export type UpdateAgentInput = Readonly<{
  displayName?: string;
  role?: AgentRole;
  teamId?: string | null;
  provider?: ProviderKind;
  model?: string;
  effort?: ReasoningEffort;
  workspacePath?: string;
  avatarColor?: string;
  statusNote?: string | null;
}>;

/** A request to make once the one before it has finished successfully. */
export type RelayStep = Readonly<{ agentId: string; prompt: string }>;

export type CreateTaskInput = Readonly<{
  title: string;
  prompt: string;
  kind?: TaskKind;
  agentId: string;
  provider?: ProviderKind;
  model?: string;
  effort?: ReasoningEffort;
  workspacePath?: string;
  projectId?: string | null;
  /**
   * Folders the run may change besides its workspace. The server fills it from the project;
   * the HTTP API cannot supply it.
   */
  directories?: readonly string[];
  /** Files anywhere may be changed: the project had no folders. Set by the server only. */
  anywhere?: boolean;
  /** Requests to hand on in order, each with the result of the one before it. */
  relay?: readonly RelayStep[];
}>;

export type DecideApprovalInput = Readonly<{
  decision: ApprovalDecision;
  /** Edited delegation list when approving a `delegation.plan` request. */
  delegations?: readonly DelegationPlanItem[];
}>;

export type ProviderKind = 'claude' | 'codex' | 'agy' | 'demo';

export type AgentRole = 'president' | 'dept_manager' | 'employee';

export type TeamKind = 'executive' | 'department';

export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh';

export type AgentActivity =
  | 'idle'
  | 'starting'
  | 'working'
  | 'waiting_approval'
  | 'error'
  | 'external';

export type WindowMode = 'full' | 'mini';

export type Team = Readonly<{
  id: string;
  name: string;
  kind: TeamKind;
  color: string;
  sortOrder: number;
}>;

export type Agent = Readonly<{
  id: string;
  displayName: string;
  role: AgentRole;
  /** Null for the president, who stands above every department. */
  teamId: string | null;
  teamName: string | null;
  provider: ProviderKind;
  model: string;
  effort: ReasoningEffort;
  workspacePath: string;
  avatarColor: string;
  statusNote: string | null;
  /** Folder holding the agent's AGENTS.md, soul/ and memory/. */
  profilePath?: string;
  /** When the face picture last changed; null or absent when none is set. */
  avatarUpdatedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}>;

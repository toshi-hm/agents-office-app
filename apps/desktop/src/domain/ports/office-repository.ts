import type {
  Agent,
  ChangeSummary,
  ChangeAction,
  ApprovalDecision,
  ApprovalRequest,
  DelegationPlanItem,
  CreateAgentInput,
  CreateProjectInput,
  CreateReservationInput,
  CreateScheduleInput,
  CreateTaskInput,
  CreateWorktreePrInput,
  ExecutionLog,
  FileAccessArea,
  IntegrationReport,
  OfficeSettings,
  OfficeSnapshot,
  OpenWorktreeApp,
  Project,
  ProjectWorktree,
  PromptTemplate,
  TemplateInput,
  Task,
  TaskSchedule,
  UpdateAgentInput,
  UpdateProjectInput,
  UpdateScheduleInput,
  UpdateSettingsInput,
  VoiceStatus,
  WorktreeBulkCleanupResult,
  WorktreePrResult,
} from '@agents-office-app/domain';

export type DemoKind = 'kickoff' | 'approval' | 'stop_all';

/** Backend API repository port matching docs/architecture/api-contract.md. */
export type OfficeRepository = Readonly<{
  resetConfig: () => void;
  eventsUrl: () => Promise<string>;
  getSnapshot: () => Promise<OfficeSnapshot>;
  createAgent: (input: CreateAgentInput) => Promise<Agent>;
  updateAgent: (agentId: string, input: UpdateAgentInput) => Promise<Agent>;
  deleteAgent: (agentId: string) => Promise<void>;
  getAgentAvatar: (agentId: string) => Promise<Blob>;
  setAgentAvatar: (agentId: string, image: Blob) => Promise<Agent>;
  clearAgentAvatar: (agentId: string) => Promise<Agent>;
  getFileAccess: () => Promise<FileAccessArea[]>;
  getIntegrations: () => Promise<IntegrationReport | null>;
  checkIntegrations: () => Promise<IntegrationReport>;
  getVoice: () => Promise<VoiceStatus>;
  /** Starts downloading speech recognition; what already arrived is continued. */
  installVoice: () => Promise<VoiceStatus>;
  cancelVoiceInstall: () => Promise<VoiceStatus>;
  /** The words spoken in a WAV recording. */
  transcribe: (wav: Blob, signal?: AbortSignal) => Promise<string>;
  /** Keeps a file that has no path of its own (a pasted picture) and answers where it is. */
  saveAttachment: (file: Blob, name: string) => Promise<string>;
  updateSettings: (input: UpdateSettingsInput) => Promise<OfficeSettings>;
  createTask: (input: CreateTaskInput) => Promise<Task>;
  archiveTask: (taskId: string, archived: boolean) => Promise<unknown>;
  instructTask: (taskId: string, prompt: string) => Promise<unknown>;
  stopTask: (taskId: string) => Promise<Task>;
  taskChanges: (taskId: string, command?: ChangeAction) => Promise<ChangeSummary[]>;
  retryTask: (taskId: string) => Promise<Task>;
  resumeTask: (taskId: string) => Promise<Task>;
  getTaskLogs: (taskId: string, limit?: number) => Promise<ExecutionLog[]>;
  getAgentLogs: (agentId: string, limit?: number) => Promise<ExecutionLog[]>;
  decideApproval: (
    approvalId: string,
    decision: ApprovalDecision,
    delegations?: readonly DelegationPlanItem[],
  ) => Promise<ApprovalRequest>;
  listTemplates: () => Promise<PromptTemplate[]>;
  saveTemplate: (input: TemplateInput, id?: string) => Promise<PromptTemplate>;
  deleteTemplate: (id: string) => Promise<void>;
  createSchedule: (input: CreateScheduleInput | CreateReservationInput) => Promise<TaskSchedule>;
  updateSchedule: (scheduleId: string, input: UpdateScheduleInput) => Promise<TaskSchedule>;
  deleteSchedule: (scheduleId: string) => Promise<void>;
  runSchedule: (scheduleId: string) => Promise<Task>;
  createProject: (input: CreateProjectInput) => Promise<Project>;
  updateProject: (projectId: string, input: UpdateProjectInput) => Promise<Project>;
  deleteProject: (projectId: string) => Promise<void>;
  listProjectWorktrees: (projectId: string) => Promise<ProjectWorktree[]>;
  /** `force` deletes even with uncommitted changes or unmerged commits (the person was told). */
  deleteProjectWorktree: (projectId: string, target: string, force?: boolean) => Promise<void>;
  openProjectWorktree: (projectId: string, target: string, app: OpenWorktreeApp) => Promise<void>;
  createProjectWorktreePr: (
    projectId: string,
    input: CreateWorktreePrInput,
  ) => Promise<WorktreePrResult>;
  /** Deletes merged worktrees untouched for at least `olderThanDays` days that still match their merged commit. */
  cleanupStaleMergedWorktrees: (
    projectId: string,
    olderThanDays?: number,
  ) => Promise<WorktreeBulkCleanupResult>;
  runDemo: (kind?: DemoKind) => Promise<{ ok: true; startedTaskIds: string[] }>;
}>;

/** Live reactive office state store port. */
export type OfficeStore = Readonly<{
  getState: () => import('../office/office-state.ts').OfficeState;
  subscribe: (listener: () => void) => () => void;
  start: () => void;
  stop: () => void;
  refresh: () => Promise<void>;
  loadTaskLogs: (taskId: string) => Promise<void>;
  loadAgentLogs: (agentId: string) => Promise<void>;
}>;

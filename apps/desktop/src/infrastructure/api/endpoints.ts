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
import type { DemoKind } from '../../domain/ports/office-repository.ts';
import type { BinaryRequestFn, RequestFn } from './transport.ts';

export type { DemoKind };

const id = encodeURIComponent;

/** One method per route in docs/architecture/api-contract.md. */
export const createEndpoints = (request: RequestFn, requestBinary: BinaryRequestFn) => {
  const getLogs = async (scope: 'tasks' | 'agents', ownerId: string, limit: number) =>
    (
      await request<{ logs: ExecutionLog[] }>(
        'GET',
        `/api/${scope}/${id(ownerId)}/logs?limit=${limit}`,
      )
    ).logs;
  const voice = async (method: 'GET' | 'POST' | 'DELETE') =>
    (await request<{ voice: VoiceStatus }>(method, '/api/voice')).voice;

  return {
    getSnapshot: () => request<OfficeSnapshot>('GET', '/api/snapshot'),
    createAgent: async (input: CreateAgentInput) =>
      (await request<{ agent: Agent }>('POST', '/api/agents', input)).agent,
    updateAgent: async (agentId: string, input: UpdateAgentInput) =>
      (await request<{ agent: Agent }>('PATCH', `/api/agents/${id(agentId)}`, input)).agent,
    deleteAgent: async (agentId: string) => {
      await request<{ ok: true }>('DELETE', `/api/agents/${id(agentId)}`);
    },
    getAgentAvatar: async (agentId: string) =>
      (await requestBinary('GET', `/api/agents/${id(agentId)}/avatar`)).blob(),
    setAgentAvatar: async (agentId: string, image: Blob) =>
      (
        (await (
          await requestBinary('POST', `/api/agents/${id(agentId)}/avatar`, image)
        ).json()) as {
          agent: Agent;
        }
      ).agent,
    clearAgentAvatar: async (agentId: string) =>
      (await request<{ agent: Agent }>('DELETE', `/api/agents/${id(agentId)}/avatar`)).agent,
    getFileAccess: async () =>
      (await request<{ areas: FileAccessArea[] }>('GET', '/api/system/file-access')).areas,
    getIntegrations: async () =>
      (await request<{ report: IntegrationReport | null }>('GET', '/api/integrations')).report,
    checkIntegrations: async () =>
      (await request<{ report: IntegrationReport }>('POST', '/api/integrations/check')).report,
    getVoice: () => voice('GET'),
    installVoice: () => voice('POST'),
    cancelVoiceInstall: () => voice('DELETE'),
    transcribe: async (wav: Blob, signal?: AbortSignal) =>
      (
        (await (await requestBinary('POST', '/api/voice/transcribe', wav, signal)).json()) as {
          text: string;
        }
      ).text,
    saveAttachment: async (file: Blob, name: string) =>
      (
        (await (
          await requestBinary('POST', `/api/attachments?name=${encodeURIComponent(name)}`, file)
        ).json()) as { path: string }
      ).path,
    updateSettings: async (input: UpdateSettingsInput) =>
      (await request<{ settings: OfficeSettings }>('PATCH', '/api/settings', input)).settings,
    createTask: async (input: CreateTaskInput) =>
      (await request<{ task: Task }>('POST', '/api/tasks', input)).task,
    archiveTask: (taskId: string, archived: boolean) =>
      request('POST', `/api/tasks/${id(taskId)}/${archived ? 'archive' : 'restore'}`),
    instructTask: (taskId: string, prompt: string) =>
      request('POST', `/api/tasks/${id(taskId)}/instruct`, { prompt }),
    stopTask: async (taskId: string) =>
      (await request<{ task: Task }>('POST', `/api/tasks/${id(taskId)}/stop`)).task,
    taskChanges: (taskId: string, command?: ChangeAction) =>
      request<ChangeSummary[]>(
        command ? 'POST' : 'GET',
        '/api/tasks/' + id(taskId) + '/changes',
        command,
      ),
    retryTask: async (taskId: string) =>
      (await request<{ task: Task }>('POST', `/api/tasks/${id(taskId)}/retry`)).task,
    resumeTask: async (taskId: string) =>
      (await request<{ task: Task }>('POST', `/api/tasks/${id(taskId)}/resume`)).task,
    getTaskLogs: (taskId: string, limit = 200) => getLogs('tasks', taskId, limit),
    getAgentLogs: (agentId: string, limit = 200) => getLogs('agents', agentId, limit),
    decideApproval: async (
      approvalId: string,
      decision: ApprovalDecision,
      delegations?: readonly DelegationPlanItem[],
    ) =>
      (
        await request<{ approval: ApprovalRequest }>(
          'POST',
          `/api/approvals/${id(approvalId)}/decide`,
          delegations ? { decision, delegations } : { decision },
        )
      ).approval,
    listTemplates: async () =>
      (await request<{ templates: PromptTemplate[] }>('GET', '/api/templates')).templates,
    saveTemplate: async (input: TemplateInput, key?: string) =>
      (
        await request<{ template: PromptTemplate }>(
          key ? 'PATCH' : 'POST',
          key ? '/api/templates/' + id(key) : '/api/templates',
          input,
        )
      ).template,
    deleteTemplate: async (key: string) => {
      await request('DELETE', '/api/templates/' + id(key));
    },
    createSchedule: async (input: CreateScheduleInput | CreateReservationInput) =>
      (await request<{ schedule: TaskSchedule }>('POST', '/api/schedules', input)).schedule,
    updateSchedule: async (scheduleId: string, input: UpdateScheduleInput) =>
      (
        await request<{ schedule: TaskSchedule }>(
          'PATCH',
          `/api/schedules/${id(scheduleId)}`,
          input,
        )
      ).schedule,
    deleteSchedule: async (scheduleId: string) => {
      await request<{ ok: true }>('DELETE', `/api/schedules/${id(scheduleId)}`);
    },
    runSchedule: async (scheduleId: string) =>
      (await request<{ task: Task }>('POST', `/api/schedules/${id(scheduleId)}/run`)).task,
    createProject: async (input: CreateProjectInput) =>
      (await request<{ project: Project }>('POST', '/api/projects', input)).project,
    updateProject: async (projectId: string, input: UpdateProjectInput) =>
      (await request<{ project: Project }>('PATCH', `/api/projects/${id(projectId)}`, input))
        .project,
    deleteProject: async (projectId: string) => {
      await request<{ ok: true }>('DELETE', `/api/projects/${id(projectId)}`);
    },
    listProjectWorktrees: async (projectId: string) =>
      (
        await request<{ worktrees: ProjectWorktree[] }>(
          'GET',
          `/api/projects/${id(projectId)}/worktrees`,
        )
      ).worktrees,
    deleteProjectWorktree: async (projectId: string, target: string, force = false) => {
      await request<{ ok: true }>(
        'DELETE',
        `/api/projects/${id(projectId)}/worktrees?target=${id(target)}${force ? '&force=1' : ''}`,
      );
    },
    openProjectWorktree: async (projectId: string, target: string, app: OpenWorktreeApp) => {
      await request<{ ok: true }>('POST', `/api/projects/${id(projectId)}/worktrees`, {
        action: 'open',
        target,
        app,
      });
    },
    createProjectWorktreePr: (projectId: string, input: CreateWorktreePrInput) =>
      request<WorktreePrResult>('POST', `/api/projects/${id(projectId)}/worktrees`, {
        action: 'pr',
        ...input,
      }),
    cleanupStaleMergedWorktrees: async (projectId: string, olderThanDays = 7) =>
      request<WorktreeBulkCleanupResult>('POST', `/api/projects/${id(projectId)}/worktrees`, {
        action: 'cleanup',
        olderThanDays,
      }),
    runDemo: (kind: DemoKind = 'kickoff') =>
      request<{ ok: true; startedTaskIds: string[] }>('POST', '/api/demo/scenario', { kind }),
  };
};

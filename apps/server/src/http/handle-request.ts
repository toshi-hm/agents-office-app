import { INSTRUCTION_PROMPT_LIMIT } from '@agents-office-app/domain';
import { OfficeError } from '../db/error.ts';
import { checkFileAccess } from '../system/file-access.ts';
import { attachmentsInWorktrees } from '../projects/attachments.ts';
import { readJsonBody } from './parse-body.ts';
import { isAuthorized } from './auth.ts';
import { clearAgentAvatar, getAgentAvatar, setAgentAvatar } from './routes/agent-avatar.ts';
import { createAgent } from './routes/create-agent.ts';
import { createTask } from './routes/create-task.ts';
import { createProject, deleteProject, updateProject } from './routes/projects.ts';
import { projectWorktrees } from './routes/worktrees.ts';
import { decideApproval } from './routes/decide-approval.ts';
import { deleteAgent } from './routes/delete-agent.ts';
import { getSnapshot } from './routes/get-snapshot.ts';
import { health } from './routes/health.ts';
import { launchDemoScenario } from './routes/launch-demo-scenario.ts';
import { listLogs } from './routes/list-logs.ts';
import { checkReviewIdle, taskChanges } from './routes/changes.ts';
import { saveAttachment } from './routes/save-attachment.ts';
import { retryTask } from './routes/retry-task.ts';
import { createSchedule, deleteSchedule, runSchedule, updateSchedule } from './routes/schedules.ts';
import { saveTemplate } from './routes/templates.ts';
import { stopTask } from './routes/stop-task.ts';
import { streamEvents } from './routes/stream-events.ts';
import type { RouteServices } from './routes/types.ts';
import { updateAgent } from './routes/update-agent.ts';
import { updateSettings } from './routes/update-settings.ts';

export const handleRequest = async (
  request: Request,
  headers: Headers,
  disableIdleTimeout: () => void,
  token: string,
  services: RouteServices,
) => {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (method === 'GET' && path === '/api/health') return health(json);

  if (!isAuthorized(request, url, token)) {
    headers.set('WWW-Authenticate', 'Bearer');
    return json({ error: 'Unauthorized' }, 401);
  }
  services.requireOpen();

  if (method === 'GET' && path === '/api/snapshot') return getSnapshot(json, services);
  if (method === 'GET' && path === '/api/events')
    return streamEvents(headers, disableIdleTimeout, services);
  if (method === 'POST' && path === '/api/agents') return createAgent(request, json, services);
  if (method === 'POST' && path === '/api/tasks')
    return createTask(request, json, services, disableIdleTimeout);
  if (path === '/api/templates') {
    if (method === 'GET') return json({ templates: services.db.listTemplates() });
    if (method === 'POST') return saveTemplate(request, json, services);
  }
  if (method === 'POST' && path === '/api/projects') return createProject(request, json, services);
  if (method === 'POST' && path === '/api/schedules')
    return createSchedule(request, json, services);
  if (method === 'GET' && path === '/api/system/file-access') {
    // macOS may wait for the user to answer its permission dialog.
    disableIdleTimeout();
    return json({ areas: await checkFileAccess() });
  }
  if (method === 'GET' && path === '/api/integrations') {
    return json({ report: services.integrations.current() });
  }
  if (method === 'POST' && path === '/api/integrations/check') {
    // Each CLI contacts its servers, which can take most of a minute.
    disableIdleTimeout();
    return json({ report: await services.integrations.check() });
  }
  if (path === '/api/voice') {
    const installer = services.voiceInstaller;
    if (method === 'POST') installer.start();
    if (method === 'DELETE') await installer.cancel();
    if (method === 'GET' || method === 'POST' || method === 'DELETE') {
      return json({ voice: installer.status() });
    }
  }
  if (method === 'POST' && path === '/api/voice/transcribe') {
    disableIdleTimeout();
    return json({ text: await services.voice.transcribe(await request.blob(), request.signal) });
  }
  if (method === 'POST' && path === '/api/attachments')
    return saveAttachment(request, url, json, services.attachmentsDir);
  if (method === 'PATCH' && path === '/api/settings')
    return updateSettings(request, json, services);
  if (method === 'POST' && path === '/api/demo/scenario')
    return launchDemoScenario(request, json, services);

  const route =
    /^\/api\/(agents|tasks|approvals|schedules|projects|templates)\/([^/]+)(?:\/([^/]+))?$/.exec(
      path,
    );
  if (!route) throw new OfficeError(404, 'Endpoint not found');
  const [, collection, encodedId, action] = route;
  let id: string;
  try {
    id = decodeURIComponent(encodedId!);
  } catch {
    throw new OfficeError(400, 'Invalid resource ID');
  }
  if (collection === 'agents' && !action && method === 'PATCH')
    return updateAgent(id, request, json, services);
  if (collection === 'agents' && !action && method === 'DELETE')
    return deleteAgent(id, json, services);
  if (collection === 'agents' && action === 'avatar') {
    if (method === 'GET') return getAgentAvatar(id, headers, services);
    if (method === 'POST') return setAgentAvatar(id, request, json, services);
    if (method === 'DELETE') return clearAgentAvatar(id, json, services);
  }
  if (
    action === 'logs' &&
    method === 'GET' &&
    (collection === 'tasks' || collection === 'agents')
  ) {
    return listLogs(collection === 'tasks' ? 'task' : 'agent', id, url, json, services);
  }
  if (collection === 'tasks' && action === 'changes' && (method === 'GET' || method === 'POST')) {
    disableIdleTimeout();
    return json(await taskChanges(id, request, services));
  }
  if (collection === 'tasks' && method === 'POST') {
    if (action === 'retry') {
      checkReviewIdle(id, services.db);
      return retryTask(id, json, services);
    }
    if (action === 'archive' || action === 'restore') {
      const task = services.db.setTaskArchived(id, action === 'archive');
      services.changed();
      return json({ task });
    }
    if (action === 'instruct') {
      const { prompt } = await readJsonBody<{ prompt: string }>(
        request,
        {
          prompt: (value) => {
            if (typeof value !== 'string' || value.includes('\0') || value.trim().length === 0) {
              return false;
            }
            if (value.length > INSTRUCTION_PROMPT_LIMIT) {
              return `追加指示は${INSTRUCTION_PROMPT_LIMIT}文字までです（添付ファイルのパスを含みます）`;
            }
            return true;
          },
        },
        ['prompt'],
      );
      services.requireOpen();
      checkReviewIdle(id, services.db);
      const worktrees = services.db.getWorktrees(id);
      if (worktrees.length > 0) disableIdleTimeout();
      // Only unchanged attachments present in the worktree are redirected there (#101, #142).
      const text = await attachmentsInWorktrees(prompt.trim(), worktrees);
      services.requireOpen();
      checkReviewIdle(id, services.db);
      return json({ task: services.runner.instruct(id, text) });
    }
  }
  if (collection === 'tasks' && action === 'stop' && method === 'POST')
    return stopTask(id, json, services);
  if (collection === 'templates' && !action) {
    if (method === 'PATCH') return saveTemplate(request, json, services, id);
    if (method === 'DELETE') {
      services.db.deleteTemplate(id);
      return json({ ok: true });
    }
  }
  if (collection === 'schedules') {
    if (!action && method === 'PATCH') return updateSchedule(id, request, json, services);
    if (!action && method === 'DELETE') return deleteSchedule(id, json, services);
    if (action === 'run' && method === 'POST') return runSchedule(id, json, services);
  }
  if (collection === 'projects' && !action) {
    if (method === 'PATCH') return updateProject(id, request, json, services);
    if (method === 'DELETE') return deleteProject(id, json, services);
  }
  if (
    collection === 'projects' &&
    action === 'worktrees' &&
    (method === 'GET' || method === 'POST' || method === 'DELETE')
  ) {
    disableIdleTimeout();
    return projectWorktrees(id, request, url, json, services);
  }
  if (collection === 'approvals' && action === 'decide' && method === 'POST') {
    return decideApproval(id, request, json, services);
  }
  throw new OfficeError(404, 'Endpoint not found');
};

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
import type { JsonResponse, RouteServices } from './routes/types.ts';
import { updateAgent } from './routes/update-agent.ts';
import { updateSettings } from './routes/update-settings.ts';

type RouteContext = {
  request: Request;
  headers: Headers;
  disableIdleTimeout: () => void;
  services: RouteServices;
  url: URL;
  json: JsonResponse;
  id: string;
};

type RouteHandler = (context: RouteContext) => Response | Promise<Response>;

const handleTaskChanges: RouteHandler = async ({
  id,
  request,
  services,
  disableIdleTimeout,
  json,
}) => {
  disableIdleTimeout();
  return json(await taskChanges(id, request, services));
};

const handleProjectWorktrees: RouteHandler = ({
  id,
  request,
  url,
  json,
  services,
  disableIdleTimeout,
}) => {
  disableIdleTimeout();
  return projectWorktrees(id, request, url, json, services);
};

/** The dispatch table is also checked against the documented endpoints. */
export const HTTP_ROUTES = {
  'GET /api/health': ({ json }) => health(json),
  'GET /api/snapshot': ({ json, services }) => getSnapshot(json, services),
  'GET /api/events': ({ headers, disableIdleTimeout, services }) =>
    streamEvents(headers, disableIdleTimeout, services),
  'POST /api/agents': ({ request, json, services }) => createAgent(request, json, services),
  'POST /api/tasks': ({ request, json, services, disableIdleTimeout }) =>
    createTask(request, json, services, disableIdleTimeout),
  'GET /api/templates': ({ json, services }) => json({ templates: services.db.listTemplates() }),
  'POST /api/templates': ({ request, json, services }) => saveTemplate(request, json, services),
  'POST /api/projects': ({ request, json, services }) => createProject(request, json, services),
  'POST /api/schedules': ({ request, json, services }) => createSchedule(request, json, services),
  'GET /api/system/file-access': async ({ disableIdleTimeout, json }) => {
    // macOS may wait for the user to answer its permission dialog.
    disableIdleTimeout();
    return json({ areas: await checkFileAccess() });
  },
  'GET /api/integrations': ({ json, services }) =>
    json({ report: services.integrations.current() }),
  'POST /api/integrations/check': async ({ disableIdleTimeout, json, services }) => {
    // Each CLI contacts its servers, which can take most of a minute.
    disableIdleTimeout();
    return json({ report: await services.integrations.check() });
  },
  'GET /api/voice': ({ json, services }) => json({ voice: services.voiceInstaller.status() }),
  'POST /api/voice': ({ json, services }) => {
    services.voiceInstaller.start();
    return json({ voice: services.voiceInstaller.status() });
  },
  'DELETE /api/voice': async ({ json, services }) => {
    await services.voiceInstaller.cancel();
    return json({ voice: services.voiceInstaller.status() });
  },
  'POST /api/voice/transcribe': async ({ disableIdleTimeout, json, services, request }) => {
    disableIdleTimeout();
    return json({ text: await services.voice.transcribe(await request.blob(), request.signal) });
  },
  'POST /api/attachments': ({ request, url, json, services }) =>
    saveAttachment(request, url, json, services.attachmentsDir),
  'PATCH /api/settings': ({ request, json, services }) => updateSettings(request, json, services),
  'POST /api/demo/scenario': ({ request, json, services }) =>
    launchDemoScenario(request, json, services),
  'PATCH /api/agents/:id': ({ id, request, json, services }) =>
    updateAgent(id, request, json, services),
  'DELETE /api/agents/:id': ({ id, json, services }) => deleteAgent(id, json, services),
  'GET /api/agents/:id/avatar': ({ id, headers, services }) =>
    getAgentAvatar(id, headers, services),
  'POST /api/agents/:id/avatar': ({ id, request, json, services }) =>
    setAgentAvatar(id, request, json, services),
  'DELETE /api/agents/:id/avatar': ({ id, json, services }) => clearAgentAvatar(id, json, services),
  'GET /api/tasks/:id/logs': ({ id, url, json, services }) =>
    listLogs('task', id, url, json, services),
  'GET /api/agents/:id/logs': ({ id, url, json, services }) =>
    listLogs('agent', id, url, json, services),
  'GET /api/tasks/:id/changes': handleTaskChanges,
  'POST /api/tasks/:id/changes': handleTaskChanges,
  'POST /api/tasks/:id/retry': ({ id, json, services }) => {
    checkReviewIdle(id, services.db);
    return retryTask(id, json, services);
  },
  'POST /api/tasks/:id/resume': ({ id, json, services }) => {
    checkReviewIdle(id, services.db);
    return json({ task: services.runner.resume(id) });
  },
  'POST /api/tasks/:id/archive': ({ id, json, services }) => {
    const task = services.db.setTaskArchived(id, true);
    services.changed();
    return json({ task });
  },
  'POST /api/tasks/:id/restore': ({ id, json, services }) => {
    const task = services.db.setTaskArchived(id, false);
    services.changed();
    return json({ task });
  },
  'POST /api/tasks/:id/instruct': async ({ id, request, json, services, disableIdleTimeout }) => {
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
  },
  'POST /api/tasks/:id/stop': ({ id, json, services }) => stopTask(id, json, services),
  'PATCH /api/templates/:id': ({ id, request, json, services }) =>
    saveTemplate(request, json, services, id),
  'DELETE /api/templates/:id': ({ id, json, services }) => {
    services.db.deleteTemplate(id);
    return json({ ok: true });
  },
  'PATCH /api/schedules/:id': ({ id, request, json, services }) =>
    updateSchedule(id, request, json, services),
  'DELETE /api/schedules/:id': ({ id, json, services }) => deleteSchedule(id, json, services),
  'POST /api/schedules/:id/run': ({ id, json, services, disableIdleTimeout }) => {
    // Its project's worktrees are made first, which can take minutes, as for `POST /api/tasks`.
    disableIdleTimeout();
    return runSchedule(id, json, services);
  },
  'PATCH /api/projects/:id': ({ id, request, json, services }) =>
    updateProject(id, request, json, services),
  'DELETE /api/projects/:id': ({ id, json, services }) => deleteProject(id, json, services),
  'GET /api/projects/:id/worktrees': handleProjectWorktrees,
  'POST /api/projects/:id/worktrees': handleProjectWorktrees,
  'DELETE /api/projects/:id/worktrees': handleProjectWorktrees,
  'POST /api/approvals/:id/decide': ({ id, request, json, services }) =>
    decideApproval(id, request, json, services),
} satisfies Record<string, RouteHandler>;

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
  const json: JsonResponse = (value, status = 200) => Response.json(value, { status, headers });
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers });
  const context: RouteContext = {
    request,
    headers,
    disableIdleTimeout,
    services,
    url,
    json,
    id: '',
  };
  if (method === 'GET' && path === '/api/health') return HTTP_ROUTES['GET /api/health'](context);

  if (!isAuthorized(request, url, token)) {
    headers.set('WWW-Authenticate', 'Bearer');
    return json({ error: '認証に失敗しました' }, 401);
  }
  services.requireOpen();

  let routePath = path;
  const route =
    /^\/api\/(agents|tasks|approvals|schedules|projects|templates)\/([^/]+)(?:\/([^/]+))?$/.exec(
      path,
    );
  if (route) {
    const [, collection, encodedId, action] = route;
    try {
      context.id = decodeURIComponent(encodedId!);
    } catch {
      throw new OfficeError(400, '対象の ID が正しくありません');
    }
    routePath = `/api/${collection}/:id${action ? `/${action}` : ''}`;
  }
  const key = `${method} ${routePath}`;
  if (!Object.hasOwn(HTTP_ROUTES, key)) throw new OfficeError(404, '接続先が見つかりません');
  return HTTP_ROUTES[key as keyof typeof HTTP_ROUTES](context);
};

import {
  MAX_DELEGATIONS,
  PLAN_APPROVAL_TOOL,
  acquireSlot,
  createSlotLedger,
  getDelegates,
  parseDelegationPlan,
  releaseSlot,
} from '@agents-office-app/domain';
import type {
  ApprovalDecision,
  CreateTaskInput,
  DelegationPlanItem,
  Execution,
  OfficeSseEvent,
  Task,
} from '@agents-office-app/domain';
import { OfficeError, type OfficeDb } from '../db.ts';
import type { IntegrationChecker } from '../integrations/create-integration-checker.ts';
import { localDayKey } from '../local-day.ts';
import { refreshCodexServers } from '../integrations/refresh-codex-servers.ts';
import type { ProfileStore } from '../profiles/profile-store.ts';
import { buildResumePrompt, buildTaskPrompt } from './orchestration/prompt.ts';
import {
  getOfficeApproval,
  getPlanApproval,
  settleRun,
  type SettleDecisions,
} from './orchestration/settle.ts';
import { runCliExecution } from './run-cli.ts';
import { runDemoExecution } from './run-demo.ts';
import { stopTask } from './stop-task.ts';
import type { ApprovalResolution, ExecutionResult, Run, RunContext } from './types.ts';

/** The value of `work`, or a rejection as soon as `signal` aborts; `work` itself goes on. */
const untilAborted = async <T>(work: Promise<T>, signal: AbortSignal): Promise<T> => {
  const aborted = Promise.withResolvers<never>();
  const stop = () => aborted.reject(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    return await Promise.race([work, aborted.promise]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
};

export const createRunner = (
  db: OfficeDb,
  publish: (event: OfficeSseEvent) => void,
  changed: () => void,
  demoStepMs = 450,
  profiles?: ProfileStore,
  integrations?: Pick<IntegrationChecker, 'ready'>,
) => {
  let ledger = createSlotLedger();
  const running = new Map<string, Run>();
  let stopAllCalls = 0;
  let closing = false;

  const context: RunContext = {
    db,
    publish,
    changed,
    log(execution, stream, text) {
      if (text) publish({ type: 'log', log: db.appendLog(execution, stream, text) });
    },
  };

  /** Holds the run until the user decides. Stopping the task answers with no decision. */
  const askUser = (run: Run, request: Parameters<OfficeDb['requestApproval']>[1]) => {
    return new Promise<ApprovalResolution | undefined>((resolve) => {
      run.abort.signal.addEventListener(
        'abort',
        () => {
          run.resolveApproval = undefined;
          resolve(undefined);
        },
        { once: true },
      );
      const approval = db.requestApproval(run.execution, request);
      run.resolveApproval = resolve;
      publish({ type: 'approval_requested', approval });
      changed();
    });
  };

  const apply = (
    execution: Execution,
    task: Task,
    result: ExecutionResult,
    decisions?: SettleDecisions,
  ) => {
    const settled = settleRun(context, profiles, execution, task, result, decisions);
    if (settled.done) {
      if (settled.status === 'succeeded') {
        db.setRelayRejected(task.id, settled.relayRejected ?? false);
      }
      const finished = db.finishExecution(
        execution,
        settled.status,
        settled.summary,
        result.exitCode,
      );
      for (const approval of finished.approvals) publish({ type: 'approval_decided', approval });
      return finished.task;
    }
    const { approvals } = db.continueTask(
      execution,
      settled.status,
      settled.taskStatus,
      settled.summary,
      result.exitCode,
    );
    for (const approval of approvals) publish({ type: 'approval_decided', approval });
  };

  /** A request that succeeded hands its result on to the next one the user lined up. */
  const startRelay = (execution: Execution, task: Task) => {
    try {
      const next = db.startRelay(task);
      if (next) {
        const name = db.requireAgent(next.agentId).displayName;
        context.log(execution, 'system', `◆ 結果を付けて ${name} に次の仕事を依頼しました\n`);
      }
    } catch (error) {
      // The next agent may have left; the finished request stays a success all the same.
      const reason = error instanceof Error ? error.message : String(error);
      context.log(execution, 'system', `◆ 次の仕事を依頼できませんでした: ${reason}\n`);
    }
  };

  const finish = (
    execution: Execution,
    task: Task,
    result: ExecutionResult,
    decisions: SettleDecisions | undefined,
    revision: number,
  ) => {
    db.sql.transaction(() => {
      const current = apply(execution, task, result, decisions);
      if (!current) return;
      if (current.status !== 'cancelled' && db.getInstructionRevision(task.id) !== revision) {
        db.addTaskReply(current);
        db.retractCompletion(task.id);
        db.reopenTask(task.id);
      } else {
        publish({ type: 'task_finished', task: current });
        startRelay(execution, current);
      }
    })();
  };

  const execute = async (run: Run, task: Task) => {
    const { execution, abort } = run;
    let revision = db.getInstructionRevision(task.id);
    let result: ExecutionResult;
    try {
      abort.signal.throwIfAborted();
      result =
        execution.provider === 'demo'
          ? await runDemoExecution(run, task, context, demoStepMs)
          : await (async () => {
              // A check started at launch is waited for, so a service the user switched off stays off.
              // Stopping must not wait for that check, which can take a minute (#187).
              const checked = integrations
                ? await untilAborted(integrations.ready(), abort.signal)
                : null;
              // codex will not start when a server it no longer has is switched off by name, and a
              // server added since the check must be both offered and switched off correctly.
              const report =
                execution.provider === 'codex'
                  ? await refreshCodexServers(execution.workspacePath, checked, abort.signal)
                  : checked;
              abort.signal.throwIfAborted();
              // The prompt has the instructions sent while waiting, so they must not run again (#194).
              revision = db.markInstructionsGiven(execution);
              const fullPrompt = buildTaskPrompt(db, profiles, task, report);
              const resumable = db.findResumableSession(execution);
              if (resumable) {
                return runCliExecution(
                  run,
                  buildResumePrompt(db, task, resumable),
                  context,
                  report,
                  { sessionId: resumable.sessionId, fallbackPrompt: fullPrompt },
                );
              }
              return runCliExecution(run, fullPrompt, context, report);
            })();
    } catch (error) {
      const summary = error instanceof Error ? error.message : String(error);
      if (!abort.signal.aborted) context.log(execution, 'system', summary + '\n');
      result = { status: 'failed', summary, exitCode: null };
    }
    try {
      const officeRequest = abort.signal.aborted
        ? null
        : getOfficeApproval(context, execution, task, result);
      const officeResolution = officeRequest ? await askUser(run, officeRequest) : undefined;
      const planRequest =
        abort.signal.aborted || (officeRequest && officeResolution?.decision !== 'allow')
          ? null
          : getPlanApproval(context, execution, task, result);
      const planResolution = planRequest ? await askUser(run, planRequest) : undefined;
      if (abort.signal.aborted) result = { ...result, status: 'cancelled', summary: null };
      // Approving without edits must use the plan shown in the approval card, not the raw
      // report: `getPlanApproval` already dropped unassignable and over-limit rows, and
      // delegating those again would error, re-run the parent, and re-ask for approval.
      const shownPlan =
        planResolution?.decision === 'allow' && !planResolution.delegations && planRequest
          ? (parseDelegationPlan(planRequest.detail) ?? undefined)
          : undefined;
      const decisions: SettleDecisions = {
        ...(officeResolution ? { officeDecision: officeResolution.decision } : {}),
        ...(planResolution ? { planDecision: planResolution.decision } : {}),
        ...(planResolution?.delegations
          ? { planDelegations: planResolution.delegations }
          : shownPlan
            ? { planDelegations: shownPlan }
            : {}),
      };
      finish(execution, task, result, decisions, revision);
    } catch (error) {
      // A failure while applying the result must not leave the task and its slot occupied.
      const summary = error instanceof Error ? error.message : String(error);
      context.log(execution, 'system', summary + '\n');
      publish({
        type: 'task_finished',
        task: db.finishExecution(execution, 'failed', summary, null).task,
      });
    }
    running.delete(task.id);
    ledger = releaseSlot(ledger, execution.id);
    changed();
    dispatch();
  };

  const dispatch = () => {
    if (closing || stopAllCalls > 0) return;
    // Parents whose subtasks have all ended run again to review and report.
    for (const parent of db.listReadyToResume()) db.setTaskStatus(parent.id, 'queued');
    for (const task of db.listQueued()) {
      // Check at dispatch too: usage can arrive while this request waits for a slot.
      if (db.getBudgetBlockReason(task.agentId)) continue;
      const executionId = crypto.randomUUID();
      const claimed = acquireSlot(ledger, { executionId, agentId: task.agentId, taskId: task.id });
      if (!claimed.ok) {
        if (claimed.code === 'no_free_slot') break;
        continue;
      }
      const execution = db.beginExecution(executionId, task, claimed.slotNo);
      ledger = claimed.ledger;
      const run: Run = {
        execution,
        abort: new AbortController(),
        done: Promise.resolve().then(() => execute(run, task)),
      };
      running.set(task.id, run);
      changed();
    }
  };

  /** `record` runs in the same transaction, so a crash never keeps the tasks without it. */
  const enqueue = (
    inputs: readonly CreateTaskInput[],
    record?: (tasks: readonly Task[]) => void,
  ) => {
    if (closing) throw new OfficeError(409, 'バックエンドを終了しています');
    const tasks = db.sql.transaction(() => {
      const created = inputs.map((input) => db.createTask(input));
      record?.(created);
      return created;
    })();
    if (tasks.length) changed();
    dispatch();
    return tasks;
  };

  const instruct = (id: string, text: string) => {
    if (closing) throw new OfficeError(409, 'バックエンドを終了しています');
    const task = db.addTaskInstruction(id, text);
    changed();
    dispatch();
    return task;
  };

  const resume = (id: string) => {
    if (closing) throw new OfficeError(409, 'Server is shutting down');
    const task = db.resumeTask(id);
    changed();
    dispatch();
    return task;
  };

  const stop = (id: string) => stopTask(id, running, context, dispatch);

  const stopAll = async () => {
    stopAllCalls++;
    try {
      const waiting = [...db.listDelegated(), ...db.listQueued()].map((task) => task.id);
      const ids = [...new Set([...waiting, ...running.keys()])];
      await Promise.all(ids.map(stop));
    } finally {
      stopAllCalls--;
      dispatch();
    }
  };

  const decide = (
    id: string,
    decision: ApprovalDecision,
    delegations?: readonly DelegationPlanItem[],
  ) => {
    if (delegations !== undefined) {
      const current = db.getApproval(id);
      if (!current) throw new OfficeError(404, 'Approval not found');
      if (current.toolName !== PLAN_APPROVAL_TOOL) {
        throw new OfficeError(400, 'delegations are only allowed for delegation plan approvals');
      }
      if (decision !== 'allow') {
        throw new OfficeError(400, 'delegations cannot be sent when denying');
      }
      if (delegations.length === 0) {
        throw new OfficeError(400, '割り当てを1件以上指定してください');
      }
      if (delegations.length > MAX_DELEGATIONS) {
        throw new OfficeError(400, `一度に依頼できるのは${MAX_DELEGATIONS}件までです`);
      }
      const allowed = new Set(
        getDelegates(db.requireAgent(current.agentId), db.snapshot().agents).map((a) => a.id),
      );
      for (const item of delegations) {
        if (!allowed.has(item.to)) {
          throw new OfficeError(400, `${item.to} には依頼できません`);
        }
      }
    }
    const approval = db.decideApproval(id, decision);
    const activeRun = running.get(approval.taskId);
    const resolve = activeRun?.resolveApproval;
    if (activeRun && resolve) {
      activeRun.resolveApproval = undefined;
      resolve(delegations ? { decision, delegations } : { decision });
    }
    publish({ type: 'approval_decided', approval });
    changed();
    return approval;
  };

  db.recover();
  let lastDayKey = localDayKey(new Date());
  // A new local day/month or a raised limit releases waiting work without another request.
  const budgetTimer = setInterval(() => {
    dispatch();
    const currentDayKey = localDayKey(new Date());
    if (currentDayKey !== lastDayKey) {
      lastDayKey = currentDayKey;
      changed();
    }
  }, 20_000);
  return {
    dispatch,
    enqueue,
    instruct,
    resume,
    stop,
    stopAll,
    decide,
    managedPids: () =>
      new Set(Array.from(running.values()).flatMap(({ child }) => (child ? [child.pid] : []))),
    async close() {
      closing = true;
      clearInterval(budgetTimer);
      await Promise.all([...running.keys()].map(stop));
    },
  };
};

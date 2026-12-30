import {
  OFFICE_APPROVAL_TOOL,
  PLAN_APPROVAL_TOOL,
  getDelegates,
  getNextFallback,
  serializeDelegationPlan,
  tailText,
  truncateText,
} from '@agents-office-app/domain';
import type {
  ApprovalDecision,
  ApprovalRequest,
  DelegationPlanItem,
  Execution,
  Task,
} from '@agents-office-app/domain';
import { localDayKey } from '../../local-day.ts';
import type { ProfileStore } from '../../profiles/profile-store.ts';
import { isModelUnavailable } from '../detect-unavailable.ts';
import type { ExecutionResult, RunContext } from '../types.ts';
import { applyOfficeActions, describeOfficeActions } from './office-actions.ts';
import { canDelegate, canManageOffice, MAX_DELEGATIONS, MAX_ROUNDS } from './policy.ts';
import { parseReport } from './report.ts';

const SUMMARY_LIMIT = 2_000;
const MAX_FALLBACKS = 4;
const DELEGATED_TITLE_LIMIT = 80;

/** Whether the task ended with this run, or goes on in a later one. */
export type Settlement =
  | Readonly<{
      done: true;
      status: ExecutionResult['status'];
      summary: string | null;
      relayRejected?: boolean;
    }>
  | Readonly<{
      done: false;
      status: 'succeeded' | 'failed';
      taskStatus: 'queued' | 'delegated';
      summary: string | null;
    }>;

/** Writing to a profile is best effort: a full disk must not change what happens to the task. */
const record = (context: RunContext, execution: Execution, write: () => void) => {
  try {
    write();
  } catch (error) {
    context.log(
      execution,
      'system',
      `記録を保存できませんでした: ${error instanceof Error ? error.message : error}\n`,
    );
  }
};

const duration = (execution: Execution): string =>
  `${Math.round((Date.now() - Date.parse(execution.startedAt)) / 1000)}秒`;

/** One line per run in the agent's journal, so stumbles are remembered even when it says nothing. */
const journal = (
  profiles: ProfileStore | undefined,
  context: RunContext,
  execution: Execution,
  task: Task,
  outcome: string,
) => {
  if (!profiles) return;
  record(context, execution, () => {
    const agent = context.db.requireAgent(execution.agentId);
    const date = localDayKey(new Date());
    profiles.append(
      agent,
      'memory/journal.md',
      `- ${date} [${outcome}] ${task.title}（${execution.provider} ${execution.model || '既定'}、${duration(execution)}）`,
    );
  });
};

const switchModel = (
  context: RunContext,
  execution: Execution,
  task: Task,
  error: string,
): Settlement | null => {
  const { db, log } = context;
  if (!isModelUnavailable(execution.provider, error)) return null;
  db.markUnavailable(execution.id);
  const tried = db.listUnavailable(task.id);
  const next =
    tried.length <= MAX_FALLBACKS
      ? getNextFallback(db.requireAgent(task.agentId).role, tried)
      : null;
  if (!next) return null;
  db.switchModel(task.id, next.provider, next.model);
  db.addContext(
    task.id,
    `前の実行（${execution.provider} ${execution.model || '既定'}）は利用制限などで途中停止しました。作業フォルダの状態を確認してから続けてください。\n途中の出力:\n${tailText(db.getResult(task.id), 4_000) || '（なし）'}`,
  );
  log(
    execution,
    'system',
    `${execution.provider} ${execution.model || '既定'} を利用できないため、${next.provider} ${next.model} に切り替えて続けます。\n`,
  );
  return { done: false, status: 'failed', taskStatus: 'queued', summary: 'model_unavailable' };
};

const delegate = (
  context: RunContext,
  execution: Execution,
  task: Task,
  items: readonly DelegationPlanItem[],
) => {
  const { db, log } = context;
  const errors: string[] = [];
  if (!items.length) return { created: 0, errors };
  if (!canDelegate(db, task))
    return { created: 0, errors: ['これ以上は部下に依頼できません。自分でまとめてください'] };
  const agents = db.snapshot().agents;
  const allowed = new Map(
    getDelegates(db.requireAgent(task.agentId), agents).map((a) => [a.id, a]),
  );
  let created = 0;
  for (const item of items.slice(0, MAX_DELEGATIONS)) {
    const assignee = allowed.get(item.to);
    if (!assignee) {
      errors.push(`${item.to} には依頼できません`);
      continue;
    }
    db.createTask(
      {
        agentId: assignee.id,
        title: truncateText(item.title, DELEGATED_TITLE_LIMIT),
        prompt: item.instructions,
        workspacePath: task.workspacePath,
        projectId: task.projectId ?? null,
        ...db.getTaskScope(task.id),
      },
      task.id,
    );
    log(execution, 'system', `◆ ${assignee.displayName} に依頼しました: ${item.title}\n`);
    created += 1;
  }
  if (items.length > MAX_DELEGATIONS)
    errors.push(`一度に依頼できるのは${MAX_DELEGATIONS}件までです`);
  return { created, errors };
};

/** The approval to ask for before a finished run creates subtasks, when plan approval is on. */
export const getPlanApproval = (
  context: RunContext,
  execution: Execution,
  task: Task,
  result: ExecutionResult,
): Pick<ApprovalRequest, 'toolName' | 'summary' | 'detail'> | null => {
  if (result.status !== 'succeeded' || execution.provider === 'demo') return null;
  if (!context.db.getSettings().planApproval) return null;
  const { delegate: proposed } = parseReport(result.answer || result.summary || '');
  if (!proposed.length || !canDelegate(context.db, task)) return null;
  const agents = context.db.snapshot().agents;
  const allowed = new Set(
    getDelegates(context.db.requireAgent(task.agentId), agents).map((a) => a.id),
  );
  const items: DelegationPlanItem[] = proposed
    .slice(0, MAX_DELEGATIONS)
    .filter((item) => allowed.has(item.to))
    .map(({ to, title, instructions }) => ({ to, title, instructions }));
  if (!items.length) return null;
  return {
    toolName: PLAN_APPROVAL_TOOL,
    summary: `割り当て計画 ${items.length}件`,
    detail: serializeDelegationPlan(items),
  };
};

/** The approval to ask for before a finished run may change the office, if it wants to. */
export const getOfficeApproval = (
  context: RunContext,
  execution: Execution,
  task: Task,
  result: ExecutionResult,
): Pick<ApprovalRequest, 'toolName' | 'summary' | 'detail'> | null => {
  if (result.status !== 'succeeded' || execution.provider === 'demo') return null;
  const { office } = parseReport(result.answer || result.summary || '');
  if (!office.length || !canManageOffice(context.db, task)) return null;
  return {
    toolName: OFFICE_APPROVAL_TOOL,
    summary: `設定の変更 ${office.length}件`,
    detail: describeOfficeActions(context.db, office),
  };
};

export type SettleDecisions = Readonly<{
  /** The user's answer to `getOfficeApproval`. */
  officeDecision?: ApprovalDecision;
  /** The user's answer to `getPlanApproval`. */
  planDecision?: ApprovalDecision;
  /** Edited delegation list supplied when approving a delegation plan. */
  planDelegations?: readonly DelegationPlanItem[];
}>;

/** Decides what a finished run means for its task. */
export const settleRun = (
  context: RunContext,
  profiles: ProfileStore | undefined,
  execution: Execution,
  task: Task,
  result: ExecutionResult,
  decisions?: SettleDecisions,
): Settlement => {
  const { db, log } = context;
  if (result.status === 'cancelled') return { done: true, status: 'cancelled', summary: null };

  if (result.status === 'failed') {
    if (result.answer) db.saveResult(task.id, result.answer);
    const switched = switchModel(context, execution, task, result.error ?? result.summary ?? '');
    journal(profiles, context, execution, task, switched ? 'モデル切り替え' : '失敗');
    if (switched) return switched;
    if (profiles) {
      record(context, execution, () =>
        profiles.append(
          db.requireAgent(execution.agentId),
          'memory/lessons.md',
          `- 失敗した仕事「${task.title}」: ${truncateText(result.summary ?? '原因不明', 500)}`,
        ),
      );
    }
    db.saveResult(task.id, `${result.summary ?? ''}\n${result.answer ?? ''}`.trim());
    return { done: true, status: 'failed', summary: result.summary };
  }

  if (execution.provider === 'demo')
    return { done: true, status: 'succeeded', summary: result.summary };

  const report = parseReport(result.answer || result.summary || '');
  const errors = report.error ? [report.error] : [];
  let applied: readonly string[] = [];
  if (report.office.length) {
    if (!canManageOffice(db, task)) {
      errors.push('この仕事では設定を変更できません。利用者が社長に直接依頼する必要があります');
    } else if (decisions?.officeDecision === 'allow') {
      const outcome = applyOfficeActions(db, profiles, report.office);
      applied = outcome.applied;
      errors.push(...outcome.errors);
    } else {
      // The user's refusal ends the task: nothing else from this answer is carried out.
      const refused = '設定の変更は承認されなかったため、反映していません。';
      log(execution, 'system', `◆ ${refused}\n`);
      const answer = [report.text, refused].filter(Boolean).join('\n\n');
      db.saveResult(task.id, answer);
      db.addOutcome(task.id, refused);
      journal(profiles, context, execution, task, '設定の変更は却下');
      return {
        done: true,
        status: 'succeeded',
        summary: tailText(answer, SUMMARY_LIMIT),
        relayRejected: true,
      };
    }
  }
  for (const line of applied) log(execution, 'system', `◆ ${line}\n`);
  record(context, execution, () => {
    const learned = profiles?.applyNotes(db.requireAgent(execution.agentId), report.notes) ?? [];
    if (learned.length) log(execution, 'system', `学びを記録しました: ${learned.join(', ')}\n`);
  });

  if (decisions?.planDecision === 'deny') {
    const refused = '割り当て計画は承認されなかったため、子タスクは作成していません。';
    log(execution, 'system', `◆ ${refused}\n`);
    const outcome = [
      applied.length ? `反映した変更:\n${applied.map((l) => `- ${l}`).join('\n')}` : '',
      refused,
    ];
    const answer = [report.text, ...outcome].filter(Boolean).join('\n\n');
    db.saveResult(task.id, answer);
    db.addOutcome(task.id, outcome.filter(Boolean).join('\n\n'));
    journal(profiles, context, execution, task, '割り当て計画は却下');
    return {
      done: true,
      status: 'succeeded',
      summary: tailText(answer, SUMMARY_LIMIT),
      relayRejected: true,
    };
  }

  // The changes just applied can make a plan possible that nobody was asked about (#251). Without
  // an answer it is not carried out: the agent hands it over again, and that is asked about.
  const unapproved = !decisions?.planDecision && getPlanApproval(context, execution, task, result);
  if (unapproved) {
    errors.push(
      '割り当ては利用者の承認が必要なため、まだ依頼していません。同じ割り当てをもう一度出力してください',
    );
  }
  const delegations = unapproved
    ? []
    : decisions?.planDecision === 'allow' && decisions.planDelegations
      ? decisions.planDelegations
      : report.delegate;
  const handed = delegate(context, execution, task, delegations);
  errors.push(...handed.errors);
  for (const line of errors) log(execution, 'system', `◆ 反映できませんでした: ${line}\n`);

  const answer = [
    report.text,
    applied.length ? `反映した変更:\n${applied.map((l) => `- ${l}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  db.saveResult(task.id, answer);
  const summary = tailText(answer, SUMMARY_LIMIT) || '作業が完了しました。';
  const round = db.getRounds(task.id) + 1;
  const remember = () => {
    db.addRound(task.id);
    db.addContext(
      task.id,
      [
        `第${round}回のあなたの返答:\n${tailText(report.text, 6_000) || '（本文なし）'}`,
        applied.length ? `反映した変更（再実行しないこと）:\n${applied.join('\n')}` : '',
        errors.length ? `反映できなかったこと:\n${errors.join('\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
  };

  if (handed.created) {
    remember();
    journal(profiles, context, execution, task, '依頼を割り当て');
    return { done: false, status: 'succeeded', taskStatus: 'delegated', summary };
  }
  // Something did not take effect: let the agent correct it while it still has rounds.
  if (errors.length && round < MAX_ROUNDS) {
    remember();
    return { done: false, status: 'succeeded', taskStatus: 'queued', summary };
  }
  journal(profiles, context, execution, task, errors.length ? '一部未反映' : '成功');
  const unresolved = errors.length ? `\n\n反映できなかったこと:\n${errors.join('\n')}` : '';
  if (applied.length || unresolved) {
    const done = applied.length ? `反映した変更（再実行しないこと）:\n${applied.join('\n')}` : '';
    db.addOutcome(task.id, `${done}${unresolved}`.trim());
  }
  // A parent reads the saved result, so it has to learn what did not happen from there.
  if (unresolved) db.saveResult(task.id, `${answer}${unresolved}`);
  return {
    done: true,
    status: 'succeeded',
    summary: tailText(`${summary}${unresolved}`, SUMMARY_LIMIT),
  };
};

import { blockedServers, tailText } from '@agents-office-app/domain';
import type { IntegrationReport } from '@agents-office-app/domain';
import { readCliProcessIdentity } from '../cli-process-group.ts';
import { buildCliCommand } from './build-cli-command.ts';
import { createOutputReader } from './create-output-reader.ts';
import { isModelUnavailable } from './detect-unavailable.ts';
import { consumeProcessStream } from './stream-output.ts';
import { terminateChildProcess } from './terminate-child.ts';
import type { Child, ExecutionResult, Run, RunContext } from './types.ts';

/** Large enough for the biggest valid agents-office block (40 actions of 20,000 characters). */
const ANSWER_LIMIT = 1_000_000;
const ERROR_LIMIT = 4_000;
/** How long the output may stay open after the CLI itself has exited. */
const DRAIN_MS = 2_000;

const RESUME_ERROR =
  /no conversation found|session(?:\s+id)?\s+not\s+found|thread(?:\s+id)?\s+not\s+found|conversation(?:\s+id)?\s+not\s+found|no rollout found|invalid session|unknown (?:option|flag)[^.\n]*--resume|unrecognized (?:option|subcommand)[^.\n]*resume/i;

export type ResumePlan = Readonly<{
  sessionId: string;
  fallbackPrompt: string;
}>;

export const runCliExecution = async (
  run: Run,
  prompt: string,
  { db, changed, log }: RunContext,
  integrations: IntegrationReport | null = null,
  resume: ResumePlan | null = null,
): Promise<ExecutionResult> => {
  const { execution, abort } = run;
  const isAgy = execution.provider === 'agy';
  const agyHint =
    ' agy のインストール、ログイン状態、この作業フォルダでの --print 対応を確認してください。';

  const runOnce = async (
    currentPrompt: string,
    resumeSessionId?: string,
  ): Promise<{ result: ExecutionResult; hasProgress: boolean }> => {
    const executable = Bun.which(execution.provider, { PATH: process.env.PATH });
    if (!executable) {
      const summary = `${execution.provider} の CLI が PATH に見つかりません。CLI をインストールし、アプリを再起動してください。`;
      log(execution, 'system', summary + '\n');
      return {
        result: {
          status: 'failed',
          summary,
          exitCode: null,
          error: 'Executable not found on PATH',
        },
        hasProgress: false,
      };
    }
    let child: Child;
    try {
      const settings = db.getSettings();
      // A project without folders has no fixed place to work, so files anywhere may be changed.
      const { directories, anywhere } = db.getTaskScope(execution.taskId);
      const args = buildCliCommand(execution, currentPrompt, {
        macFileAccess: settings.macFileAccess || anywhere,
        directories,
        blockedServers: blockedServers(execution.provider, settings.integrations, integrations),
        resumeSessionId,
      });
      args[0] = executable;
      child = Bun.spawn(args, {
        cwd: execution.workspacePath,
        detached: true,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      });
    } catch (error) {
      log(execution, 'system', `${error instanceof Error ? error.message : String(error)}\n`);
      throw new Error(
        '起動できませんでした: ' +
          execution.provider +
          '（作業フォルダ: ' +
          execution.workspacePath +
          '）。' +
          'CLI のインストール、ログイン状態、作業フォルダを確認してください。' +
          (isAgy ? agyHint : ''),
        { cause: error },
      );
    }
    run.child = child;
    // Keep the Mac awake while the CLI works; caffeinate -w exits on its own when the CLI exits.
    if (process.platform === 'darwin')
      try {
        Bun.spawn(['/usr/bin/caffeinate', '-i', '-w', String(child.pid)], {
          stdio: ['ignore', 'ignore', 'ignore'],
        });
      } catch {
        // caffeinate is best-effort; ignore if unavailable.
      }
    try {
      db.setExecutionStatus(execution.id, 'active', {
        pid: child.pid,
        identity: readCliProcessIdentity(child.pid),
      });
    } catch (error) {
      await terminateChildProcess(child);
      delete run.child;
      throw error;
    }
    changed();
    log(
      execution,
      'system',
      execution.provider +
        ' を起動しました（PID ' +
        child.pid +
        (resumeSessionId ? '、セッション再開' : '') +
        '）。\n',
    );
    if (!resumeSessionId && db.getSettings().commonPrompt)
      log(execution, 'system', '共通の事前プロンプトを適用しました。\n');

    let output = '';
    let diagnostics = '';
    const reader = createOutputReader(
      execution.provider,
      (stream, value) => {
        log(execution, stream, value);
        if (stream === 'stdout') output = (output + value).slice(-ANSWER_LIMIT);
      },
      Date.now,
      (sessionId) => {
        db.recordSessionId(execution.id, sessionId);
      },
    );
    // A process the CLI left behind (a dev server, a watcher) can hold the output open for as long
    // as it lives. The answer is complete once the CLI exits, so stop reading shortly after.
    const drained = new AbortController();
    const reading = AbortSignal.any([abort.signal, drained.signal]);
    let drainTimer: ReturnType<typeof setTimeout> | undefined;
    const exited = child.exited.finally(() => {
      drainTimer = setTimeout(() => drained.abort(), DRAIN_MS);
    });
    const [exit, stdout, stderr] = await Promise.allSettled([
      exited,
      consumeProcessStream(child.stdout, reading, reader.push).then(reader.end),
      consumeProcessStream(child.stderr, reading, (value) => {
        log(execution, 'stderr', value);
        diagnostics = (diagnostics + value).slice(-ERROR_LIMIT);
      }),
    ]);
    clearTimeout(drainTimer);
    if (run.stopChild) await run.stopChild;
    delete run.child;
    const usage = reader.usage();
    if (usage) {
      // A resumed codex thread reports its total so far, not this run alone (#190).
      const isTotal = execution.provider === 'codex' && resumeSessionId !== undefined;
      const own = isTotal ? db.withoutEarlierUsage(execution, resumeSessionId, usage) : usage;
      db.recordUsage(execution.id, own);
    }
    if (exit.status === 'rejected') throw exit.reason;
    if (abort.signal.aborted) {
      return {
        result: { status: 'cancelled', summary: null, exitCode: exit.value },
        hasProgress: reader.hasProgress(),
      };
    }
    if (stdout.status === 'rejected') throw stdout.reason;
    if (stderr.status === 'rejected') throw stderr.reason;
    const report = reader.report();
    if (exit.value !== 0 || report?.failed) {
      const summary =
        exit.value !== 0
          ? execution.provider +
            ' が終了コード ' +
            exit.value +
            ' で停止しました。CLI のログを確認して、もう一度依頼してください。' +
            (isAgy ? agyHint : '')
          : execution.provider + ' がエラーを報告しました。CLI のログを確認してください。';
      log(execution, 'system', summary + '\n');
      return {
        result: {
          status: 'failed',
          summary,
          exitCode: exit.value,
          answer: output,
          error: [report?.failed ? report.text : '', diagnostics, reader.diagnostics()]
            .filter(Boolean)
            .join('\n'),
        },
        hasProgress: reader.hasProgress(),
      };
    }
    // Leading indentation stays: it tells a quoted example from a real agents-office block.
    const answer = (report?.text ?? output).trimEnd();
    const summary = tailText(answer, 2000).trim() || '作業が完了しました。';
    return {
      result: { status: 'succeeded', summary, answer, exitCode: exit.value },
      hasProgress: reader.hasProgress(),
    };
  };

  const first = await runOnce(prompt, resume?.sessionId);
  if (resume && first.result.status === 'failed' && !abort.signal.aborted) {
    const errorText = first.result.error ?? first.result.summary ?? '';
    if (
      errorText !== 'Executable not found on PATH' &&
      !isModelUnavailable(execution.provider, errorText) &&
      (RESUME_ERROR.test(errorText) || !first.hasProgress)
    ) {
      db.clearSessionId(execution.taskId, resume.sessionId, execution.id);
      log(execution, 'system', 'セッションを再開できなかったため、通常の方式でやり直します。\n');
      const fallback = await runOnce(resume.fallbackPrompt);
      return fallback.result;
    }
  }
  return first.result;
};

import { blockedServers } from '@agents-office-app/domain';
import type { IntegrationReport } from '@agents-office-app/domain';
import { readCliProcessIdentity } from '../cli-process-group.ts';
import { buildCliCommand } from './build-cli-command.ts';
import { createOutputReader } from './create-output-reader.ts';
import { consumeProcessStream } from './stream-output.ts';
import { terminateChildProcess } from './terminate-child.ts';
import type { Child, ExecutionResult, Run, RunContext } from './types.ts';

/** Large enough for the biggest valid agents-office block (40 actions of 20,000 characters). */
const ANSWER_LIMIT = 1_000_000;
const ERROR_LIMIT = 4_000;

export const runCliExecution = async (
  run: Run,
  prompt: string,
  { db, changed, log }: RunContext,
  integrations: IntegrationReport | null = null,
): Promise<ExecutionResult> => {
  const { execution, abort } = run;
  const isAgy = execution.provider === 'agy';
  const agyHint =
    ' agy のインストール、ログイン状態、この作業フォルダでの --print 対応を確認してください。';
  const executable = Bun.which(execution.provider, { PATH: process.env.PATH });
  if (!executable) {
    const summary = `${execution.provider} の CLI が PATH に見つかりません。CLI をインストールし、アプリを再起動してください。`;
    log(execution, 'system', summary + '\n');
    return { status: 'failed', summary, exitCode: null, error: 'Executable not found on PATH' };
  }
  let child: Child;
  try {
    const settings = db.getSettings();
    // A project without folders has no fixed place to work, so files anywhere may be changed.
    const { directories, anywhere } = db.getTaskScope(execution.taskId);
    const args = buildCliCommand(execution, prompt, {
      macFileAccess: settings.macFileAccess || anywhere,
      directories,
      blockedServers: blockedServers(execution.provider, settings.integrations, integrations),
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
  log(execution, 'system', execution.provider + ' を起動しました（PID ' + child.pid + '）。\n');
  if (db.getSettings().commonPrompt)
    log(execution, 'system', '共通の事前プロンプトを適用しました。\n');

  let output = '';
  let diagnostics = '';
  const reader = createOutputReader(execution.provider, (stream, value) => {
    log(execution, stream, value);
    if (stream === 'stdout') output = (output + value).slice(-ANSWER_LIMIT);
  });
  const [exit, stdout, stderr] = await Promise.allSettled([
    child.exited,
    consumeProcessStream(child.stdout, abort.signal, reader.push).then(reader.end),
    consumeProcessStream(child.stderr, abort.signal, (value) => {
      log(execution, 'stderr', value);
      diagnostics = (diagnostics + value).slice(-ERROR_LIMIT);
    }),
  ]);
  if (run.stopChild) await run.stopChild;
  delete run.child;
  const usage = reader.usage();
  if (usage) db.recordUsage(execution.id, usage);
  if (exit.status === 'rejected') throw exit.reason;
  if (abort.signal.aborted) return { status: 'cancelled', summary: null, exitCode: exit.value };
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
      status: 'failed',
      summary,
      exitCode: exit.value,
      answer: output,
      error: [report?.failed ? report.text : '', diagnostics, reader.diagnostics()]
        .filter(Boolean)
        .join('\n'),
    };
  }
  // Leading indentation stays: it tells a quoted example from a real agents-office block.
  const answer = (report?.text ?? output).trimEnd();
  const summary = answer.slice(-2000).trim() || '作業が完了しました。';
  return { status: 'succeeded', summary, answer, exitCode: exit.value };
};

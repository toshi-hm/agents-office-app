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
    ' Check that agy is installed, signed in, and supports --print in this workspace.';
  let child: Child;
  try {
    const settings = db.getSettings();
    const { projectId } = db.requireTask(execution.taskId);
    const directories = db.getTaskDirectories(execution.taskId);
    // A project without folders has no fixed place to work, so files anywhere may be changed.
    const anywhere = Boolean(projectId && db.getProject(projectId)?.directories.length === 0);
    const args = buildCliCommand(execution, prompt, {
      macFileAccess: settings.macFileAccess || anywhere,
      directories,
      blockedServers: blockedServers(execution.provider, settings.integrations, integrations),
    });
    const executable = Bun.which(execution.provider, { PATH: process.env.PATH });
    if (!executable) throw new Error('Executable not found on PATH');
    args[0] = executable;
    child = Bun.spawn(args, {
      cwd: execution.workspacePath,
      detached: true,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
  } catch (error) {
    throw new Error(
      'Could not start ' +
        execution.provider +
        ' in ' +
        execution.workspacePath +
        ': ' +
        (error instanceof Error ? error.message : String(error)) +
        (isAgy ? agyHint : ' Check the CLI installation and workspace path.'),
    );
  }
  run.child = child;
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
  if (exit.status === 'rejected') throw exit.reason;
  if (abort.signal.aborted) return { status: 'cancelled', summary: null, exitCode: exit.value };
  if (stdout.status === 'rejected') throw stdout.reason;
  if (stderr.status === 'rejected') throw stderr.reason;
  const report = reader.report();
  if (exit.value !== 0 || report?.failed) {
    const summary =
      exit.value !== 0
        ? execution.provider + ' exited with code ' + exit.value + '.' + (isAgy ? agyHint : '')
        : execution.provider + ' reported an error: ' + report!.text.slice(-2000);
    log(execution, 'system', summary + '\n');
    return {
      status: 'failed',
      summary,
      exitCode: exit.value,
      answer: output,
      // codex prints plain text, of which only its error lines are considered. For the others,
      // answer text arrives as events, so anything else on stdout is a diagnostic.
      error: [
        report?.failed ? report.text : '',
        diagnostics,
        execution.provider === 'codex' ? output.slice(-ERROR_LIMIT) : reader.unparsed(),
      ]
        .filter(Boolean)
        .join('\n'),
    };
  }
  // Leading indentation stays: it tells a quoted example from a real agents-office block.
  const answer = (report?.text ?? output).trimEnd();
  const summary = answer.slice(-2000).trim() || 'Completed successfully.';
  return { status: 'succeeded', summary, answer, exitCode: exit.value };
};

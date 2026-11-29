import { resolveAgySettings } from '@agents-office-app/domain';
import type { Execution } from '@agents-office-app/domain';

/**
 * Headless runs cannot ask the user. For development work (editing, tests, git) claude and codex
 * let an automatic reviewer approve or refuse each risky action; nothing bypasses the checks.
 * agy already runs such work in print mode with its own settings.
 */
export const buildCliCommand = (execution: Execution, prompt: string): string[] => {
  const { model, effort } = execution;
  switch (execution.provider) {
    case 'claude':
      return [
        'claude', '-p', '--output-format', 'stream-json', '--verbose', ...(model ? ['--model', model] : []),
        '--permission-mode', 'auto', '--allowedTools=WebSearch,WebFetch',
        '--effort', effort, '--', prompt,
      ];
    case 'codex':
      return [
        // The default workspace holds several repositories and is not one itself.
        'codex', 'exec', '--approve-for-me', '--skip-git-repo-check', ...(model ? ['-m', model] : []),
        '-c', `model_reasoning_effort="${effort}"`, '-c', 'web_search="live"', '--', prompt,
      ];
    case 'agy': {
      const agy = resolveAgySettings(model, effort);
      return [
        'agy', '--output-format', 'stream-json', ...(agy.model ? ['--model', agy.model] : []),
        ...(agy.effort ? ['--effort', agy.effort] : []), '--print=' + prompt,
      ];
    }
    case 'demo':
      throw new Error('Demo executions do not launch a CLI');
  }
};

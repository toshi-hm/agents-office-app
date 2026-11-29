import { resolveAgySettings } from '@agents-office-app/domain';
import type { Execution } from '@agents-office-app/domain';

export const buildCliCommand = (execution: Execution, prompt: string): string[] => {
  const { model, effort } = execution;
  switch (execution.provider) {
    case 'claude':
      return [
        'claude', '-p', '--output-format', 'stream-json', '--verbose', ...(model ? ['--model', model] : []),
        // Headless runs cannot ask, so the read-only web tools are allowed up front.
        '--allowedTools=WebSearch,WebFetch', '--effort', effort, '--', prompt,
      ];
    case 'codex':
      return [
        'codex', 'exec', ...(model ? ['-m', model] : []),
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

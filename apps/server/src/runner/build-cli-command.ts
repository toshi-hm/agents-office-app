import { resolveAgySettings } from '@agents-office-app/domain';
import type { Execution } from '@agents-office-app/domain';

export const buildCliCommand = (execution: Execution, prompt: string): string[] => {
  const { model, effort } = execution;
  switch (execution.provider) {
    case 'claude':
      return [
        'claude', '-p', '--output-format', 'text', ...(model ? ['--model', model] : []),
        '--effort', effort, '--', prompt,
      ];
    case 'codex':
      return [
        'codex', 'exec', ...(model ? ['-m', model] : []),
        '-c', `model_reasoning_effort="${effort}"`, '--', prompt,
      ];
    case 'agy': {
      const agy = resolveAgySettings(model, effort);
      return [
        'agy', '--output-format', 'text', ...(agy.model ? ['--model', agy.model] : []),
        ...(agy.effort ? ['--effort', agy.effort] : []), '--print=' + prompt,
      ];
    }
    case 'demo':
      throw new Error('Demo executions do not launch a CLI');
  }
};

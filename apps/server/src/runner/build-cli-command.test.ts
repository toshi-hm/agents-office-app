import { describe, expect, test } from 'bun:test';
import type { Execution, ProviderKind, ReasoningEffort } from '@agents-office-app/domain';
import { buildCliCommand } from './build-cli-command.ts';

const command = (provider: ProviderKind, model: string, effort: ReasoningEffort) =>
  buildCliCommand({ provider, model, effort } as Execution, 'prompt');

const agyFlags = (model: string, effort: ReasoningEffort) => command('agy', model, effort).slice(3, -1);

describe('permissions', () => {
  test('never bypass the CLI safety checks', () => {
    for (const provider of ['claude', 'codex', 'agy'] as const) {
      expect(command(provider, '', 'medium').join(' ')).not.toMatch(/dangerously|bypass/i);
    }
  });
});

describe('reasoning effort', () => {
  test('reaches claude and codex, with or without a model', () => {
    expect(command('claude', '', 'xhigh')).toEqual([
      'claude', '-p', '--output-format', 'stream-json', '--verbose',
      '--permission-mode', 'auto', '--allowedTools=WebSearch,WebFetch', '--effort', 'xhigh', '--', 'prompt',
    ]);
    expect(command('codex', 'gpt-6.1-terra', 'high')).toEqual([
      'codex', 'exec', '--approve-for-me', '--skip-git-repo-check',
      '-m', 'gpt-6.1-terra', '-c', 'model_reasoning_effort="high"',
      '-c', 'web_search="live"', '--', 'prompt',
    ]);
  });

  test('is passed to agy beside the base model name', () => {
    expect(agyFlags('gemini-4-neon', 'xhigh')).toEqual(['--model', 'gemini-4-neon', '--effort', 'xhigh']);
    expect(agyFlags('gemini-4-neon-high', 'low')).toEqual(['--model', 'gemini-4-neon', '--effort', 'low']);
  });

  test('stays within what the agy model offers', () => {
    expect(agyFlags('gemini-4-carbon', 'xhigh')).toEqual(['--model', 'gemini-4-carbon', '--effort', 'high']);
    expect(agyFlags('gpt-oss-120b', 'low')).toEqual(['--model', 'gpt-oss-120b', '--effort', 'medium']);
    expect(agyFlags('', 'xhigh')).toEqual(['--effort', 'high']);
  });

  test('is omitted for agy models that reject it', () => {
    expect(agyFlags('gemini-pro-orchestrator', 'high')).toEqual(['--model', 'gemini-pro-orchestrator']);
    expect(agyFlags('gemini-pro', 'high')).toEqual(['--model', 'gemini-pro']);
  });
});

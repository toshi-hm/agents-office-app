import { describe, expect, test } from 'bun:test';
import type { Execution, ProviderKind, ReasoningEffort } from '@agents-office-app/domain';
import { buildCliCommand } from './build-cli-command.ts';

const command = (provider: ProviderKind, model: string, effort: ReasoningEffort) =>
  buildCliCommand({ provider, model, effort } as Execution, 'prompt');

const agyFlags = (model: string, effort: ReasoningEffort) =>
  command('agy', model, effort).slice(3, -1);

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
      'claude',
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'auto',
      '--allowedTools=WebSearch,WebFetch',
      '--effort',
      'xhigh',
      '--',
      'prompt',
    ]);
    expect(command('codex', 'gpt-6.1-terra', 'high')).toEqual([
      'codex',
      'exec',
      '--json',
      '--approve-for-me',
      '--skip-git-repo-check',
      '-m',
      'gpt-6.1-terra',
      '-c',
      'model_reasoning_effort="high"',
      '-c',
      'web_search="live"',
      '--',
      'prompt',
    ]);
  });

  test('is passed to agy beside the base model name', () => {
    expect(agyFlags('gemini-4-neon', 'xhigh')).toEqual([
      '--model',
      'gemini-4-neon',
      '--effort',
      'xhigh',
    ]);
    expect(agyFlags('gemini-4-neon-high', 'low')).toEqual([
      '--model',
      'gemini-4-neon',
      '--effort',
      'low',
    ]);
  });

  test('stays within what the agy model offers', () => {
    expect(agyFlags('gemini-4-carbon', 'xhigh')).toEqual([
      '--model',
      'gemini-4-carbon',
      '--effort',
      'high',
    ]);
    expect(agyFlags('gpt-oss-120b', 'low')).toEqual([
      '--model',
      'gpt-oss-120b',
      '--effort',
      'medium',
    ]);
    expect(agyFlags('', 'xhigh')).toEqual(['--effort', 'high']);
  });

  test('is omitted for agy models that reject it', () => {
    expect(agyFlags('gemini-pro-orchestrator', 'high')).toEqual([
      '--model',
      'gemini-pro-orchestrator',
    ]);
    expect(agyFlags('gemini-pro', 'high')).toEqual(['--model', 'gemini-pro']);
  });
});

describe('external services', () => {
  const blocked = (provider: ProviderKind, servers: readonly string[]) =>
    buildCliCommand({ provider, model: '', effort: 'medium' } as Execution, 'prompt', {
      blockedServers: servers,
    });

  test('claude refuses every tool of a switched-off server', () => {
    expect(blocked('claude', ['claude.ai Gmail', 'notion'])).toContain(
      '--disallowedTools=mcp__claude_ai_Gmail,mcp__notion',
    );
    expect(blocked('claude', []).join(' ')).not.toContain('disallowedTools');
  });

  test('codex switches the server off for the run, skipping names it cannot address', () => {
    const args = blocked('codex', ['supabase', 'claude.ai Gmail']);
    expect(args).toContain('mcp_servers.supabase.enabled=false');
    expect(args.join(' ')).not.toContain('Gmail');
    expect(args.at(-1)).toBe('prompt');
  });
});

describe('session resume', () => {
  test('passes --resume or resume subcommand for claude, codex, and agy', () => {
    expect(
      buildCliCommand(
        { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' } as Execution,
        'continue please',
        { resumeSessionId: 'sess-claude-1' },
      ),
    ).toEqual([
      'claude',
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--model',
      'claude-sonnet-5-5',
      '--permission-mode',
      'auto',
      '--allowedTools=WebSearch,WebFetch',
      '--effort',
      'medium',
      '--resume',
      'sess-claude-1',
      '--',
      'continue please',
    ]);

    expect(
      buildCliCommand(
        { provider: 'codex', model: 'gpt-6.1-terra', effort: 'high' } as Execution,
        'continue please',
        { resumeSessionId: 'thread-codex-1' },
      ),
    ).toEqual([
      'codex',
      'exec',
      '--json',
      '--approve-for-me',
      '--skip-git-repo-check',
      '-m',
      'gpt-6.1-terra',
      '-c',
      'model_reasoning_effort="high"',
      '-c',
      'web_search="live"',
      'resume',
      '--',
      'thread-codex-1',
      'continue please',
    ]);

    expect(
      buildCliCommand(
        { provider: 'agy', model: 'gemini-4-neon', effort: 'medium' } as Execution,
        'continue please',
        { resumeSessionId: 'conv-agy-1' },
      ),
    ).toEqual([
      'agy',
      '--output-format',
      'stream-json',
      '--model',
      'gemini-4-neon',
      '--effort',
      'medium',
      '--resume',
      'conv-agy-1',
      '--print=continue please',
    ]);
  });
});

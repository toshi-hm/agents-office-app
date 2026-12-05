import { describe, expect, test } from 'bun:test';
import { isModelUnavailable } from '../detect-unavailable.ts';
import { parseReport } from './report.ts';

const fenced = (body: string) => `\`\`\`agents-office\n${body}\n\`\`\``;

describe('agent report', () => {
  test('separates the last block from the answer', () => {
    const body = JSON.stringify({
      delegate: [{ to: 'a', title: 't', instructions: '```ts\ncode\n```' }],
      notes: [{ file: 'memory/lessons.md', text: 'x' }],
    });
    const report = parseReport(`分担します。\n\n${fenced(body)}\n`);
    expect(report.text).toBe('分担します。');
    expect(report.delegate.map((d) => d.to)).toEqual(['a']);
    expect(report.notes).toHaveLength(1);
    expect(report.error).toBeNull();
  });

  test('ignores a block quoted inside another code block', () => {
    const example = fenced('{"delegate":[{"to":"a","title":"t","instructions":"i"}]}');
    for (const outer of ['````', '~~~']) {
      const answer = `書き方の例です。\n${outer}markdown\n${example}\n${outer}`;
      const report = parseReport(answer);
      expect(report.delegate).toEqual([]);
      expect(report.text).toBe(answer);
    }
    expect(parseReport(`    ${example.replaceAll('\n', '\n    ')}`).delegate).toEqual([]);
    expect(parseReport('```agents-office\n{}').error).toContain('閉じられていません');
    const corrected = parseReport(`${example}\n訂正します。\n\`\`\`agents-office\n{}`);
    expect(corrected.delegate).toEqual([]);
    expect(corrected.error).toContain('閉じられていません');
  });

  test('reports unusable blocks instead of acting on them', () => {
    expect(parseReport(fenced('{oops')).error).toContain('JSON');
    expect(parseReport(fenced('{"delegate":[{"to":"a"}]}')).error).toContain('instructions');
    expect(parseReport(fenced('{"office":{"type":"delete_agent"}}')).error).toContain('office');
    expect(parseReport(fenced('{"office":[{"agentId":"a"}]}')).error).toContain('type');
    expect(parseReport(fenced('{"delegate":"a"}')).error).toContain('delegate');
    expect(parseReport('普通の回答').delegate).toEqual([]);
  });
});

describe('unavailable models', () => {
  test('recognises limits and unknown models', () => {
    expect(isModelUnavailable('claude', "You've hit your limit · resets 3pm")).toBe(true);
    expect(isModelUnavailable('agy', 'RESOURCE_EXHAUSTED: quota')).toBe(true);
    expect(
      isModelUnavailable('codex', "ERROR: The 'x' model is not supported when using Codex"),
    ).toBe(true);
    expect(
      isModelUnavailable('codex', 'Could not start codex in /w: Executable not found on PATH'),
    ).toBe(true);
  });

  test('does not treat ordinary failures as a reason to switch', () => {
    expect(isModelUnavailable('claude', 'Tests failed: 2 errors')).toBe(false);
    // Output of a command codex ran may mention limits.
    expect(isModelUnavailable('codex', 'exec: grep\n  src/api.ts: // rate limit handling')).toBe(
      false,
    );
    expect(isModelUnavailable('demo', 'rate limit')).toBe(false);
  });
});

import { expect, test } from 'bun:test';
import { describeFailure } from './describe-failure.ts';

test('describes known saved codes and CLI messages without their English boilerplate', () => {
  expect(describeFailure('server_restarted')).toContain('もう一度依頼');
  expect(describeFailure('model_unavailable')).toContain('別のモデル');
  expect(describeFailure('Completed successfully.')).toBe('作業が完了しました。');
  expect(describeFailure('Could not start claude in /tmp: Executable not found on PATH')).toContain(
    'CLI のインストール',
  );
  expect(describeFailure('codex exited with code 23.')).toContain('終了コード 23');
  expect(describeFailure('claude reported an error: English diagnostics')).toBe(
    'claude がエラーを報告しました。CLI のログを確認してください。',
  );
});

test('preserves unknown diagnostics and ordinary agent answers', () => {
  for (const message of [
    '',
    '接続エラー',
    'Custom provider diagnostic',
    'server_restarted を調べました',
  ])
    expect(describeFailure(message)).toBe(message);
});

import type { ExecutionUsage } from '@agents-office-app/domain';

export const formatUsage = (runs: readonly ExecutionUsage[]): string => {
  const total = (key: keyof ExecutionUsage) => {
    const values = runs.map((run) => run[key]).filter((value) => value !== null);
    if (!values.length) return '不明';
    const sum = values.reduce((a, b) => a + b, 0);
    const value =
      key === 'costUsd' ? '$' + Number(sum.toPrecision(8)) : sum.toLocaleString('ja-JP');
    return values.length === runs.length ? value : value + '（一部不明）';
  };
  return `入力 ${total('inputTokens')} / 出力 ${total('outputTokens')} / 費用 ${total('costUsd')}`;
};

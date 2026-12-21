import { describe, expect, test } from 'bun:test';
import type { OfficeSettings } from '@agents-office-app/domain';
import { buildSettingsInput } from './settings-input.ts';

const baseSettings = (overrides: Partial<OfficeSettings> = {}): OfficeSettings => ({
  commonPrompt: '',
  macFileAccess: false,
  integrations: [],
  logRetentionDays: 30,
  autoDeleteMergedWorktree: false,
  planApproval: false,
  ...overrides,
});

describe('buildSettingsInput', () => {
  test('omits costLimits when opened.costLimits is undefined and form has default empty costLimits', () => {
    const opened = baseSettings();
    const form = baseSettings({
      commonPrompt: 'updated prompt',
      costLimits: { dailyUsd: null, monthlyUsd: null, agentDailyUsd: {} },
    });

    const patch = buildSettingsInput(opened, form);
    expect(patch).toEqual({ commonPrompt: 'updated prompt' });
    expect('costLimits' in patch).toBe(false);
  });

  test('compares agentDailyUsd independently of key order', () => {
    const opened = baseSettings({
      costLimits: { dailyUsd: 5, monthlyUsd: 20, agentDailyUsd: { a: 1, b: 2 } },
    });
    const form = baseSettings({
      costLimits: { dailyUsd: 5, monthlyUsd: 20, agentDailyUsd: { b: 2, a: 1 } },
    });

    expect(buildSettingsInput(opened, form)).toEqual({});
  });

  test('includes autoDeleteMergedWorktree only when changed', () => {
    expect(
      buildSettingsInput(baseSettings(), baseSettings({ autoDeleteMergedWorktree: true })),
    ).toEqual({ autoDeleteMergedWorktree: true });
    expect(buildSettingsInput(baseSettings(), baseSettings())).toEqual({});
  });

  test('includes costLimits when limits change', () => {
    const opened = baseSettings({
      costLimits: { dailyUsd: 5, monthlyUsd: null, agentDailyUsd: { a: 1 } },
    });
    const form = baseSettings({
      costLimits: { dailyUsd: 5, monthlyUsd: null, agentDailyUsd: { a: 2 } },
    });

    expect(buildSettingsInput(opened, form)).toEqual({
      costLimits: { dailyUsd: 5, monthlyUsd: null, agentDailyUsd: { a: 2 } },
    });
  });
});

import type { Database } from 'bun:sqlite';
import {
  DEFAULT_LOG_RETENTION_DAYS,
  INTEGRATION_IDS,
  isLogRetentionDays,
  isCostLimits,
} from '@agents-office-app/domain';
import type { IntegrationId, OfficeSettings, UpdateSettingsInput } from '@agents-office-app/domain';

const parseIntegrations = (value: string | undefined): readonly IntegrationId[] => {
  try {
    const saved: unknown = JSON.parse(value ?? '[]');
    return INTEGRATION_IDS.filter((id) => Array.isArray(saved) && saved.includes(id));
  } catch {
    return [];
  }
};

export const readSettings = (sql: Database): OfficeSettings => {
  const rows = sql
    .query<{ key: string; value: string }, []>('SELECT key, value FROM settings')
    .all();
  const values = new Map(rows.map(({ key, value }) => [key, value]));
  const storedRetention = values.get('logRetentionDays')?.trim();
  const logRetentionDays = storedRetention ? Number(storedRetention) : DEFAULT_LOG_RETENTION_DAYS;
  let costLimits: unknown;
  try {
    costLimits = JSON.parse(values.get('costLimits') ?? 'null');
  } catch {
    costLimits = null;
  }
  return {
    commonPrompt: values.get('commonPrompt') ?? '',
    macFileAccess: values.get('macFileAccess') === 'true',
    integrations: parseIntegrations(values.get('integrations')),
    ...(isCostLimits(costLimits) ? { costLimits } : {}),
    logRetentionDays: isLogRetentionDays(logRetentionDays)
      ? logRetentionDays
      : DEFAULT_LOG_RETENTION_DAYS,
    autoDeleteMergedWorktree: values.get('autoDeleteMergedWorktree') === 'true',
    planApproval: values.get('planApproval') === 'true',
  };
};

export const createSettingsQueries = (sql: Database) => ({
  getSettings: () => readSettings(sql),
  updateSettings: ({
    commonPrompt,
    macFileAccess,
    integrations,
    logRetentionDays,
    planApproval,
    costLimits,
    autoDeleteMergedWorktree,
  }: UpdateSettingsInput): OfficeSettings => {
    const set = (key: string, value: string) =>
      sql.run(
        `INSERT INTO settings (key, value) VALUES (?, ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        [key, value],
      );
    sql.transaction(() => {
      if (commonPrompt !== undefined) set('commonPrompt', commonPrompt.trim());
      if (macFileAccess !== undefined) set('macFileAccess', String(macFileAccess));
      if (logRetentionDays !== undefined) set('logRetentionDays', String(logRetentionDays));
      if (planApproval !== undefined) set('planApproval', String(planApproval));
      if (costLimits !== undefined) set('costLimits', JSON.stringify(costLimits));
      if (autoDeleteMergedWorktree !== undefined) {
        set('autoDeleteMergedWorktree', String(autoDeleteMergedWorktree));
      }
      if (integrations !== undefined) {
        set(
          'integrations',
          JSON.stringify(INTEGRATION_IDS.filter((id) => integrations.includes(id))),
        );
      }
    })();
    return readSettings(sql);
  },
});

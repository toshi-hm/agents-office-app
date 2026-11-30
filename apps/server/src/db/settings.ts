import type { Database } from 'bun:sqlite';
import { INTEGRATION_IDS } from '@agents-office-app/domain';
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
  const rows = sql.query<{ key: string; value: string }, []>('SELECT key, value FROM settings').all();
  const values = new Map(rows.map(({ key, value }) => [key, value]));
  return {
    commonPrompt: values.get('commonPrompt') ?? '',
    macFileAccess: values.get('macFileAccess') === 'true',
    integrations: parseIntegrations(values.get('integrations')),
  };
};

export const createSettingsQueries = (sql: Database) => ({
  getSettings: () => readSettings(sql),
  updateSettings: ({ commonPrompt, macFileAccess, integrations }: UpdateSettingsInput): OfficeSettings => {
    const set = (key: string, value: string) =>
      sql.run(`INSERT INTO settings (key, value) VALUES (?, ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [key, value]);
    sql.transaction(() => {
      if (commonPrompt !== undefined) set('commonPrompt', commonPrompt.trim());
      if (macFileAccess !== undefined) set('macFileAccess', String(macFileAccess));
      if (integrations !== undefined) {
        set('integrations', JSON.stringify(INTEGRATION_IDS.filter((id) => integrations.includes(id))));
      }
    })();
    return readSettings(sql);
  },
});

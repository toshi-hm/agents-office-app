import type { Database } from 'bun:sqlite';
import type { OfficeSettings, UpdateSettingsInput } from '@agents-office-app/domain';

export const readSettings = (sql: Database): OfficeSettings => {
  const rows = sql.query<{ key: string; value: string }, []>('SELECT key, value FROM settings').all();
  const values = new Map(rows.map(({ key, value }) => [key, value]));
  return {
    commonPrompt: values.get('commonPrompt') ?? '',
    macFileAccess: values.get('macFileAccess') === 'true',
  };
};

export const createSettingsQueries = (sql: Database) => ({
  getSettings: () => readSettings(sql),
  updateSettings: ({ commonPrompt, macFileAccess }: UpdateSettingsInput): OfficeSettings => {
    const set = (key: string, value: string) =>
      sql.run(`INSERT INTO settings (key, value) VALUES (?, ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [key, value]);
    sql.transaction(() => {
      if (commonPrompt !== undefined) set('commonPrompt', commonPrompt.trim());
      if (macFileAccess !== undefined) set('macFileAccess', String(macFileAccess));
    })();
    return readSettings(sql);
  },
});

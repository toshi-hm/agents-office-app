import type { Database } from 'bun:sqlite';
import type { OfficeSettings } from '@agents-office-app/domain';

export const readSettings = (sql: Database): OfficeSettings => ({
  commonPrompt:
    sql.query<{ value: string }, []>("SELECT value FROM settings WHERE key = 'commonPrompt'").get()?.value ?? '',
});

export const createSettingsQueries = (sql: Database) => ({
  getSettings: () => readSettings(sql),
  updateSettings: ({ commonPrompt }: OfficeSettings): OfficeSettings => {
    sql.run(
      `INSERT INTO settings (key, value) VALUES ('commonPrompt', ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [commonPrompt.trim()],
    );
    return readSettings(sql);
  },
});

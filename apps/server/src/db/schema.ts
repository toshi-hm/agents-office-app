import type { Database } from 'bun:sqlite';

export const activeStatuses = "'reserved', 'starting', 'active', 'waiting_approval', 'stopping'";

export function initializeSchema(sql: Database) {
  sql.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, color TEXT NOT NULL,
      sortOrder INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY, displayName TEXT NOT NULL, role TEXT NOT NULL,
      teamId TEXT NOT NULL REFERENCES teams(id), provider TEXT NOT NULL, model TEXT NOT NULL,
      effort TEXT NOT NULL, workspacePath TEXT NOT NULL, avatarColor TEXT NOT NULL,
      statusNote TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL, kind TEXT NOT NULL,
      status TEXT NOT NULL, agentId TEXT NOT NULL REFERENCES agents(id), provider TEXT NOT NULL,
      model TEXT NOT NULL, effort TEXT NOT NULL, workspacePath TEXT NOT NULL, createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL, completedAt TEXT, resultSummary TEXT, errorMessage TEXT
    );
    CREATE TABLE IF NOT EXISTS executions (
      id TEXT PRIMARY KEY, taskId TEXT NOT NULL REFERENCES tasks(id), agentId TEXT NOT NULL REFERENCES agents(id),
      slotNo INTEGER CHECK (slotNo BETWEEN 1 AND 4), provider TEXT NOT NULL, model TEXT NOT NULL,
      effort TEXT NOT NULL, pid INTEGER, status TEXT NOT NULL, workspacePath TEXT NOT NULL,
      startedAt TEXT NOT NULL, finishedAt TEXT, exitCode INTEGER, summary TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS executions_active_slot ON executions(slotNo) WHERE status IN (${activeStatuses});
    CREATE UNIQUE INDEX IF NOT EXISTS executions_active_agent ON executions(agentId) WHERE status IN (${activeStatuses});
    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY, executionId TEXT NOT NULL REFERENCES executions(id),
      taskId TEXT NOT NULL REFERENCES tasks(id), agentId TEXT NOT NULL REFERENCES agents(id),
      toolName TEXT NOT NULL, summary TEXT NOT NULL, detail TEXT NOT NULL, status TEXT NOT NULL,
      decision TEXT, createdAt TEXT NOT NULL, decidedAt TEXT
    );
    CREATE TABLE IF NOT EXISTS execution_logs (
      id INTEGER PRIMARY KEY, executionId TEXT NOT NULL REFERENCES executions(id),
      taskId TEXT NOT NULL REFERENCES tasks(id), agentId TEXT NOT NULL REFERENCES agents(id),
      stream TEXT NOT NULL, text TEXT NOT NULL, timestamp TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_avatars (
      agentId TEXT PRIMARY KEY REFERENCES agents(id), mime TEXT NOT NULL, data BLOB NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS task_results (taskId TEXT PRIMARY KEY REFERENCES tasks(id), text TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS task_context (
      id INTEGER PRIMARY KEY, taskId TEXT NOT NULL REFERENCES tasks(id), text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS tasks_queue ON tasks(status, createdAt);
    CREATE INDEX IF NOT EXISTS logs_task ON execution_logs(taskId, id);
    CREATE INDEX IF NOT EXISTS logs_agent ON execution_logs(agentId, id);
    CREATE INDEX IF NOT EXISTS approvals_execution ON approvals(executionId, status);
  `);
  // Columns added after the first release; existing databases receive them here.
  addColumn(sql, 'tasks', 'parentTaskId', 'TEXT');
  addColumn(sql, 'tasks', 'archivedAt', 'TEXT');
  addColumn(sql, 'task_context', 'kind', 'TEXT');
  addColumn(sql, 'executions', 'instructionRevision', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(sql, 'tasks', 'instructionRevision', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(sql, 'tasks', 'rounds', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(sql, 'executions', 'failureReason', 'TEXT');
  sql.exec(`
    CREATE INDEX IF NOT EXISTS tasks_parent ON tasks(parentTaskId);
    CREATE INDEX IF NOT EXISTS task_context_task ON task_context(taskId, id);
  `);
}

const addColumn = (sql: Database, table: string, column: string, type: string) => {
  const columns = sql.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all();
  if (!columns.some(({ name }) => name === column)) {
    sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
};

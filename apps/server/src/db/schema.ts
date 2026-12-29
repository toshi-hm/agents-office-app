import type { Database } from 'bun:sqlite';

export const activeStatuses = "'reserved', 'starting', 'active', 'waiting_approval', 'stopping'";

export const initializeSchema = (sql: Database) => {
  sql.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, color TEXT NOT NULL,
      sortOrder INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY, displayName TEXT NOT NULL, role TEXT NOT NULL,
      teamId TEXT REFERENCES teams(id), provider TEXT NOT NULL, model TEXT NOT NULL,
      effort TEXT NOT NULL, workspacePath TEXT NOT NULL, avatarColor TEXT NOT NULL,
      statusNote TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT
    );
    CREATE TABLE IF NOT EXISTS prompt_templates (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, prompt TEXT NOT NULL,
      agentId TEXT REFERENCES agents(id) ON DELETE SET NULL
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
    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL, agentId TEXT NOT NULL REFERENCES agents(id),
      time TEXT NOT NULL, weekdays TEXT NOT NULL, enabled INTEGER NOT NULL, lastRunAt TEXT, lastScheduledAt TEXT,
      lastTaskId TEXT,
      createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, directories TEXT NOT NULL,
      useWorktree INTEGER NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS task_relays (
      taskId TEXT PRIMARY KEY REFERENCES tasks(id), steps TEXT NOT NULL, nextTaskId TEXT
    );
    CREATE INDEX IF NOT EXISTS tasks_queue ON tasks(status, createdAt);
    CREATE INDEX IF NOT EXISTS executions_finished ON executions(finishedAt) WHERE finishedAt IS NOT NULL;
    CREATE INDEX IF NOT EXISTS logs_execution ON execution_logs(executionId);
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
  addColumn(sql, 'executions', 'pidCommand', 'TEXT');
  addColumn(sql, 'executions', 'pidStartedAt', 'TEXT');
  addColumn(sql, 'executions', 'inputTokens', 'INTEGER');
  addColumn(sql, 'executions', 'outputTokens', 'INTEGER');
  addColumn(sql, 'executions', 'costUsd', 'REAL');
  addColumn(sql, 'executions', 'sessionId', 'TEXT');
  addColumn(sql, 'tasks', 'projectId', 'TEXT');
  // JSON list of folders the run may change besides its workspace.
  addColumn(sql, 'tasks', 'directories', "TEXT NOT NULL DEFAULT '[]'");
  addColumn(sql, 'tasks', 'worktrees', 'TEXT');
  addColumn(sql, 'tasks', 'anywhere', 'INTEGER NOT NULL DEFAULT 0');
  // A reservation's one-off time, and its run settings as JSON.
  addColumn(sql, 'schedules', 'runAt', 'TEXT');
  addColumn(sql, 'schedules', 'settings', 'TEXT');
  // The latest weekly time that was skipped, and when that was noticed.
  addColumn(sql, 'schedules', 'missedAt', 'TEXT');
  addColumn(sql, 'schedules', 'missedNoticedAt', 'TEXT');
  // No foreign key: a schedule outlives its project, and says so when it cannot be sent.
  addColumn(sql, 'schedules', 'projectId', 'TEXT');
  addColumn(sql, 'schedules', 'lastError', 'TEXT');
  // Relay steps saved with a prompt template, as a JSON array of `{ agentId, prompt }`.
  addColumn(sql, 'prompt_templates', 'relay', 'TEXT');
  addColumn(sql, 'task_relays', 'rejected', 'INTEGER NOT NULL DEFAULT 0');
  detachPresident(sql);
  createTaskCompletions(sql);
  sql.exec(`
    CREATE INDEX IF NOT EXISTS tasks_parent ON tasks(parentTaskId);
    CREATE INDEX IF NOT EXISTS task_context_task ON task_context(taskId, id);
  `);
};

/**
 * The president belongs to no department. Databases from before that rule have a NOT NULL
 * agents.teamId and a president filed under the executive team: lift the constraint by
 * rebuilding the table, move the president out, and drop executive teams nobody refers to.
 */
const detachPresident = (sql: Database) => {
  const columns = sql
    .query<{ name: string; notnull: number }, []>('PRAGMA table_info(agents)')
    .all();
  if (!columns.find(({ name }) => name === 'teamId')?.notnull) return;
  // Other tables reference agents(id); foreign keys must be off while the table is swapped.
  sql.exec('PRAGMA foreign_keys = OFF');
  try {
    sql
      .transaction(() => {
        sql.exec(`
        CREATE TABLE agents_next (
          id TEXT PRIMARY KEY, displayName TEXT NOT NULL, role TEXT NOT NULL,
          teamId TEXT REFERENCES teams(id), provider TEXT NOT NULL, model TEXT NOT NULL,
          effort TEXT NOT NULL, workspacePath TEXT NOT NULL, avatarColor TEXT NOT NULL,
          statusNote TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT
        );
        INSERT INTO agents_next (id, displayName, role, teamId, provider, model, effort, workspacePath,
          avatarColor, statusNote, createdAt, updatedAt, deletedAt)
          SELECT id, displayName, role, CASE WHEN role = 'president' THEN NULL ELSE teamId END,
            provider, model, effort, workspacePath, avatarColor, statusNote, createdAt, updatedAt,
            deletedAt FROM agents;
        DROP TABLE agents;
        ALTER TABLE agents_next RENAME TO agents;
        DELETE FROM teams WHERE kind = 'executive'
          AND NOT EXISTS (SELECT 1 FROM agents WHERE agents.teamId = teams.id);
      `);
      })
      .immediate();
  } finally {
    sql.exec('PRAGMA foreign_keys = ON');
  }
};

const addColumn = (sql: Database, table: string, column: string, type: string) => {
  const columns = sql.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all();
  if (!columns.some(({ name }) => name === column)) {
    sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
};

/**
 * The record of how requests ended. Requests finished before it existed count once, as they
 * stand now; creating and filling it is one step, so an interrupted upgrade leaves neither.
 */
const createTaskCompletions = (sql: Database) => {
  sql
    .transaction(() => {
      const exists = sql
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'task_completions'",
        )
        .get();
      if (exists) return;
      sql.exec(`
      CREATE TABLE task_completions (
        id INTEGER PRIMARY KEY, taskId TEXT NOT NULL REFERENCES tasks(id), agentId TEXT NOT NULL,
        status TEXT NOT NULL, completedAt TEXT NOT NULL
      );
      CREATE INDEX task_completions_agent ON task_completions(agentId, completedAt);
      INSERT INTO task_completions (taskId, agentId, status, completedAt)
        SELECT id, agentId, status, completedAt FROM tasks
        WHERE completedAt IS NOT NULL AND status IN ('succeeded', 'failed', 'cancelled');
    `);
    })
    .immediate();
};

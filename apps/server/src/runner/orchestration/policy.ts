import { MAX_DELEGATIONS } from '@agents-office-app/domain';
import type { Task } from '@agents-office-app/domain';
import type { OfficeDb } from '../../db/open-db.ts';

/** Runs of one task that may hand out work or ask for another run. */
export const MAX_ROUNDS = 3;
export { MAX_DELEGATIONS };
/** President → department head → staff. */
const MAX_DEPTH = 2;

const depthOf = (db: OfficeDb, task: Task): number =>
  task.parentTaskId ? 1 + depthOf(db, db.requireTask(task.parentTaskId)) : 0;

export const canDelegate = (db: OfficeDb, task: Task): boolean =>
  task.provider !== 'demo' && db.getRounds(task.id) < MAX_ROUNDS && depthOf(db, task) < MAX_DEPTH;

/** Settings change only on a request the user gave the president directly. */
export const canManageOffice = (db: OfficeDb, task: Task): boolean =>
  !task.parentTaskId &&
  task.provider !== 'demo' &&
  db.requireAgent(task.agentId).role === 'president';

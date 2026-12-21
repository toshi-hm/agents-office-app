import type {
  ApprovalDecision,
  DelegationPlanItem,
  Execution,
  LogStream,
  OfficeSseEvent,
} from '@agents-office-app/domain';
import type { OfficeDb } from '../db/open-db.ts';

export type ApprovalResolution = Readonly<{
  decision: ApprovalDecision;
  delegations?: readonly DelegationPlanItem[];
}>;

export type Child = ReturnType<typeof Bun.spawn<'ignore', 'pipe', 'pipe'>>;
export type Run = {
  execution: Execution;
  abort: AbortController;
  child?: Child;
  stopChild?: Promise<void>;
  done: Promise<void>;
  resolveApproval?: (resolution: ApprovalResolution) => void;
};

export type RunContext = {
  db: OfficeDb;
  publish: (event: OfficeSseEvent) => void;
  changed: () => void;
  log: (execution: Execution, stream: LogStream, text: string) => void;
};

export type ExecutionResult = {
  status: 'succeeded' | 'failed' | 'cancelled';
  summary: string | null;
  exitCode: number | null;
  /** The final answer in full; `summary` is only its end. */
  answer?: string;
  /** What a failed CLI said about the failure. */
  error?: string;
};

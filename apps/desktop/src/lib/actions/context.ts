import type { PushToast } from '../../hooks/useToasts.ts';
import type { RunAction } from '../../hooks/useActionRunner.ts';
import type { ApiClient } from '../api/http-client.ts';
import type { OfficeStore } from '../api/office-store.ts';
import type { TauriBridge } from '../tauri/types.ts';

/** What the factories of user actions need. */
export type ActionContext = Readonly<{
  api: ApiClient;
  store: OfficeStore;
  bridge: TauriBridge;
  run: RunAction;
  push: PushToast;
  visitDesk: (agentId: string) => void;
  /** Opens a request's conversation by id, even before the snapshot has it. */
  showTask: (agentId: string, taskId: string) => void;
  /** Changes whenever the user navigates; compare before and after awaiting to respect it. */
  navigationMark: () => number;
  select: (agentId: string | null) => void;
}>;

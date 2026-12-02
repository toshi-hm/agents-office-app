import type { TauriBridge } from '../../domain/ports/desktop-bridge.ts';
import type { OfficeRepository, OfficeStore } from '../../domain/ports/office-repository.ts';
import type { PushToast } from '../../domain/shell/toast.ts';

export type RunAction = (key: string, action: () => Promise<void>) => Promise<boolean>;

/** Dependencies injected into application use case factories. */
export type ActionContext = Readonly<{
  api: OfficeRepository;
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

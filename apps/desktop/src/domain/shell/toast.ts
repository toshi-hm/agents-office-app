export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export type Toast = Readonly<{
  id: number;
  tone: ToastTone;
  title: string;
  body?: string | undefined;
  /** Selecting the toast focuses this agent. */
  agentId?: string | undefined;
}>;

export type ToastInput = Omit<Toast, 'id'>;
export type PushToast = (toast: ToastInput) => void;

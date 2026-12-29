export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export type Toast = Readonly<{
  id: number;
  tone: ToastTone;
  title: string;
  body?: string | undefined;
  /** Selecting the toast focuses this agent. */
  agentId?: string | undefined;
  /** Selecting the toast opens this request's conversation instead. */
  taskId?: string | undefined;
}>;

export type ToastInput = Omit<Toast, 'id'>;
export type PushToast = (toast: ToastInput) => void;

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select, textarea, [tabindex="0"]';

type TabEvent = Readonly<{ key: string; shiftKey: boolean; preventDefault: () => void }>;

/** Wraps Tab and Shift+Tab around the focusable controls inside `container`. */
export const trapTabFocus = (event: TabEvent, container: HTMLElement | null): void => {
  if (event.key !== 'Tab') return;
  const items = [...(container?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
  const first = items[0];
  const last = items.at(-1);
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === container)) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first?.focus();
  }
};

export const isTextField = (target: EventTarget | null): target is HTMLElement =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

/** Any control where a plain key press types or picks something. */
export const isEditable = (target: EventTarget | null): boolean =>
  isTextField(target) ||
  target instanceof HTMLSelectElement ||
  (target instanceof HTMLElement && target.isContentEditable);

/** Whether the sidebar is on screen; narrow windows hide it. */
export const isSidebarVisible = (): boolean => {
  const sidebar = document.querySelector<HTMLElement>('.sidebar');
  return sidebar !== null && sidebar.getClientRects().length > 0;
};

/** Brings the task list's search box up once the list has rendered. */
export const focusTaskSearch = (): void => {
  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>('.task-search input');
    input?.focus();
    input?.select();
  });
};

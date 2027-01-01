import { vi } from 'bun:test';
import { act, createElement } from 'react';
import type { ComponentProps } from 'react';
import { App } from './App.tsx';

type Backend = Readonly<Record<string, (body: unknown) => unknown>>;

const DEFAULT_BACKEND: Backend = {
  'GET /api/voice': () => ({
    voice: { state: 'ready', receivedBytes: 0, totalBytes: 0, error: null },
  }),
};

/** The live stream: it opens and then stays silent, unless a test pushes an event. */
class QuietEventSource {
  static latest: QuietEventSource | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor() {
    QuietEventSource.latest = this;
    queueMicrotask(() => this.onopen?.());
  }
  addEventListener() {}
  close() {}
}

/**
 * A copy of react-dom that knows this window. Test files share one module registry, and react-dom
 * looks for a DOM only while it loads, so a copy loaded by a file without one misses typed input.
 */
const loadReactDom = (): typeof import('react-dom/client') => {
  const forget = () => {
    for (const path of Object.keys(require.cache)) {
      if (/\/react-dom\/(?:cjs\/react-dom-)?client\b/.test(path)) delete require.cache[path];
    }
  };
  forget();
  const own = require('react-dom/client');
  // Nor should a later file get this one.
  forget();
  return own;
};

/** Sets a value the way typing does: React ignores one set through the element's own property. */
const setValue = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new InputEvent('input', { bubbles: true }));
};

/**
 * Mounts the real App on a scripted backend (`'POST /api/tasks': (body) => reply`), so a test can
 * click and type. A reply may be a promise, to look at the screen while a request is on its way.
 * The test file needs a `// @vitest-environment happy-dom` comment, and `unmount` after each test.
 */
export const mountApp = async (backend: Backend, props: ComponentProps<typeof App> = {}) => {
  const requests: { route: string; body: unknown }[] = [];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('EventSource', QuietEventSource);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url);
    const route = `${init?.method} ${pathname}`;
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    requests.push({ route, body });
    if (pathname.endsWith('/logs')) return Response.json({ logs: [] });
    const reply = backend[route] ?? DEFAULT_BACKEND[route];
    if (!reply) return Response.json({ error: `no reply for ${route}` }, { status: 404 });
    const result = await reply(body);
    return result instanceof Response ? result : Response.json(result);
  });
  const { createRoot } = loadReactDom();

  /** Does one thing, then lets every reply that is ready arrive. No clock is involved. */
  const step = (action: () => void) =>
    act(async () => {
      action();
      await new Promise((resolve) => setImmediate(resolve));
    });

  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await step(() => root.render(createElement(App, props)));

  /** The one match the user can see; hidden tab panels stay mounted. */
  const only = <T extends Element>(what: string, found: Iterable<T>): T => {
    const visible = [...found].filter((element) => !element.closest('[hidden]'));
    if (visible.length !== 1) throw new Error(`${what}: ${visible.length} on screen, expected 1`);
    return visible[0]!;
  };
  const field = (label: string) =>
    only(
      label,
      [
        ...container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'),
      ].filter(
        (element) =>
          element.getAttribute('aria-label') === label ||
          [...(element.labels ?? [])].some(
            (item) =>
              (item.querySelector('span')?.textContent ?? item.textContent)?.trim() === label,
          ),
      ),
    );

  return {
    requests,
    step,
    field,
    /** Everything on screen as text, hidden tab panels included. */
    text: () => container.textContent ?? '',
    /** Clicks the button with this label or text, looking only inside `within`. */
    click: async (name: string, within = '.app') => {
      const button = only(
        name,
        [...container.querySelectorAll<HTMLButtonElement>(`${within} button`)].filter((element) =>
          (element.getAttribute('aria-label') ?? element.textContent ?? '').includes(name),
        ),
      );
      if (button.disabled) throw new Error(`${name}: disabled`);
      await step(() => button.click());
    },
    /** Types at the end, one key at a time. A field that takes no input stays as it is. */
    type: async (label: string, text: string) => {
      for (const key of text) {
        const target = field(label);
        if (target.disabled || target.readOnly) return;
        await step(() => setValue(target, target.value + key));
      }
    },
    /** Delivers an event on the live stream. */
    push: (event: unknown) =>
      step(() => QuietEventSource.latest?.onmessage?.({ data: JSON.stringify(event) })),
    unmount: async () => {
      await step(() => root.unmount());
      container.remove();
      localStorage.clear();
      vi.unstubAllGlobals();
    },
  };
};

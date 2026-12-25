import { describe, expect, test } from 'bun:test';
import type { Agent } from '@agents-office-app/domain';
import { createAgentForm } from '../../domain/agent/agent-form.ts';
import { agent, TEAMS } from '../../test-fixtures.ts';
import { createDialogUseCases, type DialogSubmitContext } from './dialog-use-cases.ts';

describe('submitAgent', () => {
  test('trying again after the picture failed adds no second agent (#189)', async () => {
    const calls: string[] = [];
    const toasts: string[] = [];
    let online = false;
    const { submitAgent } = createDialogUseCases({
      api: {
        createAgent: async () => (calls.push('create'), agent('new', { displayName: '新人' })),
        updateAgent: async (id: string) => (calls.push(`update:${id}`), agent(id)),
        setAgentAvatar: async (id: string) => {
          if (!online) throw new Error('切断');
          calls.push(`avatar:${id}`);
        },
      },
      store: { refresh: async () => {} },
      push: ({ title }: { title: string }) => toasts.push(title),
      select: () => {},
      visitDesk: () => {},
      close: () => {},
    } as unknown as DialogSubmitContext);
    const form = {
      ...createAgentForm(undefined, TEAMS),
      displayName: '新人',
      avatar: { kind: 'set' as const, image: new Blob(['x']) },
    };
    const created: { current: Agent | null } = { current: null };

    await expect(submitAgent(undefined, form, created)).rejects.toThrow('切断');
    online = true;
    await submitAgent(undefined, form, created);

    expect(calls).toEqual(['create', 'update:new', 'avatar:new']);
    expect(toasts).toEqual(['社員を追加しました']);
  });
});

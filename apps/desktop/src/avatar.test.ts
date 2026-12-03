import { describe, expect, test } from 'bun:test';
import { centreSquare } from './domain/avatar/crop-avatar.ts';
import { createAvatarSource } from './infrastructure/avatar/avatar-cache.ts';

describe('createAvatarSource', () => {
  test('fetches each version once and releases the URL a newer picture replaces', async () => {
    const fetched: string[] = [];
    const revoked: string[] = [];
    let counter = 0;
    const source = createAvatarSource(
      async (agentId) => {
        fetched.push(agentId);
        return new Blob(['x']);
      },
      () => `blob:${++counter}`,
      (url) => revoked.push(url),
    );

    expect(await source('a1', 'v1')).toBe('blob:1');
    expect(await source('a1', 'v1')).toBe('blob:1');
    expect(fetched).toEqual(['a1']);

    expect(await source('a1', 'v2')).toBe('blob:2');
    await Promise.resolve();
    expect(revoked).toEqual(['blob:1']);
  });

  test('falls back to no picture when loading fails', async () => {
    const source = createAvatarSource(async () => {
      throw new Error('404');
    });
    expect(await source('a1', 'v1')).toBeNull();
  });

  test('asks again after a failure, but not after a success', async () => {
    let calls = 0;
    const source = createAvatarSource(
      async () => {
        calls++;
        if (calls === 1) throw new Error('offline');
        return new Blob(['x']);
      },
      () => 'blob:ok',
    );
    expect(await source('a1', 'v1')).toBeNull();
    expect(await source('a1', 'v1')).toBe('blob:ok');
    expect(await source('a1', 'v1')).toBe('blob:ok');
    expect(calls).toBe(2);
  });
});

describe('centreSquare', () => {
  test('crops the middle of wide and tall pictures', () => {
    expect(centreSquare(400, 200)).toEqual({ x: 100, y: 0, side: 200 });
    expect(centreSquare(200, 500)).toEqual({ x: 0, y: 150, side: 200 });
  });
});

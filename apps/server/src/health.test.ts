import { describe, expect, test } from 'bun:test';
import { version } from '../../../package.json';
import { health } from './http/routes/health.ts';

describe('GET /api/health (#137)', () => {
  test('reports the app version from the root package.json', async () => {
    const response = health((value, status) => Response.json(value, { status: status ?? 200 }));
    const body = (await response.json()) as { ok: boolean; version: string; pid: number };
    expect(body.ok).toBe(true);
    expect(body.version).toBe(version);
    expect(body.version).not.toBe('0.1.0');
    expect(body.pid).toBe(process.pid);
  });
});

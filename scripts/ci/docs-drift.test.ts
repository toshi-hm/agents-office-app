import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { HTTP_ROUTES } from '../../apps/server/src/http/handle-request.ts';
import { OFFICE_ACTION_TYPES } from '../../apps/server/src/runner/orchestration/office-actions.ts';

const readDoc = (name: string) =>
  readFileSync(new URL(`../../docs/architecture/${name}.md`, import.meta.url), 'utf8');

const section = (markdown: string, heading: string): string => {
  const lines = markdown.split(/\r?\n/);
  const start = lines.indexOf(heading);
  if (start === -1) throw new Error(`Missing docs section: ${heading}`);
  const level = heading.match(/^#+/)![0].length;
  const end = lines.findIndex(
    (line, index) => index > start && new RegExp(`^#{1,${level}} `).test(line),
  );
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n');
};

const officeActions = (markdown: string): string[] =>
  Array.from(
    section(markdown, '### Office operations').matchAll(/^\|\s*`([^`]+)`\s*\|/gm),
    (match) => match[1]!,
  );

const endpoints = (markdown: string): string[] =>
  Array.from(
    section(markdown, '### Endpoints').matchAll(/^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|/gm),
    (match) => `${match[1]} ${match[2]}`,
  );

const assertNoDrift = (implemented: readonly string[], documented: readonly string[]) => {
  const missing = implemented.filter((item) => !documented.includes(item)).sort();
  const extra = documented.filter((item) => !implemented.includes(item)).sort();
  if (missing.length || extra.length) {
    throw new Error(
      `docs に足りない項目: ${missing.join(', ') || '(none)'}\n実装に無い項目: ${extra.join(', ') || '(none)'}`,
    );
  }
};

describe('implementation / architecture docs drift', () => {
  test('office operations match the constants used by applyOfficeActions', () => {
    assertNoDrift(Object.values(OFFICE_ACTION_TYPES), officeActions(readDoc('orchestration')));
  });

  test('HTTP dispatch table matches the endpoint table', () => {
    assertNoDrift(Object.keys(HTTP_ROUTES), endpoints(readDoc('api-contract')));
  });

  test('reports both missing docs and nonexistent implementation, ignoring order', () => {
    expect(() => assertNoDrift(['GET /api/new'], ['POST /api/old'])).toThrow(
      'docs に足りない項目: GET /api/new\n実装に無い項目: POST /api/old',
    );
    expect(() => assertNoDrift(['b', 'a'], ['a', 'b'])).not.toThrow();
    expect(() => assertNoDrift(['new'], [])).toThrow('docs に足りない項目: new');
    expect(() => assertNoDrift([], ['old'])).toThrow('実装に無い項目: old');
  });

  test('reads only the designated tables with CRLF, spacing and extra columns', () => {
    expect(
      officeActions(
        '### Office operations\r\n| `create_team` | description |\r\n## Other\r\n| `ignored` |',
      ),
    ).toEqual(['create_team']);
    expect(
      endpoints(
        '### Endpoints\n| `POST`  |  `/api/tasks/:id/changes` | Yes | `GET` |\n## IPC\n| `GET` | `/ignored` |',
      ),
    ).toEqual(['POST /api/tasks/:id/changes']);
    expect(() => endpoints('### Renamed')).toThrow('Missing docs section: ### Endpoints');
    expect(() => assertNoDrift(['GET /api/health'], endpoints('### Endpoints\n'))).toThrow(
      'GET /api/health',
    );
  });
});

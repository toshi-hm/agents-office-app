import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const SRC_ROOT = resolve(import.meta.dir);

const listTsFiles = (dir: string): string[] => {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...listTsFiles(full));
    else if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      results.push(full);
    }
  }
  return results.sort();
};

const transpiler = new Bun.Transpiler({ loader: 'tsx' });

/**
 * Blanks out comments, keeping every other character in place, and lists where string literals
 * are, so that a text search for import types can tell code from text. It is not a TSX tokenizer
 * (`//` in JSX text counts as a comment), so it only narrows that search and never feeds the parser.
 */
const maskComments = (content: string): { code: string; strings: Array<[number, number]> } => {
  const out = content.split('');
  const strings: Array<[number, number]> = [];
  let i = 0;
  while (i < content.length) {
    const char = content[i]!;
    const next = content[i + 1];
    if (char === '/' && next === '/') {
      while (i < content.length && content[i] !== '\n') out[i++] = ' ';
    } else if (char === '/' && next === '*') {
      const close = content.indexOf('*/', i + 2);
      const stop = close === -1 ? content.length : close + 2;
      for (; i < stop; i++) if (out[i] !== '\n') out[i] = ' ';
    } else if (char === "'" || char === '"' || char === '`') {
      const start = i++;
      while (i < content.length && content[i] !== char) i += content[i] === '\\' ? 2 : 1;
      strings.push([start, ++i]);
    } else {
      i++;
    }
  }
  return { code: out.join(''), strings };
};

/** `import('…')` in a type position (`type Api = import('./api.ts').Api`), which the parser erases. */
const importTypes = (content: string): string[] => {
  const { code, strings } = maskComments(content);
  const inString = (at: number) => strings.some(([from, to]) => at > from && at < to);
  return [...code.matchAll(/\bimport\s*\(\s*['"`]([^'"`]+)['"`]/g)]
    .filter((match) => !inString(match.index))
    .flatMap((match) => match[1] ?? []);
};

/**
 * Bun's parser skips imports inside comments and strings and reads every form of import (side
 * effect, dynamic with options, re-export). It drops type-only imports, which still count as a
 * dependency here, so the `type` markers are taken off first; inside comments or strings that
 * change is harmless, as the parser skips them anyway. Import types are found separately.
 */
const extractImports = (content: string): string[] => {
  // The source goes to the parser as written (JSX text such as a URL stays intact); the rewrites
  // allow block comments between the keywords, as in `import /* note */ type { A }`.
  // (TypeScript 7 has no JavaScript API, so its own parser cannot be used here.)
  const typesAsValues = content
    .replace(/\b(import|export)((?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)+)type\b((?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*)(?=[{*])/g, '$1$2$3')
    .replace(/\bimport((?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)+)type((?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)+)(?=[A-Za-z_$][\w$]*(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*(?:,|from\b))/g, 'import$1$2')
    // `{ type X }` marks X as a type; `{ type as alias }` imports a value named `type`.
    .replace(/([{,](?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*)type((?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)+)(?!as\b)(?=[A-Za-z_$])/g, '$1$2');
  // Bun adds the JSX runtime to files with JSX; those count only when the source names them.
  const synthetic = (path: string) =>
    /^react(?:\/jsx-(?:dev-)?runtime)?$/.test(path) && !['\'', '"', '`'].some((q) => content.includes(q + path + q));
  const parsed = transpiler.scanImports(typesAsValues).map((entry) => entry.path).filter((path) => !synthetic(path));
  return [...new Set([...parsed, ...importTypes(content)])];
};

/**
 * A relative import as the folder path it reaches under src, with slashes on both ends, so that a
 * directory import (`../../application`, resolved by its index.ts) matches `/application/` too.
 * Package imports stay as written.
 */
const resolveTarget = (file: string, spec: string): string =>
  spec.startsWith('.') ? `/${relative(SRC_ROOT, resolve(dirname(file), spec))}/` : spec;

/**
 * `any` in a type position: after a colon or `as`, as a type argument, or as a whole type alias.
 * The word must end the type (`;`, `,`, `)`, `>`, `[`, `|`, `&`, `=`, `}` or the line), so JSX
 * text such as `<p>Result: any</p>` does not count. Comments are blanked first.
 */
const hasExplicitAny = (content: string): boolean => {
  const code = maskComments(content).code;
  const end = '(?=\\s*(?:[;,)>\\[|&=}]|$))';
  return [
    new RegExp(`:\\s*any\\b${end}`, 'm'),
    new RegExp(`\\bas\\s+any\\b${end}`, 'm'),
    /<\s*any\s*[,>]/,
    new RegExp(`\\btype\\s+[A-Za-z_$][\\w$]*(?:<[^>]*>)?\\s*=\\s*any\\b${end}`, 'm'),
  ].some((pattern) => pattern.test(code));
};

const checkForbiddenImports = (dir: string, forbidden: readonly RegExp[]): string[] => {
  const violations: string[] = [];
  for (const file of listTsFiles(dir)) {
    const content = readFileSync(file, 'utf8');
    const rel = relative(SRC_ROOT, file);
    for (const spec of extractImports(content)) {
      const target = resolveTarget(file, spec);
      if (forbidden.some((rule) => rule.test(target))) {
        violations.push(`${rel} -> ${spec}`);
      }
    }
  }
  return violations;
};

describe('import targets', () => {
  test('a directory import is checked by the folder it reaches', () => {
    const atom = join(SRC_ROOT, 'components/atoms/Example.tsx');
    expect(resolveTarget(atom, '../../application')).toBe('/application/');
    expect(resolveTarget(atom, '../../application/hooks')).toBe('/application/hooks/');
    expect(resolveTarget(atom, './Avatar.tsx')).toBe('/components/atoms/Avatar.tsx/');
    expect(resolveTarget(atom, 'react')).toBe('react');
    expect(/\/application\//.test(resolveTarget(atom, '../../application'))).toBe(true);
    // A store is matched by its folder, not by a name that happens to contain "store".
    expect(/\/store\//.test(resolveTarget(atom, './RestoreButton.tsx'))).toBe(false);
    expect(/\/store\//.test(resolveTarget(atom, '../../application/store'))).toBe(true);
  });
});

describe('explicit any', () => {
  test('counts any as a type, not as text in JSX', () => {
    expect(hasExplicitAny('const a = (value: any) => value;')).toBe(true);
    expect(hasExplicitAny('const b = data as any;')).toBe(true);
    expect(hasExplicitAny('const c = new Map<any, string>();')).toBe(true);
    expect(hasExplicitAny('type Result = any;')).toBe(true);
    expect(hasExplicitAny('const list: any[] = [];')).toBe(true);
    expect(hasExplicitAny('export const R = () => <p>Result: any</p>;')).toBe(false);
    expect(hasExplicitAny('// value: any;')).toBe(false);
  });
});

describe('import scanner', () => {
  test('finds side-effect, named and dynamic imports in any order', () => {
    const source = [
      "import '../../infrastructure/polyfill.ts';",
      "import { Avatar } from './Avatar.tsx';",
      "import type {",
      "  Agent,",
      "} from '@agents-office-app/domain';",
      "export * from './index.ts';",
      "const lazy = () => import('../organisms/Heavy.tsx', { with: { type: 'json' } });",
      "import { type Port, helper } from '../../application/ports.ts';",
      "export type { Shape } from '../templates/shape.ts';",
      "import type Default from '../../infrastructure/default.ts';",
      "export type Local = { type: 'x' };",
      "type Api = import('../../infrastructure/api/index.ts').OfficeApi;",
      "type Spaced = import ('../../infrastructure/spaced.ts').Spaced;",
    ].join('\n');
    expect(extractImports(source).sort()).toEqual([
      '../../application/ports.ts',
      '../../infrastructure/api/index.ts',
      '../../infrastructure/default.ts',
      '../../infrastructure/polyfill.ts',
      '../../infrastructure/spaced.ts',
      '../organisms/Heavy.tsx',
      '../templates/shape.ts',
      './Avatar.tsx',
      './index.ts',
      '@agents-office-app/domain',
    ]);
  });

  test('ignores imports that are commented out or inside strings', () => {
    const source = [
      "// import { Store } from '../../application/store/index.ts';",
      "/* import '../../infrastructure/legacy.ts'; */",
      "const example = \"import x from '../pages/Fake.tsx'\";",
      "// type Old = import('../../infrastructure/old.ts').Old;",
      "const text = \"import('../../infrastructure/text.ts')\";",
      "import { Avatar } from './Avatar.tsx';",
    ].join('\n');
    expect(extractImports(source)).toEqual(['./Avatar.tsx']);
  });

  test('reads a dynamic import written with backticks', () => {
    expect(extractImports("const load = () => import(`../../application/store/index.ts`);")).toEqual([
      '../../application/store/index.ts',
    ]);
  });

  test('keeps JSX text intact, even with // in it', () => {
    const source = [
      "import { Avatar } from './Avatar.tsx';",
      'export const Link = () => <p>See https://example.com for more</p>;',
      "import type { Agent } from '../../infrastructure/api.ts';",
    ].join('\n');
    expect(extractImports(source).sort()).toEqual(['../../infrastructure/api.ts', './Avatar.tsx']);
  });

  test('reads a type import with a comment inside, and a value named type', () => {
    const source = [
      "import /* only types */ type { Agent } from '../../infrastructure/api.ts';",
      "import { type as kind } from './kinds.ts';",
      "import { helper, type /* the port */ Port } from '../../application/ports.ts';",
      "import { /* only */ type Other } from '../../application/other.ts';",
      "import type /* port */ OfficeStore from '../../application/store/index.ts';",
      "import // a note",
      "  type { Lined } from '../../application/lined.ts';",
      "import {",
      "  type // the port",
      "    Named,",
      "} from '../../application/named.ts';",
    ].join('\n');
    expect(extractImports(source).sort()).toEqual([
      '../../application/lined.ts',
      '../../application/named.ts',
      '../../application/other.ts',
      '../../application/ports.ts',
      '../../application/store/index.ts',
      '../../infrastructure/api.ts',
      './kinds.ts',
    ]);
  });
});

describe('Atomic Design & DDD architecture boundaries', () => {
  test('Atoms never import stores, hooks, application, infrastructure, or upper UI layers', () => {
    const atomsDir = join(SRC_ROOT, 'components/atoms');
    const violations = checkForbiddenImports(atomsDir, [
      /\/application\//,
      /\/infrastructure\//,
      /\/molecules\//,
      /\/organisms\//,
      /\/templates\//,
      /\/pages\//,
      /\/store\//,
      /office-actions/,
    ]);
    expect(violations).toEqual([]);

    for (const file of listTsFiles(atomsDir)) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toMatch(/\b(?:useContext|createContext|useSyncExternalStore)\b/);
    }
  });

  test('Molecules never import stores, hooks, application, infrastructure, OfficeActions, or upper UI layers', () => {
    const moleculesDir = join(SRC_ROOT, 'components/molecules');
    const violations = checkForbiddenImports(moleculesDir, [
      /\/application\//,
      /\/infrastructure\//,
      /\/organisms\//,
      /\/templates\//,
      /\/pages\//,
      /\/store\//,
      /office-actions/,
    ]);
    expect(violations).toEqual([]);

    for (const file of listTsFiles(moleculesDir)) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toMatch(/\b(?:useContext|createContext|useSyncExternalStore)\b/);
    }
  });

  test('Templates stay pure layout shells without application, store, or page dependencies', () => {
    const templatesDir = join(SRC_ROOT, 'components/templates');
    const violations = checkForbiddenImports(templatesDir, [
      /\/application\//,
      /\/infrastructure\//,
      /\/pages\//,
      /\/store\//,
      /office-actions/,
    ]);
    expect(violations).toEqual([]);
  });

  test('Domain layer stays pure without React, application, infrastructure, or presentation dependencies', () => {
    const domainDir = join(SRC_ROOT, 'domain');
    const violations = checkForbiddenImports(domainDir, [
      /^react(?:\/|$)/,
      /^react-dom(?:\/|$)/,
      /\/application\//,
      /\/infrastructure\//,
      /\/components\//,
    ]);
    expect(violations).toEqual([]);
  });

  test('Application layer never depends on presentation components', () => {
    const appDir = join(SRC_ROOT, 'application');
    const violations = checkForbiddenImports(appDir, [/\/components\//]);
    expect(violations).toEqual([]);
  });

  test('Production frontend files use arrow functions and avoid explicit any', () => {
    const dirs = ['domain', 'application', 'infrastructure', 'components'];
    const files = [
      ...dirs.flatMap((dir) => listTsFiles(join(SRC_ROOT, dir))),
      join(SRC_ROOT, 'App.tsx'),
      join(SRC_ROOT, 'main.tsx'),
    ];
    const functionDecls: string[] = [];
    const anyUsages: string[] = [];
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const rel = relative(SRC_ROOT, file);
      if (/^\s*(?:export\s+)?(?:async\s+)?function\b/m.test(content)) {
        functionDecls.push(rel);
      }
      if (hasExplicitAny(content)) {
        anyUsages.push(rel);
      }
    }
    expect(functionDecls).toEqual([]);
    expect(anyUsages).toEqual([]);
  });
});

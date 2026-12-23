import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseAst } from 'rolldown/parseAst';

const SRC_ROOT = resolve(import.meta.dir);
const REPO_ROOT = resolve(SRC_ROOT, '../../..');
const IGNORED_DIRS = new Set(['node_modules', 'dist']);

/**
 * Repo-relative paths allowed to keep the `function` keyword (add a reason comment per entry).
 * Only for cases where an arrow function cannot be used (`this`, `arguments`, `new`, `function*`).
 */
const FUNCTION_KEYWORD_ALLOWLIST = new Set<string>([]);

const listTsFiles = (dir: string): string[] => {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...listTsFiles(full));
    else if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      results.push(full);
    }
  }
  return results.sort();
};

/** Every TS/TSX source root covered by the repository-wide `function` keyword rule. */
const listRepoSourceRoots = (): string[] => {
  const roots: string[] = [];
  for (const group of ['apps', 'packages']) {
    const groupDir = join(REPO_ROOT, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const srcDir = join(groupDir, entry.name, 'src');
      if (existsSync(srcDir)) roots.push(srcDir);
    }
  }
  const scriptsDir = join(REPO_ROOT, 'scripts');
  if (existsSync(scriptsDir)) roots.push(scriptsDir);
  return roots.sort();
};

type Node = { type?: unknown; [key: string]: unknown };

/** Walks every node of a syntax tree. */
const visit = (node: unknown, seen: (node: Node) => void): void => {
  if (Array.isArray(node)) {
    for (const child of node) visit(child, seen);
  } else if (node && typeof node === 'object') {
    if (typeof (node as Node).type === 'string') seen(node as Node);
    for (const child of Object.values(node)) visit(child, seen);
  }
};

/** The module a source node names: a string literal, or a template literal with no `${}`. */
const moduleName = (source: unknown): string | null => {
  if (!source || typeof source !== 'object') return null;
  const node = source as Node;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (
    node.type === 'TemplateLiteral' &&
    Array.isArray(node.expressions) &&
    node.expressions.length === 0
  ) {
    const [quasi] = node.quasis as { value: { cooked: string | null } }[];
    return quasi?.value.cooked ?? null;
  }
  return null;
};

const MODULE_NODES = new Set([
  'ImportDeclaration', // includes `import type`
  'ExportNamedDeclaration',
  'ExportAllDeclaration',
  'ImportExpression', // `import('…')`
  'TSImportType', // `type A = import('…').A`
]);

/**
 * State updaters that read `currentTarget`. React runs an updater later, when it has already
 * cleared `currentTarget`, so the read throws and takes the whole app down (#69 and again later).
 */
const updatersReadingCurrentTarget = (content: string): number => {
  let found = 0;
  visit(parse(content), (node) => {
    if (node.type !== 'CallExpression') return;
    const callee = node.callee as { type: string; name?: string };
    if (callee.type !== 'Identifier' || !/^set[A-Z]/.test(callee.name ?? '')) return;
    for (const argument of node.arguments as Node[]) {
      if (argument.type !== 'ArrowFunctionExpression') continue;
      visit(argument.body, (inner) => {
        const property = inner.property as { name?: string } | undefined;
        if (inner.type === 'MemberExpression' && property?.name === 'currentTarget') found += 1;
      });
    }
  });
  return found;
};

/**
 * Every module a file depends on, read from its TSX syntax tree (rolldown's parser, the one Vite
 * builds with): imports of values and of types, re-exports, dynamic imports and import types.
 * Comments, strings and JSX text are not code, so nothing in them counts.
 */
const parse = (content: string, file = 'file.tsx') =>
  parseAst(content, { lang: file.endsWith('.ts') ? 'ts' : 'tsx' }, file);

const extractImports = (content: string, file?: string): string[] => {
  const found: string[] = [];
  visit(parse(content, file), (node) => {
    if (MODULE_NODES.has(node.type as string)) {
      const name = moduleName(node.source);
      if (name) found.push(name);
    }
  });
  return [...new Set(found)];
};

/** `any` written as a type anywhere in the file. */
const hasExplicitAny = (content: string, file?: string): boolean => {
  let found = false;
  visit(parse(content, file), (node) => {
    if (node.type === 'TSAnyKeyword') found = true;
  });
  return found;
};

/**
 * A relative import as the folder path it reaches under src, with slashes on both ends, so that a
 * directory import (`../../application`, resolved by its index.ts) matches `/application/` too.
 * Package imports stay as written.
 */
const resolveTarget = (file: string, spec: string): string =>
  spec.startsWith('.') ? `/${relative(SRC_ROOT, resolve(dirname(file), spec))}/` : spec;

/**
 * A `function` declaration or expression (generators included); arrow functions are the rule.
 * ESTree also writes a method body (`constructor() {}`, `get x() {}`) as a FunctionExpression,
 * which has no `function` keyword, so those are left out.
 */
const usesFunctionKeyword = (content: string, file?: string): boolean => {
  let found = false;
  const methodBodies = new Set<unknown>();
  // Parents are visited before their children, so a method's body is known before it is reached.
  visit(parse(content, file), (node) => {
    const isMethod =
      node.type === 'MethodDefinition' ||
      node.type === 'TSAbstractMethodDefinition' ||
      (node.type === 'Property' &&
        (node.method === true || node.kind === 'get' || node.kind === 'set'));
    if (isMethod) methodBodies.add(node.value);
    if (node.type === 'FunctionDeclaration') found = true;
    if (node.type === 'FunctionExpression' && !methodBodies.has(node)) found = true;
  });
  return found;
};

const checkForbiddenImports = (dir: string, forbidden: readonly RegExp[]): string[] => {
  const violations: string[] = [];
  for (const file of listTsFiles(dir)) {
    const content = readFileSync(file, 'utf8');
    const rel = relative(SRC_ROOT, file);
    for (const spec of extractImports(content, file)) {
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
    expect(hasExplicitAny("const text = 'value: any;';")).toBe(false);
    expect(hasExplicitAny('const map: Record<string, any> = {};')).toBe(true);
  });
});

describe('function keyword', () => {
  test('finds declarations and expressions, not the word in comments or text', () => {
    expect(usesFunctionKeyword('export default function Page() { return null; }')).toBe(true);
    expect(usesFunctionKeyword('const handler = function () {};')).toBe(true);
    expect(usesFunctionKeyword('function* gen() { yield 1; }')).toBe(true);
    expect(usesFunctionKeyword('/*\nfunction old() {}\n*/\nconst a = () => 1;')).toBe(false);
    expect(usesFunctionKeyword('const text = `\nfunction is a word`;')).toBe(false);
    expect(usesFunctionKeyword('const ok = () => 1;')).toBe(false);
    expect(usesFunctionKeyword('class A { constructor() {} get x() { return 1; } run() {} }')).toBe(
      false,
    );
    expect(usesFunctionKeyword('const o = { run() {}, get x() { return 1; } };')).toBe(false);
    expect(usesFunctionKeyword('const o = { run: function () {} };')).toBe(true);
  });

  test('repository files (apps/*/src, packages/*/src, scripts) use arrow functions', () => {
    const roots = listRepoSourceRoots();
    const files = roots.flatMap((root) => listTsFiles(root));
    expect(files.length).toBeGreaterThan(0);
    const violations: string[] = [];
    for (const file of files) {
      const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
      if (FUNCTION_KEYWORD_ALLOWLIST.has(rel)) continue;
      if (usesFunctionKeyword(readFileSync(file, 'utf8'), file)) {
        violations.push(rel);
      }
    }
    expect(violations).toEqual([]);
  });
});

describe('import scanner', () => {
  test('finds side-effect, named and dynamic imports in any order', () => {
    const source = [
      "import '../../infrastructure/polyfill.ts';",
      "import { Avatar } from './Avatar.tsx';",
      'import type {',
      '  Agent,',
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
      'const example = "import x from \'../pages/Fake.tsx\'";',
      "// type Old = import('../../infrastructure/old.ts').Old;",
      'const text = "import(\'../../infrastructure/text.ts\')";',
      "import { Avatar } from './Avatar.tsx';",
    ].join('\n');
    expect(extractImports(source)).toEqual(['./Avatar.tsx']);
  });

  test('reads a dynamic import written with backticks', () => {
    expect(
      extractImports('const load = () => import(`../../application/store/index.ts`);'),
    ).toEqual(['../../application/store/index.ts']);
  });

  test('reads an import type after JSX text with an apostrophe', () => {
    const source = [
      "export const Wait = () => <p>Don't wait</p>;",
      "type Api = import('../../infrastructure/api.ts').Api;",
    ].join('\n');
    expect(extractImports(source)).toEqual(['../../infrastructure/api.ts']);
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
      'import // a note',
      "  type { Lined } from '../../application/lined.ts';",
      'import {',
      '  type // the port',
      '    Named,',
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

  test('State updaters never read event.currentTarget', () => {
    expect(
      updatersReadingCurrentTarget('setRows((rows) => edit(rows, event.currentTarget.value))'),
    ).toBe(1);
    expect(updatersReadingCurrentTarget('setTitle(event.currentTarget.value)')).toBe(0);
    const violations = listTsFiles(SRC_ROOT)
      .filter((file) => file.endsWith('.tsx'))
      .filter((file) => updatersReadingCurrentTarget(readFileSync(file, 'utf8')) > 0)
      .map((file) => relative(SRC_ROOT, file));
    expect(violations).toEqual([]);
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

  test('Production frontend files avoid explicit any', () => {
    const dirs = ['domain', 'application', 'infrastructure', 'components'];
    const files = [
      ...dirs.flatMap((dir) => listTsFiles(join(SRC_ROOT, dir))),
      join(SRC_ROOT, 'App.tsx'),
      join(SRC_ROOT, 'main.tsx'),
    ];
    const anyUsages: string[] = [];
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const rel = relative(SRC_ROOT, file);
      if (hasExplicitAny(content, file)) {
        anyUsages.push(rel);
      }
    }
    expect(anyUsages).toEqual([]);
  });
});

import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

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

/**
 * Each pattern stays within one statement: the bindings of a `from` import cannot contain a quote
 * or a semicolon, so a side-effect import before it is never swallowed into its match.
 */
const IMPORT_PATTERNS = [
  /\b(?:import|export)\s+(?:type\s+)?[^'";]*?\s+from\s+['"]([^'"]+)['"]/g,
  /\bimport\s+['"]([^'"]+)['"]/g,
  /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
];

const extractImports = (content: string): string[] =>
  IMPORT_PATTERNS.flatMap((pattern) => [...content.matchAll(pattern)].flatMap((match) => match[1] ?? []));

const checkForbiddenImports = (dir: string, forbidden: readonly RegExp[]): string[] => {
  const violations: string[] = [];
  for (const file of listTsFiles(dir)) {
    const content = readFileSync(file, 'utf8');
    const rel = relative(SRC_ROOT, file);
    for (const spec of extractImports(content)) {
      if (forbidden.some((rule) => rule.test(spec))) {
        violations.push(`${rel} -> ${spec}`);
      }
    }
  }
  return violations;
};

describe('import scanner', () => {
  test('finds side-effect, named and dynamic imports in any order', () => {
    const source = [
      "import '../../infrastructure/polyfill.ts';",
      "import { Avatar } from './Avatar.tsx';",
      "import type {",
      "  Agent,",
      "} from '@agents-office-app/domain';",
      "export * from './index.ts';",
      "const lazy = () => import('../organisms/Heavy.tsx');",
    ].join('\n');
    expect(extractImports(source).sort()).toEqual([
      '../../infrastructure/polyfill.ts',
      '../organisms/Heavy.tsx',
      './Avatar.tsx',
      './index.ts',
      '@agents-office-app/domain',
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
      /store/i,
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
      /store/i,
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
      /store/i,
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
      if (/:\s*any\b|\bas\s+any\b|<any>/.test(content)) {
        anyUsages.push(rel);
      }
    }
    expect(functionDecls).toEqual([]);
    expect(anyUsages).toEqual([]);
  });
});

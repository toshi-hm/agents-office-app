import { describe, expect, test } from 'bun:test';
import { classifyChanges } from './classify-changes.ts';

describe('classifyChanges', () => {
  test('operation and HTTP dispatch changes run the docs drift check', () => {
    for (const file of [
      'apps/server/src/http/handle-request.ts',
      'apps/server/src/runner/orchestration/office-actions.ts',
    ]) {
      expect(classifyChanges([file])).toMatchObject({ docs: true, testServer: true });
    }
  });
  test('docs-only changes only trigger docs check and skip lint/fmt/build/tests/tauri', () => {
    expect(classifyChanges(['README.md', 'docs/architecture/api-contract.md'])).toEqual({
      docs: true,
      lint: false,
      fmt: false,
      typecheck: false,
      testDomain: false,
      testServer: false,
      testUi: false,
      buildJs: false,
      tauriCheck: false,
    });
  });

  test('server TS source changes run ui tests for repo-wide architecture checks and skip domain, docs, and tauri', () => {
    expect(classifyChanges(['apps/server/src/http/cors.ts'])).toEqual({
      docs: false,
      lint: true,
      fmt: true,
      typecheck: true,
      testDomain: false,
      testServer: true,
      testUi: true,
      buildJs: true,
      tauriCheck: false,
    });
  });

  test('non-source server changes skip ui tests, domain tests, docs, and macOS tauri check', () => {
    expect(classifyChanges(['apps/server/package.json'])).toEqual({
      docs: false,
      lint: true,
      fmt: true,
      typecheck: true,
      testDomain: false,
      testServer: true,
      testUi: false,
      buildJs: true,
      tauriCheck: false,
    });
  });

  test('scripts TS changes run lint, fmt, and ui tests for repo-wide architecture checks', () => {
    expect(classifyChanges(['scripts/dev-web.ts'])).toEqual({
      docs: false,
      lint: true,
      fmt: true,
      typecheck: true,
      testDomain: false,
      testServer: false,
      testUi: true,
      buildJs: false,
      tauriCheck: false,
    });
    expect(classifyChanges(['scripts/ci/classify-changes.ts'])).toEqual({
      docs: true,
      lint: true,
      fmt: true,
      typecheck: true,
      testDomain: false,
      testServer: false,
      testUi: true,
      buildJs: false,
      tauriCheck: false,
    });
  });

  test('ui or office-scene changes skip server tests and macOS tauri check', () => {
    expect(
      classifyChanges(['apps/desktop/src/App.tsx', 'packages/office-scene/src/index.ts']),
    ).toEqual({
      docs: false,
      lint: true,
      fmt: true,
      typecheck: true,
      testDomain: false,
      testServer: false,
      testUi: true,
      buildJs: true,
      tauriCheck: false,
    });
  });

  test('domain or root config changes fan out across all JS/TS checks without macOS tauri', () => {
    const expectedJsAll = {
      docs: false,
      lint: true,
      fmt: true,
      typecheck: true,
      testDomain: true,
      testServer: true,
      testUi: true,
      buildJs: true,
      tauriCheck: false,
    };
    expect(classifyChanges(['packages/domain/src/types/agent.ts'])).toEqual(expectedJsAll);
    expect(classifyChanges(['bunfig.toml'])).toEqual(expectedJsAll);
  });

  test('src-tauri-only changes only run macOS tauri check', () => {
    expect(classifyChanges(['src-tauri/src/tray.rs', 'src-tauri/Cargo.toml'])).toEqual({
      docs: false,
      lint: false,
      fmt: false,
      typecheck: false,
      testDomain: false,
      testServer: false,
      testUi: false,
      buildJs: false,
      tauriCheck: true,
    });
  });

  test('unknown non-doc files fail-safe to JS checks without macOS tauri', () => {
    expect(classifyChanges(['packages/new-lib/src/index.ts'])).toEqual({
      docs: false,
      lint: true,
      fmt: true,
      typecheck: true,
      testDomain: true,
      testServer: true,
      testUi: true,
      buildJs: true,
      tauriCheck: false,
    });
  });

  test('workflow changes or runAll trigger every CI job', () => {
    const expectedAll = {
      docs: true,
      lint: true,
      fmt: true,
      typecheck: true,
      testDomain: true,
      testServer: true,
      testUi: true,
      buildJs: true,
      tauriCheck: true,
    };
    expect(classifyChanges(['.github/workflows/ci.yml'])).toEqual(expectedAll);
    expect(classifyChanges(['README.md'], true)).toEqual(expectedAll);
  });
});

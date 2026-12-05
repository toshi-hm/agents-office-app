import { defineConfig } from 'vite-plus';

export default defineConfig({
  fmt: {
    singleQuote: true,
    semi: true,
    trailingComma: 'all',
    printWidth: 100,
    tabWidth: 2,
    useTabs: false,
    sortPackageJson: false,
    ignorePatterns: ['**/*.md', 'dist/**', 'src-tauri/**', 'widget/**', 'bun.lock'],
  },
  lint: {
    plugins: ['eslint', 'typescript', 'unicorn', 'oxc', 'react'],
    categories: {
      correctness: 'error',
    },
    rules: {
      'typescript/no-explicit-any': 'error',
      'react/rules-of-hooks': 'error',
    },
    ignorePatterns: ['dist/**', 'src-tauri/**', 'widget/**'],
  },
});

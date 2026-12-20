import js from '@eslint/js';
import globals from 'globals';
export default [
  { ignores: ['**/dist/**', '.local/**', '**/node_modules/**'] },
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['error', { args: 'none', varsIgnorePattern: '^[A-Z]' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
];

const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const prettierConfig = require('eslint-config-prettier');

const NODE_SCRIPT_GLOBALS = { Buffer: 'readonly', __dirname: 'readonly' };
const SUN_LAB_GLOBALS = { __dirname: 'readonly', LAB: 'readonly', sunRenderer: 'readonly' };

module.exports = defineConfig([
  expoConfig,
  prettierConfig,
  {
    files: ['scripts/**/*.js'],
    languageOptions: { globals: NODE_SCRIPT_GLOBALS },
  },
  {
    files: ['sun-lab/**/*.js'],
    languageOptions: { globals: SUN_LAB_GLOBALS },
  },
  {
    ignores: ['ios/*', 'android/*', 'dist/*', 'sun-lab/dist/*', '.expo/*', 'node_modules/*'],
  },
]);

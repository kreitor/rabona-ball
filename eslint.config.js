import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['client/**/*.ts'],
    languageOptions: { globals: globals.browser },
  },
  {
    // The simulation must run anywhere (browser, Node server, tests): no rendering or DOM.
    files: ['shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['three', 'three/*'], message: 'shared/ must not depend on the renderer.' },
            { group: ['**/client', '**/client/*'], message: 'shared/ must not import from client/.' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        'window',
        'document',
        'navigator',
        'performance',
        'requestAnimationFrame',
      ],
      // Determinism: no randomness or wall-clock time inside the simulation.
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Use a seeded RNG in the sim.' },
        { object: 'Date', property: 'now', message: 'The sim must not read wall-clock time.' },
      ],
    },
  },
  prettier,
);

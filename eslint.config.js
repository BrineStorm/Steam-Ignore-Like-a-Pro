// ESLint, the bug-catching rules only (npm run lint). The extension's files are
// plain scripts sharing globals through window.ILAP, the rest is Node.
const js = require('@eslint/js');
const globals = require('globals');
const noUnsanitized = require('eslint-plugin-no-unsanitized');
// HTML built only from these escapers needs no disable comment.
const ESCAPED = { escape: { methods: ['esc', 'escapeHTML', 'Sanitizer.escapeHTML', 'window.ILAP.Sanitizer.escapeHTML'] } };

module.exports = [
    { ignores: ['dist/**', 'node_modules/**', 'docs/**', 'test-results/**', 'playwright-report/**'] },
    js.configs.recommended,
    {
        // `catch (e) {}`, fixtures a test asks for to start them, a key left out
        // by a rest.
        rules: { 'no-unused-vars': ['error', { caughtErrors: 'none', args: 'none', ignoreRestSiblings: true }] },
    },
    {
        files: ['src/**/*.js', 'ui/**/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'script',
            globals: { ...globals.browser, ...globals.webextensions },
        },
    },
    {
        // Mozilla's rule with AMO's defaults, so lint flags what AMO's validator
        // flags. The markup we keep says why where it is set.
        files: ['src/**/*.js', 'ui/**/*.js'],
        plugins: { 'no-unsanitized': noUnsanitized },
        rules: {
            'no-unsanitized/method': ['error', ESCAPED],
            'no-unsanitized/property': ['error', ESCAPED],
        },
    },
    {
        files: ['src/background.js'],
        languageOptions: { globals: { ...globals.serviceworker } },
    },
    {
        // Loaded by the page and by the Node scripts that build the AI lists.
        files: ['src/ai-disclosure.js'],
        languageOptions: { globals: { module: 'readonly' } },
    },
    {
        // Node, and the code tests hand to the page (page.evaluate, addInitScript).
        files: ['*.js', 'scripts/**/*.js', 'tests/**/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'commonjs',
            globals: { ...globals.node, ...globals.browser, ...globals.webextensions },
        },
    },
];

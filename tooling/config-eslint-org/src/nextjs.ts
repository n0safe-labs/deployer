import { defineConfig, globalIgnores } from 'eslint/config'
import nextConfigs from 'eslint-config-next'

import reactConfig, { type ReactConfig } from './react'

import type { ESLint } from 'eslint'

/**
 * The jsx-a11y rules Deployer enforces at `error`.
 *
 * `eslint-config-next` already depends on `eslint-plugin-jsx-a11y`; the plugin object is
 * taken from its flat config so this package does not add a second copy. Bun's native
 * linter implements these rules, so they run without a JavaScript plugin round-trip.
 *
 * The gate is a ratchet in two lists:
 *
 * - `JSX_A11Y_ENFORCED` is clean across the workspaces that opted in (`strictA11y`), so a
 *   new violation fails lint.
 * - `JSX_A11Y_BACKLOG` is the known violation set. It warns today and may only shrink:
 *   fix a rule's sites, move the rule to ENFORCED in the same change.
 *
 * Workspaces that have not opted in keep both lists off rather than reporting a backlog
 * nobody owns. The dashboard is the first adopter.
 */
export const JSX_A11Y_ENFORCED = [
    'alt-text',
    'anchor-has-content',
    'anchor-is-valid',
    'aria-activedescendant-has-tabindex',
    'aria-props',
    'aria-proptypes',
    'aria-role',
    'aria-unsupported-elements',
    'autocomplete-valid',
    'heading-has-content',
    'html-has-lang',
    'iframe-has-title',
    'img-redundant-alt',
    'lang',
    'media-has-caption',
    'mouse-events-have-key-events',
    'no-access-key',
    'no-aria-hidden-on-focusable',
    'no-distracting-elements',
    'no-redundant-roles',
    'role-supports-aria-props',
    'scope',
    'tabindex-no-positive',
] as const

/**
 * The frozen ceiling for {@link JSX_A11Y_BACKLOG}: the exact set of rules that may still
 * warn. It exists so the backlog cannot grow by accident — adding a rule here is a
 * deliberate review decision, not a line in a feature branch.
 *
 * The ratchet is shrink-only:
 *
 * 1. Fix every site of a rule in the workspaces that opted in (`strictA11y`).
 * 2. Run `bun run lint` in `apps/dashboard` (not a regex search: `no-autofocus` still has
 *    `autoFocus` sites, so a static search is not a lint baseline).
 * 3. With lint green, move the rule into {@link JSX_A11Y_ENFORCED}, delete it from
 *    `JSX_A11Y_BACKLOG`, and delete it here — all in one change.
 *
 * `nextjs.test.ts` asserts that `JSX_A11Y_BACKLOG` and this array are the same set, so a
 * rule cannot leave the backlog without becoming enforced, and cannot be added without a
 * human editing this ceiling. Never promote a rule just because it looks unused.
 */
export const JSX_A11Y_BACKLOG_FROZEN = [
    'click-events-have-key-events',
    'interactive-supports-focus',
    'label-has-associated-control',
    'no-autofocus',
    'no-noninteractive-element-interactions',
    'no-noninteractive-element-to-interactive-role',
    'no-noninteractive-tabindex',
    'no-static-element-interactions',
    'role-has-required-aria-props',
] as const

/**
 * Known violations: warn now, promote to {@link JSX_A11Y_ENFORCED} once the sites are fixed.
 *
 * This is the runtime list. It must stay equal to {@link JSX_A11Y_BACKLOG_FROZEN}; the
 * test fails on either direction, which is what makes the ceiling binding.
 */
export const JSX_A11Y_BACKLOG = [
    'click-events-have-key-events',
    'interactive-supports-focus',
    'label-has-associated-control',
    'no-autofocus',
    'no-noninteractive-element-interactions',
    'no-noninteractive-element-to-interactive-role',
    'no-noninteractive-tabindex',
    'no-static-element-interactions',
    'role-has-required-aria-props',
] as const

type FlatConfig = {
    plugins?: Record<string, unknown>
}

const nextA11yPlugin = (nextConfigs as unknown as FlatConfig[])
    .map((config) => config.plugins?.['jsx-a11y'])
    .find((plugin) => plugin !== undefined) as ESLint.Plugin | undefined

export type NextJSConfig = Omit<ReactConfig, 'disableTseslint'> & {
    /**
     * Opt this workspace into the jsx-a11y rules.
     *
     * `JSX_A11Y_ENFORCED` becomes `error`; `JSX_A11Y_BACKLOG` becomes `warn`. The backlog
     * is a ratchet: a rule leaves it only by fixing its sites and moving the rule into the
     * enforced list.
     */
    readonly strictA11y?: boolean
}

const reactBaseFactory = reactConfig.configs.base
const reactTestFactory = reactConfig.configs.test

const a11y = (options: NextJSConfig) => ({
    files: ['**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],
    ...(nextA11yPlugin === undefined
        ? {}
        : { plugins: { 'jsx-a11y': nextA11yPlugin } }),
    rules:
        nextA11yPlugin === undefined
            ? {}
            : (Object.fromEntries([
                  ...JSX_A11Y_ENFORCED.map((rule) => [
                      `jsx-a11y/${rule}`,
                      options.strictA11y === true ? 'error' : 'off',
                  ]),
                  ...JSX_A11Y_BACKLOG.map((rule) => [
                      `jsx-a11y/${rule}`,
                      options.strictA11y === true ? 'warn' : 'off',
                  ]),
              ]) as Record<string, 'error' | 'warn' | 'off'>),
})

const base = (options: NextJSConfig = {}) => {
    // Next.js provides its own TypeScript config, so disable ours to avoid conflicts
    const reactOptions = { ...options }

    return defineConfig([
        reactBaseFactory(reactOptions),
        a11y(options),
        // ...nextVitals, // actually nextVitals import itself tseslint but use the default version instead of the strict version and it make a duplicate definition of the tseslint package.
        // Override default ignores of eslint-config-next.
        globalIgnores([
            // Default ignores of eslint-config-next:
            '.next/**',
            'out/**',
            'build/**',
            'next-env.d.ts',
        ]),
    ])
}

const test = (options: NextJSConfig = {}) => {
    // Next.js provides its own TypeScript config, so disable ours to avoid conflicts
    const reactOptions = { ...options, disableTseslint: true }

    return defineConfig([
        reactTestFactory(reactOptions),
        // ...nextVitals,
        // Override default ignores of eslint-config-next.
        globalIgnores([
            // Default ignores of eslint-config-next:
            '.next/**',
            'out/**',
            'build/**',
            'next-env.d.ts',
        ]),
    ])
}

const all = (options: NextJSConfig = {}) =>
    defineConfig([base(options), test(options)])

export default {
    meta: {
        name: '@n0safe-labs/config-eslint/nextjs',
        version: '0.1.0',
    },
    configs: {
        base,
        test,
        all,
    },
} as const

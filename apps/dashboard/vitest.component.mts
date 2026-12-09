import * as path from 'node:path'

import { defineConfig } from 'vitest/config'

import { createReactConfig } from '@n0safe-labs/config-vitest/react'

/**
 * The dashboard's component config: jsdom + Testing Library, deliberately separate from
 * the node-only unit config so the pure-module suite stays fast and cannot accidentally
 * depend on a DOM.
 *
 * Run with `bun --bun vitest run --config vitest.component.mts` (the root package
 * manifest needs the matching `test:component` script and dev dependencies).
 */
export default defineConfig(
    createReactConfig({
        resolve: {
            alias: {
                '@': path.resolve(__dirname, './src'),
            },
            // One zod, so schemas built in one module validate in another.
            dedupe: ['zod'],
        },
        test: {
            name: 'dashboard-components',
            environment: 'jsdom',
            include: ['test/components/**/*.spec.tsx'],
            setupFiles: ['./test/components/setup.ts'],
            globals: false,
            server: {
                deps: {
                    // Same reason as the unit config: transform workspace sources (and zod)
                    // through the test pipeline instead of Node's ESM loader.
                    inline: true,
                },
            },
        },
    })
)

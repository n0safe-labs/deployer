/// <reference types="vitest" />
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import * as path from 'path'
import { createNextJsConfig } from '@n0safe-labs/config-vitest'

const shared = createNextJsConfig({
    plugins: [react()],
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './src'),
            '#': path.resolve(__dirname, './'),
            '~': path.resolve(__dirname, './'),
            // Workspace packages resolve to their `src` **directory**, not to a
            // single `index.ts` file. Code imports deep subpaths such as
            // `@deployer/orpc-utils/builder/core/route-builder`; mapping the package
            // name to a directory lets both the barrel and every subpath resolve
            // to source. Mapping to `${pkg}/src/index.ts` would leave subpaths to
            // fall through to `dist/`, which tests must not load.
            '@deployer/env': path.resolve(
                __dirname,
                '../../packages/config/env/src'
            ),
            '@n0safe-labs/logger': path.resolve(
                __dirname,
                '../../vendor/packages/logger/src'
            ),
            '@n0safe-labs/type-guards': path.resolve(
                __dirname,
                '../../vendor/packages/type-guards/src'
            ),
            '@deployer/bff-contracts': path.resolve(
                __dirname,
                '../../packages/contracts/bff'
            ),
            '@deployer/auth': path.resolve(
                __dirname,
                '../../packages/auth/src'
            ),
            '@deployer/contracts-entities': path.resolve(
                __dirname,
                '../../packages/contracts/entities/src'
            ),
            '@deployer/contracts-common': path.resolve(
                __dirname,
                '../../packages/contracts/common/src'
            ),
            // The service contract packages the shared surface composes. Without
            // these, `service-surface.ts` resolves them through the package
            // `exports` map and loads `dist/` — which tests must not use, and which
            // is absent in a fresh checkout, so the whole unit project fails to load.
            '@deployer/identity-contracts': path.resolve(
                __dirname,
                '../../packages/contracts/identity'
            ),
            '@deployer/project-contracts': path.resolve(
                __dirname,
                '../../packages/contracts/project'
            ),
            '@deployer/runtime-contracts': path.resolve(
                __dirname,
                '../../packages/contracts/runtime'
            ),
            '@deployer/fleet-contracts': path.resolve(
                __dirname,
                '../../packages/contracts/fleet'
            ),
            '@deployer/health-contracts': path.resolve(
                __dirname,
                '../../packages/contracts/health'
            ),
            '@deployer/orpc-utils': path.resolve(
                __dirname,
                '../../packages/transport/orpc/src'
            ),
            '@deployer/provider-schema': path.resolve(
                __dirname,
                '../../packages/utils/provider-schema/src'
            ),
            '@n0safe-labs/errors': path.resolve(
                __dirname,
                '../../vendor/packages/errors/src'
            ),
            '@deployer/nest-effect/events': path.resolve(
                __dirname,
                '../../packages/nest/effect/src/events'
            ),
            '@deployer/nest-effect/lifecycle': path.resolve(
                __dirname,
                '../../packages/nest/effect/src/lifecycle'
            ),
            '@n0safe-labs/ui': path.resolve(
                __dirname,
                '../../vendor/packages/ui/src'
            ),
            '@deployer/ui': path.resolve(
                __dirname,
                '../../packages/ui/src'
            ),
        },
    },
    define: {
        // Mock Next.js env variables
        'process.env.NODE_ENV': '"test"',
        'process.env.NEXT_PUBLIC_API_URL': '"http://localhost:3001"',
        'process.env.NEXT_PUBLIC_DOC_URL': '"http://localhost:3020"',
    },
})

export default defineConfig({
    ...shared,
    test: {
        // ── Top level: used by the ROOT workspace run only. ──
        // The root `vitest.config.mts` lists this file through
        // `projects: ["apps/**/vitest.config.mts"]`, which makes Vitest treat
        // this config as ONE project and IGNORE the `projects` array below.
        // Without these defaults that run has no jsdom environment and every
        // component test fails with `document is not defined`.
        environment: 'jsdom',
        setupFiles: ['./vitest.setup.unit.ts'],
        globals: true,
        include: [
            'src/**/*.test.{ts,tsx,js,jsx}',
            'src/**/*.spec.{ts,tsx,js,jsx}',
            'src/**/__tests__/**/*.{ts,tsx,js,jsx}',
        ],
        exclude: [
            'node_modules',
            'dist',
            '.next',
            'src/**/*.e2e.spec.{ts,tsx}',
        ],
        // ── Projects: used by the standalone run (`cd apps/web`). ──
        // Each project spreads `shared` (so it keeps the resolve aliases and
        // the React plugin) and then declares its ENTIRE `test` block.
        //
        // Do NOT use `extends: true` here. It CONCATENATES array options
        // (`include`, `exclude`, `setupFiles`) with the top-level ones instead
        // of replacing them, and re-declaring them does not override that:
        // `vitest list --project e2e` showed the node-environment `e2e` project
        // still claiming 29 unit specs (e.g.
        // `src/utils/__tests__/tanstack-query.test.tsx`), which then failed with
        // `window is not defined` inside the test body. Spreading + replacing
        // keeps the two environments strictly apart.
        projects: [
            {
                ...shared,
                test: {
                    name: 'unit',
                    environment: 'jsdom',
                    globals: true,
                    setupFiles: ['./vitest.setup.unit.ts'],
                    testTimeout: 10000, // 10 seconds timeout
                    include: [
                        'src/**/*.test.{ts,tsx,js,jsx}',
                        'src/**/*.spec.{ts,tsx,js,jsx}',
                        'src/**/__tests__/**/*.{ts,tsx,js,jsx}',
                    ],
                    exclude: [
                        'node_modules',
                        'dist',
                        '.next',
                        'src/**/*.e2e.spec.{ts,tsx}',
                    ],
                    // `inline: true` (not just the two Next packages): `zod/v4` is a SUBPATH export that vite-node
                    // externalises, so a dependency importing it at module scope got `undefined` back and died on
                    // the first `z.object(...)` — naming the caller, never the resolution. Same reason the shared node
                    // config inlines everything.
                    server: {
                        deps: {
                            inline: true,
                        },
                    },
                },
            },
            {
                ...shared,
                test: {
                    name: 'e2e',
                    environment: 'node',
                    globals: true,
                    setupFiles: ['./vitest.setup.e2e.ts'],
                    globalSetup: ['./vitest.global-setup.e2e.ts'],
                    include: ['src/**/*.e2e.spec.{ts,tsx}'],
                    exclude: ['node_modules', 'dist', '.next'],
                    // The production server start + first HTML render can be slow.
                    testTimeout: 30_000,
                    hookTimeout: 60_000,
                    // One worker: all specs share the same server instance.
                    fileParallelism: false,
                },
            },
        ],
    },
})

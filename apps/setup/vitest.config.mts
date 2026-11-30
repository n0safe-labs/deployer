import * as path from 'node:path'

import { createNodeConfig } from '@n0safe-labs/config-vitest/node'
import { defineConfig } from 'vitest/config'

/**
 * The setup app's test config.
 *
 * Only pure modules are under test (the wizard machine, the claim decision, the env contract,
 * the stream parser), so this is the plain Node config: no DOM, no Next, no Nest. Imports from
 * workspace packages in those modules are `import type` and are erased before they run.
 */
export default defineConfig(
    createNodeConfig({
        resolve: {
            alias: {
                '@': path.resolve(__dirname, './src'),
            },
            // One zod, so schemas built in one module validate in another.
            dedupe: ['zod'],
        },
        test: {
            server: {
                deps: {
                    // Transform dependencies through the SAME pipeline as the test's own
                    // modules. Without this vitest externalizes `zod` and Node's ESM loader
                    // resolves it through its `@zod/source` condition to a TypeScript file, so
                    // `z` is undefined and `z.object(...)` throws at module scope. The old
                    // setup app's config sets this for the same reason.
                    inline: true,
                },
            },
            globals: false,
            environment: 'node',
            include: ['src/**/*.spec.ts'],
            exclude: ['node_modules', '.next'],
        },
    })
)

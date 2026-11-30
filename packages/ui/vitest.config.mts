/// <reference types="vitest" />
import { defineProject } from 'vitest/config'
import react from '@vitejs/plugin-react'
import * as path from 'path'
import { createReactConfig } from '@n0safe-labs/config-vitest/react'

export default defineProject(
    createReactConfig({
        plugins: [react()],
        test: {
            name: 'deployer-ui',
            environment: 'jsdom',
            include: [
                '**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
                '**/__tests__/**/*.{js,mjs,cjs,ts,mts,cts,jsx,tsx}',
            ],
            exclude: ['node_modules', 'dist'],
            setupFiles: ['./vitest.setup.ts'],
            globals: true,
            server: {
                deps: {
                    // Transform dependencies through the SAME pipeline as the tests' own modules.
                    // Externalized, `zod` is loaded by Node's ESM loader through its `@zod/source`
                    // export condition, which points at a TypeScript file, so `z` is undefined
                    // and `z.object(...)` throws at module scope (the wizard-validation suite
                    // could not even load). `apps/setup` and `apps/setup` set this for the
                    // same reason.
                    inline: true,
                },
            },
        },
        resolve: {
            alias: {
                '@': path.resolve(process.cwd(), './src'),
                '~': path.resolve(process.cwd(), './'),
            },
        },
    })
)

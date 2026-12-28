import { createBaseConfig } from '@n0safe-labs/config-vitest/base'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * The root guard scripts are outside the app/package test projects, so their
 * specs get their own tiny project. Run with
 * `bun --bun vitest run --config scripts/vitest.config.mts`.
 */
export default defineConfig(
    createBaseConfig({
        root: fileURLToPath(new URL('..', import.meta.url)),
        test: {
            environment: 'node',
            globals: false,
            include: [
                'scripts/check-dashboard-polling.spec.ts',
                'scripts/check-di-imports.spec.ts',
                'scripts/__tests__/check-bff-db-boundary.spec.ts',
                'scripts/__tests__/check-build-standard.spec.ts',
                'scripts/__tests__/check-design-tokens.spec.ts',
                'scripts/__tests__/check-service-client-imports.spec.ts',
                'scripts/__tests__/runtime-protocol.spec.ts',
            ],
        },
    })
)

import { createBaseConfig } from '@n0safe-labs/config-vitest/base'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * The root guard scripts are outside the app/package test projects, so their
 * specs get their own tiny project. Run with `bun run check:dashboard-polling:test`.
 */
export default defineConfig(
    createBaseConfig({
        root: fileURLToPath(new URL('..', import.meta.url)),
        test: {
            environment: 'node',
            globals: false,
            include: [
                'scripts/check-dashboard-polling.spec.ts',
                'packages/nest/effect/scripts/nest-doctor/doctor.spec.ts',
                'scripts/__tests__/check-design-tokens.spec.ts',
                'scripts/__tests__/check-a11y-audit.spec.ts',
                'scripts/__tests__/gen-docs-catalogue.spec.ts',
                'scripts/__tests__/check-docs-same-change.spec.ts',
                'scripts/__tests__/check-migrations-expand-contract.spec.ts',
                'scripts/__tests__/check-schema-compatibility.spec.ts',
            ],
        },
    })
)

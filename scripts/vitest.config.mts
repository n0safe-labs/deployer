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
                'scripts/__tests__/check-design-tokens.spec.ts',
                'scripts/__tests__/check-a11y-audit.spec.ts',
                'scripts/__tests__/gen-docs-catalogue.spec.ts',
                'scripts/__tests__/check-docs-same-change.spec.ts',
                'scripts/__tests__/check-migrations-expand-contract.spec.ts',
                'scripts/__tests__/check-schema-compatibility.spec.ts',
                'scripts/__tests__/check-runbook-links.spec.ts',
                'scripts/__tests__/upgrade-runbook-truth.spec.ts',
                'scripts/__tests__/check-readme-env.spec.ts',
                'scripts/__tests__/pr-conflict-triage.spec.ts',
                'scripts/__tests__/check-query-cost.spec.ts',
                'scripts/__tests__/audit-pagination-limits.spec.ts',
                'scripts/__tests__/check-contract-surface-coverage.spec.ts',
                'scripts/__tests__/deterministic-clock.spec.ts',
                'scripts/__tests__/check-ci-workflow-docs.spec.ts',
            ],
        },
    })
)

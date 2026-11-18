import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

const src = (pkg: string) =>
    fileURLToPath(new URL(`../${pkg}/src/index.ts`, import.meta.url))

export default defineConfig({
    resolve: {
        // Cross-package imports resolve to source so tests never depend on a prior `build:types`.
        alias: {
            '@n0safe-labs/effect-core': fileURLToPath(
                new URL(
                    '../../../vendor/packages/effect-core/src/index.ts',
                    import.meta.url
                )
            ),
            '@deployer/effect-infra': src('infra'),
        },
    },
    test: {
        name: 'effect-platform',
        globals: true,
        environment: 'node',
        include: ['src/**/*.{test,spec}.ts'],
    },
})

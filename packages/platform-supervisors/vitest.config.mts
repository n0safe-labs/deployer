import { defineConfig } from 'vitest/config'

export default defineConfig({
    resolve: {
        // Cross-package imports resolve to source so tests never depend on a prior `build:types`.
    },
    test: {
        name: 'platform-supervisors',
        globals: true,
        environment: 'node',
        include: ['src/**/*.{test,spec}.ts'],
    },
})

import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        globals: true,
        environment: 'node',
        include: ['src/**/*.{test,spec}.{ts,tsx}'],
        // The module-graph specs build real Nest applications and run Effect layers;
        // under the repo-wide parallel suite that is routinely >5s (the default).
        testTimeout: 30_000,
    },
})

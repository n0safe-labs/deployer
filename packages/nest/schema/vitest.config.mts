import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        globals: true,
        environment: 'node',
        include: ['src/**/*.{test,spec}.{ts,tsx}'],
        // The codec specs derive real AES keys and round-trip large payloads; under
        // the repo-wide parallel suite they routinely exceed vitest's 5s default.
        testTimeout: 30_000,
        hookTimeout: 30_000,
    },
})

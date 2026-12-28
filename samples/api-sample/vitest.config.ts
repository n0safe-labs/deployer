import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        include: ['test/**/*.test.ts'],
        environment: 'node',
        server: {
            deps: {
                // Bun's Vite SSR runner externalizes zod and loses its named exports (`z` is
                // undefined); inlining makes the tests pass under both Bun and Node.
                inline: ['zod'],
            },
        },
    },
})

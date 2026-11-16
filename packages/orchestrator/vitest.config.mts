import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        name: 'orchestrator',
        globals: true,
        environment: 'node',
        include: ['src/**/*.{test,spec}.ts'],
    },
})

import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        name: 'configurator-protocol',
        globals: true,
        environment: 'node',
        include: ['src/**/*.{test,spec}.ts'],
    },
})

/// <reference types="vitest" />
import { createNodeConfig } from '@n0safe-labs/config-vitest/node'
import { defineConfig } from 'vitest/config'

export default defineConfig(
    createNodeConfig({
        test: {
            globals: true,
            environment: 'node',
            include: ['src/**/*.spec.ts'],
            exclude: ['**/node_modules/**', '**/dist/**'],
            testTimeout: 90_000,
            hookTimeout: 90_000,
            // One browser + relay at a time; the suite owns real ports.
            fileParallelism: false,
        },
    })
)

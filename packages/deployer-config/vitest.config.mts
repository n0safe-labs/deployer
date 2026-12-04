/// <reference types="vitest" />
import { defineConfig } from 'vitest/config'
import { createNodeConfig } from '@n0safe-labs/config-vitest/node'

export default defineConfig(
    createNodeConfig({
        test: {
            globals: true,
            environment: 'node',
            include: ['src/**/*.spec.ts'],
            exclude: ['**/node_modules/**', '**/dist/**'],
        },
        resolve: {
            alias: {
                '@': './src',
            },
        },
    })
)

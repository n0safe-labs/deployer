import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

const fromPackage = (path: string): string =>
    fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
    resolve: {
        alias: [
            {
                find: /^@deployer\/runtime-app-contracts$/,
                replacement: fromPackage('../runtime-app/index.ts'),
            },
            {
                find: /^@deployer\/runtime-app-contracts\/(.*)$/,
                replacement: fromPackage('../runtime-app/$1'),
            },
            {
                find: /^@deployer\/orpc-utils$/,
                replacement: fromPackage('../../transport/orpc/src/index.ts'),
            },
            {
                find: /^@deployer\/orpc-utils\/(.*)$/,
                replacement: fromPackage('../../transport/orpc/src/$1'),
            },
        ],
        dedupe: ['zod'],
    },
    test: {
        name: 'runtime-protocol',
        globals: true,
        environment: 'node',
        include: ['src/**/*.{test,spec}.ts', 'scripts/**/*.{test,spec}.ts'],
        fileParallelism: false,
        testTimeout: 60_000,
        hookTimeout: 30_000,
    },
})

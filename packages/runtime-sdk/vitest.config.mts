import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

const fromPackage = (path: string): string =>
    fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
    resolve: {
        alias: [
            {
                find: /^@deployer\/orpc-utils$/,
                replacement: fromPackage('../transport/orpc/src/index.ts'),
            },
            {
                find: /^@deployer\/orpc-utils\/(.*)$/,
                replacement: fromPackage('../transport/orpc/src/$1'),
            },
        ],
        dedupe: ['zod'],
    },
    test: {
        globals: true,
        environment: 'node',
        include: ['src/**/*.{test,spec}.{ts,tsx}'],
        fileParallelism: false,
    },
})

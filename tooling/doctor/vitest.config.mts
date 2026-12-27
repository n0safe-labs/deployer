import { workspaceSourceAliases } from '@n0safe-labs/config-vitest'
import { createBaseConfig } from '@n0safe-labs/config-vitest/base'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig(
    createBaseConfig({
        root: fileURLToPath(new URL('.', import.meta.url)),
        test: {
            environment: 'node',
            globals: false,
            include: ['src/**/*.spec.ts'],
        },
        resolve: {
            alias: {
                ...workspaceSourceAliases(),
            },
        },
    })
)

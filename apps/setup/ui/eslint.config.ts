import reactConfig from '@deployer/config-eslint/react'
import { defineConfig } from '@n0safe-labs/config-eslint'

export default defineConfig([
    {
        extends: [reactConfig.configs.base()],
        files: ['src/**/*.{ts,tsx}', 'vite.config.ts'],
    },
    {
        extends: [reactConfig.configs.test()],
        files: [
            '**/__tests__/**/*.{ts,tsx}',
            '**/*.test.{ts,tsx}',
            '**/*.spec.{ts,tsx}',
        ],
    },
])

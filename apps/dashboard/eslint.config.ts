import nextjsConfig from '@deployer/config-eslint/nextjs'
import { defineConfig } from '@n0safe-labs/config-eslint'

export default defineConfig([
    {
        extends: [nextjsConfig.configs.base()],
        files: ['src/**/*.{ts,tsx,js,jsx}'],
    },
    {
        extends: [nextjsConfig.configs.test()],
        files: [
            '**/__tests__/**/*.{ts,tsx,js,jsx}',
            '**/*.test.{ts,tsx,js,jsx}',
            '**/*.spec.{ts,tsx,js,jsx}',
        ],
    },
])

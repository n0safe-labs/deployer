import baseConfig, { defineConfig } from '@n0safe-labs/config-eslint'

export default defineConfig([
    { extends: [baseConfig.configs.base()], files: ['src/**/*.{ts,tsx}'] },
    {
        extends: [baseConfig.configs.test()],
        files: [
            '**/__tests__/**/*.{ts,tsx}',
            '**/*.test.{ts,tsx}',
            '**/*.spec.{ts,tsx}',
        ],
    },
])

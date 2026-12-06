import nextjsConfig from '@deployer/config-eslint/nextjs'
import { defineConfig } from '@n0safe-labs/config-eslint'

export default defineConfig([
    // `ui/` is its own workspace with its own `eslint.config.ts`; linting it
    // through this app applies the Next preset to Vite/React sources.
    { ignores: ['ui/**'] },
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

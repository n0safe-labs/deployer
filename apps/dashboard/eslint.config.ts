import nextjsConfig from '@deployer/config-eslint/nextjs'
import { defineConfig } from '@deployer/config-eslint'

export default defineConfig([
    {
        // The first workspace on the jsx-a11y ratchet: enforced rules fail, the known
        // backlog warns and may only shrink (see the preset's two rule lists).
        extends: [nextjsConfig.configs.base({ strictA11y: true })],
        files: ['src/**/*.{ts,tsx,js,jsx}'],
    },
    {
        // Performance scripts and the Playwright/Vitest configs are Node code but still
        // part of this workspace's lint surface. Component tests need the base config
        // too: the test preset assumes the TypeScript plugin the base registers.
        extends: [nextjsConfig.configs.base()],
        files: [
            'perf/**/*.ts',
            'test/**/*.{ts,tsx}',
            'instrumentation-client.ts',
            'playwright.config.ts',
            'vitest*.mts',
        ],
    },
    {
        extends: [nextjsConfig.configs.test()],
        files: [
            '**/__tests__/**/*.{ts,tsx,js,jsx}',
            '**/*.test.{ts,tsx,js,jsx}',
            '**/*.spec.{ts,tsx,js,jsx}',
            'test/**/*.ts',
        ],
    },
])

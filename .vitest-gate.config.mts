import { defineConfig } from 'vitest/config'
import { createBaseConfig } from '@n0safe-labs/config-vitest/base'

export default defineConfig(
    createBaseConfig({
        test: {
            projects: [
                'apps/api/shared/vitest.config.mts',
                'apps/api/tier/*/vitest.config.mts',
                'apps/cli/vitest.config.mts',
                'apps/dashboard/vitest.config.mts',
                'apps/mcp/vitest.config.mts',
                'apps/relay/vitest.config.mts',
                'apps/setup/vitest.config.mts',
                'packages/**/vitest.config.mts',
            ],
        },
    })
)

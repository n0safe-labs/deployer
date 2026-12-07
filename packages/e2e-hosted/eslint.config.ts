import libraryConfig from '@deployer/config-eslint/library'
import { defineConfig } from '@n0safe-labs/config-eslint'

export default defineConfig([
    { ignores: ['eslint.config.ts', '*.config.ts', '*.config.mts'] },
    {
        extends: [libraryConfig.configs.base()],
        files: ['src/**/*.ts'],
    },
])

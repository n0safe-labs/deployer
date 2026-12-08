import libraryConfig from '@deployer/config-eslint/library'
import { defineConfig } from '@deployer/config-eslint'

export default defineConfig([
    { ignores: ['eslint.config.ts', '*.config.ts'] },
    {
        extends: [libraryConfig.configs.base()],
        files: ['src/**/*.ts'],
    },
])

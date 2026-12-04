import libraryConfig from '@deployer/config-eslint/library'
import { defineConfig } from '@n0safe-labs/config-eslint'

export default defineConfig([
    {
        extends: [libraryConfig.configs.base()],
        files: ['src/**/*.ts'],
    },
])

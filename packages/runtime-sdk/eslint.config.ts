import libraryConfig from '@deployer/config-eslint/library'
import { defineConfig } from '@deployer/config-eslint'

export default defineConfig([
    {
        extends: [libraryConfig.configs.base()],
        files: ['src/**/*.ts'],
    },
    {
        extends: [libraryConfig.configs.test()],
        files: ['src/**/*.spec.ts'],
        rules: {
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-unsafe-assignment': 'off',
            '@typescript-eslint/no-unsafe-member-access': 'off',
            '@typescript-eslint/no-unsafe-call': 'off',
            '@typescript-eslint/no-unsafe-argument': 'off',
            '@typescript-eslint/no-unsafe-return': 'off',
            '@typescript-eslint/require-await': 'off',
        },
    },
])

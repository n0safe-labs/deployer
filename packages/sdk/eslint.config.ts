import libraryConfig from '@deployer/config-eslint/library'
import { defineConfig } from '@n0safe-labs/config-eslint'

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
            // A fake fetch/pagination callback must return a Promise to model
            // the real client even when it has nothing to await.
            '@typescript-eslint/require-await': 'off',
        },
    },
])

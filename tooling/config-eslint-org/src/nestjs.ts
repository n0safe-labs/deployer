import eslintNestJs from '@darraghor/eslint-plugin-nestjs-typed'
import { defineConfig } from 'eslint/config'
import { Linter } from 'eslint'
import coreConfig, { type BaseConfigOptions } from './base'

const coreBaseFactory = coreConfig.configs.base
const coreTestFactory = coreConfig.configs.test

const sharedRules: Partial<Linter.RulesRecord> = {
    '@darraghor/nestjs-typed/api-enum-property-best-practices': 'off',
    '@typescript-eslint/interface-name-prefix': 'off',
    '@typescript-eslint/explicit-function-return-type': 'off',
    '@typescript-eslint/explicit-module-boundary-types': 'off',
    '@typescript-eslint/no-extraneous-class': 'off',
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    'no-unused-vars': 'off',
    // Off for Nest: constructor-injected classes must stay VALUE imports
    // (`emitDecoratorMetadata` reads them at runtime). With this rule on,
    // `lint --fix` rewrote them to `import type` and every provider failed
    // to resolve ("can't resolve dependencies ... index [0]").
    '@typescript-eslint/consistent-type-imports': 'off',
    '@darraghor/nestjs-typed/param-decorator-name-matches-route-param': 'off',
    '@darraghor/nestjs-typed/controllers-should-supply-api-tags': 'off',
    '@darraghor/nestjs-typed/injectable-should-be-provided': 'off',
}

const base = (options: BaseConfigOptions = {}) =>
    defineConfig([
        coreBaseFactory(options),
        ...(eslintNestJs.configs.flatRecommended as any),
        {
            rules: sharedRules,
        },
    ])

const test = (options: BaseConfigOptions = {}) =>
    defineConfig([
        coreTestFactory(options),
        ...(eslintNestJs.configs.flatRecommended as any),
        {
            rules: sharedRules,
        },
        // Relaxed rules for test files
        {
            files: ['**/*.spec.ts', '**/*.test.ts', '**/*.mock.ts'],
            rules: {
                '@typescript-eslint/no-unsafe-assignment': 'off',
                '@typescript-eslint/no-unsafe-member-access': 'off',
                '@typescript-eslint/no-unsafe-call': 'off',
                '@typescript-eslint/no-unsafe-argument': 'off',
                '@typescript-eslint/no-unsafe-return': 'off',
                '@typescript-eslint/no-empty-function': 'off',
                '@typescript-eslint/no-unnecessary-condition': 'off',
                '@typescript-eslint/no-extraneous-class': 'off',
                '@darraghor/nestjs-typed/injectable-should-be-provided': 'off',
            },
        },
    ])

const all = (options: BaseConfigOptions = {}) =>
    defineConfig([base(options), test(options)])

export default {
    meta: {
        name: '@n0safe-labs/config-eslint/nestjs',
        version: '0.1.0',
    },
    configs: {
        base,
        test,
        all,
    },
} as const

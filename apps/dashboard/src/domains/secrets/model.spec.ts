import { describe, expect, it } from 'vitest'

import {
    emptyPlatformSecretForm,
    platformSecretCreateBody,
    platformSecretFormErrors,
    platformSecretScopeLabel,
    platformSecretValueBytes,
} from './model'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT = '22222222-2222-4222-8222-222222222222'

describe('platform secret form model', () => {
    it('requires a safe key and non-empty secret/file values', () => {
        const errors = platformSecretFormErrors({
            ...emptyPlatformSecretForm(),
            key: '../bad',
            kind: 'secret',
            value: '',
        })
        expect(errors.key).toBeDefined()
        expect(errors.value).toMatch(/cannot be empty/)
        expect(
            platformSecretFormErrors({
                ...emptyPlatformSecretForm(),
                key: 'DATABASE_URL',
                kind: 'string',
                value: '',
            })
        ).toEqual({})
    })

    it('bounds the value by kind and enforces environment scope needs a project', () => {
        const hugeString = 'x'.repeat(64 * 1024 + 1)
        expect(
            platformSecretFormErrors({
                ...emptyPlatformSecretForm(),
                key: 'BIG',
                kind: 'string',
                value: hugeString,
            }).value
        ).toMatch(/at most/)
        expect(
            platformSecretFormErrors({
                ...emptyPlatformSecretForm(),
                key: 'SCOPED',
                value: 'value',
                environmentId: ENVIRONMENT,
            }).environmentId
        ).toMatch(/project id/)
    })

    it('builds the create body with nullable scope and description', () => {
        expect(
            platformSecretCreateBody({
                ...emptyPlatformSecretForm(),
                key: ' API_KEY ',
                value: 'v',
                projectId: ` ${PROJECT} `,
                environmentId: ENVIRONMENT,
            })
        ).toEqual({
            key: 'API_KEY',
            kind: 'secret',
            value: 'v',
            description: null,
            projectId: PROJECT,
            environmentId: ENVIRONMENT,
        })
    })

    it('labels the persisted scope honestly', () => {
        expect(
            platformSecretScopeLabel({ projectId: null, environmentId: null })
        ).toBe('Organization')
        expect(
            platformSecretScopeLabel({
                projectId: PROJECT,
                environmentId: null,
            })
        ).toBe('Project')
        expect(
            platformSecretScopeLabel({
                projectId: PROJECT,
                environmentId: ENVIRONMENT,
            })
        ).toBe('Environment')
    })

    it('counts UTF-8 bytes, not characters', () => {
        expect(platformSecretValueBytes('é')).toBe(2)
    })
})

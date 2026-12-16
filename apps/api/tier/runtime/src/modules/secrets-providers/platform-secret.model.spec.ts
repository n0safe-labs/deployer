import { beforeAll, describe, expect, it } from 'vitest'

import { configureSchemaCodecs } from '@deployer/schema/codecs/codec-registry'
import { platformSecretVersions } from '@deployer/schema/global/runtime/platform-secret'

import {
    platformSecretScopeProblem,
    platformSecretValueProblem,
    platformSecretView,
} from './platform-secret.model'

beforeAll(() => {
    configureSchemaCodecs({
        sealing: {
            seal: (plaintext) =>
                `enc:v1:${Buffer.from(plaintext).toString('base64')}`,
            open: (stored) =>
                Buffer.from(stored.slice('enc:v1:'.length), 'base64').toString(
                    'utf8'
                ),
        },
    })
})

describe('platform secret model', () => {
    it('uses the encryptedText codec for persisted version values', () => {
        const column = platformSecretVersions.valueCiphertext as unknown as {
            mapToDriverValue(value: string): string
            mapFromDriverValue(value: string): string
        }
        const sealed = column.mapToDriverValue('plain-secret')
        expect(sealed).toBe(
            `enc:v1:${Buffer.from('plain-secret').toString('base64')}`
        )
        expect(sealed).not.toContain('plain-secret')
        expect(column.mapFromDriverValue(sealed)).toBe('plain-secret')
    })

    it('bounds values by kind and requires a project for environment scope', () => {
        expect(
            platformSecretValueProblem('string', 'x'.repeat(64 * 1024))
        ).toBeNull()
        expect(
            platformSecretValueProblem('string', 'x'.repeat(64 * 1024 + 1))
        ).toContain('at most')
        expect(platformSecretValueProblem('secret', '')).toContain('empty')
        expect(platformSecretValueProblem('string', '')).toBeNull()
        expect(
            platformSecretValueProblem('file', 'x'.repeat(1024 * 1024 + 1))
        ).toContain('at most')
        expect(
            platformSecretScopeProblem({
                projectId: null,
                environmentId: '22222222-2222-4222-8222-222222222222',
            })
        ).toContain('projectId')
        expect(
            platformSecretScopeProblem({
                projectId: '11111111-1111-4111-8111-111111111111',
                environmentId: '22222222-2222-4222-8222-222222222222',
            })
        ).toBeNull()
    })

    it('views carry metadata only and no value field', () => {
        const view = platformSecretView({
            id: '11111111-1111-4111-8111-111111111111',
            organizationId: 'org-1',
            projectId: null,
            environmentId: null,
            key: 'K',
            kind: 'secret',
            description: null,
            currentVersion: 2,
            metadata: {},
            createdBy: 'u1',
            updatedBy: 'u1',
            createdAt: new Date('2026-12-09T12:00:00.000Z'),
            updatedAt: new Date('2026-12-09T12:00:00.000Z'),
            rowVersion: 2,
        })
        expect(view.currentVersion).toBe(2)
        expect(Object.keys(view)).not.toContain('value')
        expect(Object.keys(view)).not.toContain('valueCiphertext')
    })
})

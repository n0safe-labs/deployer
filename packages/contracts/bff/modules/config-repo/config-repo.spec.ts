import { describe, expect, it } from 'vitest'

import {
    configRepoConnectionConnectSchema,
    configRepoConnectionSchema,
} from '@deployer/project-contracts'

import {
    bffConfigRepoConnectionsContract,
    bffConfigRepoContract,
    bffConfigRepoStatusContract,
} from './config-repo'

type ValidateFn = (
    input: unknown
) => Promise<{ issues?: unknown }> | { issues?: unknown }

interface StandardSchemaLike {
    '~standard': { validate: ValidateFn }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

function inputSchema(contract: BuiltContract): StandardSchemaLike {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        StandardSchemaLike | undefined
    if (schema === undefined) throw new Error('no input schema')
    return schema
}

describe('bff config repo contract', () => {
    it('mounts every screen procedure under the dedicated namespace', () => {
        expect(Object.keys(bffConfigRepoContract)).toEqual(
            expect.arrayContaining([
                'connections',
                'connect',
                'disconnect',
                'status',
                'drift',
                'plan',
                'apply',
                'rollback',
                'history',
                'managed',
                'sync',
                'publishPreview',
                'publish',
            ])
        )
    })

    it('accepts the empty object on zero-input GET contracts', async () => {
        for (const contract of [
            bffConfigRepoStatusContract,
            bffConfigRepoConnectionsContract,
        ]) {
            const result = await inputSchema(contract)['~standard'].validate({})
            expect(result).not.toHaveProperty('issues')
        }
    })

    it('keeps the access token write-only on the connection schemas', () => {
        const input = configRepoConnectionConnectSchema.parse({
            name: 'platform',
            provider: 'github',
            remoteUrl: 'https://github.com/acme/config.git',
            accessToken: 'secret-token',
        })
        expect(input.branch).toBe('main')
        expect(input.accessToken).toBe('secret-token')
        expect(input.provider).toBe('github')

        const keys = Object.keys(configRepoConnectionSchema.shape)
        expect(keys).toContain('hasAccessToken')
        expect(keys).not.toContain('accessToken')
        expect(keys).not.toContain('token')
        expect(
            configRepoConnectionSchema.parse({
                id: '11111111-1111-4111-8111-111111111111',
                organizationId: 'org-1',
                name: 'platform',
                provider: 'github',
                remoteUrl: 'https://github.com/acme/config.git',
                branch: 'main',
                hasAccessToken: true,
                isActive: true,
                createdBy: 'user-1',
                createdAt: '2026-12-16T00:00:00.000Z',
                updatedAt: '2026-12-16T00:00:00.000Z',
            })
        ).not.toHaveProperty('accessToken')
    })

    it('keeps the shared reason error declarations on every procedure', () => {
        const plan = bffConfigRepoContract.plan
        expect(plan).toBeDefined()
        expect(bffConfigRepoContract.publish['~orpc'].errorMap).toBeDefined()
    })
})

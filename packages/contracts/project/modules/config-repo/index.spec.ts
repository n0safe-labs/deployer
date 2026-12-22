import { describe, expect, it } from 'vitest'

import {
    configRepoConnectionConnectSchema,
    configRepoConnectionSchema,
    configRepoConnectionDisconnectSchema,
    configRepoContract,
} from './index'

describe('project config repo contract connections', () => {
    it('exposes connections, connect and disconnect alongside existing procedures', () => {
        expect(Object.keys(configRepoContract)).toEqual(
            expect.arrayContaining([
                'status',
                'connections',
                'connect',
                'disconnect',
                'plan',
                'apply',
                'rollback',
                'drift',
                'history',
                'revisions',
                'diff',
                'restore',
                'restorePreview',
                'managed',
                'sync',
                'publishPreview',
                'publish',
            ])
        )
    })

    it('validates connect input with default branch and optional write-only token', () => {
        const parsed = configRepoConnectionConnectSchema.parse({
            name: 'platform',
            provider: 'github',
            remoteUrl: 'https://github.com/acme/config.git',
        })
        expect(parsed.branch).toBe('main')
        expect(parsed.accessToken).toBeUndefined()
        expect(
            configRepoConnectionConnectSchema.parse({
                name: 'platform',
                remoteUrl: 'https://github.com/acme/config.git',
                accessToken: 'write-only',
            }).accessToken
        ).toBe('write-only')
        expect(
            configRepoConnectionDisconnectSchema.parse({
                connectionId: '11111111-1111-4111-8111-111111111111',
            })
        ).toBeDefined()
        expect(() =>
            configRepoConnectionDisconnectSchema.parse({ connectionId: 'nope' })
        ).toThrow()
    })

    it('never declares a token in the connection view schema', () => {
        expect(Object.keys(configRepoConnectionSchema.shape)).not.toContain(
            'accessToken'
        )
        expect(Object.keys(configRepoConnectionSchema.shape)).toContain(
            'hasAccessToken'
        )
    })
})

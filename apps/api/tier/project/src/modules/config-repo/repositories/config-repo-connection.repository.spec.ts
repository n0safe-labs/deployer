import { describe, expect, it } from 'vitest'

import {
    configRepoProviderLabel,
    redactConfigRepoRemoteUrl,
    redactSecretText,
    remoteUrlHasEmbeddedCredentials,
} from '../domain/config-repo-connection'

import { configRepoConnectionView } from './config-repo-connection.repository'

const ROW = {
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: 'org-a',
    name: 'platform',
    provider: 'github' as const,
    remoteUrl: 'https://user:secret@github.com/acme/config.git',
    branch: 'main',
    accessToken: 'sealed-token-value',
    isActive: true,
    createdBy: 'admin-1',
    createdAt: new Date('2026-12-16T10:00:00.000Z'),
    updatedAt: new Date('2026-12-16T10:05:00.000Z'),
}

describe('config repo connection repository view', () => {
    it('never maps the access token back to the caller', () => {
        const view = configRepoConnectionView(ROW)
        expect(view).toEqual({
            id: ROW.id,
            organizationId: 'org-a',
            name: 'platform',
            provider: 'github',
            remoteUrl: 'https://github.com/acme/config.git',
            branch: 'main',
            hasAccessToken: true,
            isActive: true,
            createdBy: 'admin-1',
            createdAt: '2026-12-16T10:00:00.000Z',
            updatedAt: '2026-12-16T10:05:00.000Z',
        })
        expect(view).not.toHaveProperty('accessToken')
        expect(JSON.stringify(view)).not.toContain('sealed-token-value')
        expect(JSON.stringify(view)).not.toContain('secret@')
    })

    it('reports false hasAccessToken when no token is stored', () => {
        expect(
            configRepoConnectionView({ ...ROW, accessToken: null })
                .hasAccessToken
        ).toBe(false)
    })
})

describe('config repo connection domain helpers', () => {
    it('redacts http(s) credentials and keeps scp-style SSH remotes intact', () => {
        expect(
            redactConfigRepoRemoteUrl(
                'https://x-access-token:tok@github.com/acme/config.git'
            )
        ).toBe('https://github.com/acme/config.git')
        expect(
            redactConfigRepoRemoteUrl('http://user:pass@git.example.com/r.git')
        ).toBe('http://git.example.com/r.git')
        expect(
            redactConfigRepoRemoteUrl('git@github.com:acme/config.git')
        ).toBe('git@github.com:acme/config.git')
        expect(redactConfigRepoRemoteUrl(null)).toBeNull()
    })

    it('detects embedded credentials only on http(s) URLs', () => {
        expect(
            remoteUrlHasEmbeddedCredentials(
                'https://user:token@github.com/acme/config.git'
            )
        ).toBe(true)
        expect(
            remoteUrlHasEmbeddedCredentials(
                'https://github.com/acme/config.git'
            )
        ).toBe(false)
        expect(
            remoteUrlHasEmbeddedCredentials(
                'ssh://git@github.com/acme/config.git'
            )
        ).toBe(false)
    })

    it('names providers and redacts secret literals in diagnostics', () => {
        expect(configRepoProviderLabel('github')).toBe('GitHub')
        expect(configRepoProviderLabel('gitlab')).toBe('GitLab')
        expect(configRepoProviderLabel('bitbucket')).toBe('Bitbucket')
        expect(configRepoProviderLabel('gitea')).toBe('Gitea')
        expect(configRepoProviderLabel('generic')).toBe('Git')
        expect(redactSecretText('failed tok-123 here', 'tok-123')).toBe(
            'failed [redacted] here'
        )
    })
})

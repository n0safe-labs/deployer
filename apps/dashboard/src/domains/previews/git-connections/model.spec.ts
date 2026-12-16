import { describe, expect, it } from 'vitest'

import {
    authKindsFor,
    authKindLabel,
    authRequirements,
    baseUrlPlaceholder,
    capabilityLabels,
    connectionStatusLabel,
    connectionStatusTone,
    connectionUnavailableLabel,
    defaultBaseUrl,
    providerLabel,
    requiresBaseUrl,
    webhookState,
} from './model'

describe('the git provider vocabulary', () => {
    it('names the provider and its public API address', () => {
        expect(providerLabel('github')).toBe('GitHub')
        expect(defaultBaseUrl('github')).toBe('https://api.github.com')
        expect(defaultBaseUrl('gitlab')).toBe('https://gitlab.com')
        expect(defaultBaseUrl('bitbucket')).toBe(
            'https://api.bitbucket.org/2.0'
        )
    })

    it('requires an address only for Gitea, which has no public host', () => {
        expect(requiresBaseUrl('gitea')).toBe(true)
        expect(requiresBaseUrl('github')).toBe(false)
        expect(requiresBaseUrl('gitlab')).toBe(false)
        expect(requiresBaseUrl('bitbucket')).toBe(false)
        expect(defaultBaseUrl('gitea')).toBe('')
        expect(baseUrlPlaceholder('gitea')).toBe('https://gitea.example.com')
    })

    it('offers only the credential kinds each provider supports', () => {
        expect(authKindsFor('github').map((entry) => entry.value)).toEqual([
            'app',
            'token',
        ])
        expect(authKindsFor('gitlab').map((entry) => entry.value)).toEqual([
            'token',
        ])
        expect(authKindsFor('bitbucket').map((entry) => entry.value)).toEqual([
            'app_password',
            'token',
        ])
        expect(authKindsFor('gitea').map((entry) => entry.value)).toEqual([
            'token',
        ])
        expect(authKindLabel('app')).toBe('GitHub App')
        expect(authKindLabel('app_password')).toBe('Username and app password')
    })

    it('collects app credentials for a GitHub App and a token for a token', () => {
        expect(authRequirements('github', 'app')).toEqual({
            appId: true,
            clientId: true,
            clientSecret: true,
            privateKey: true,
            accessToken: false,
            username: false,
        })
        expect(authRequirements('github', 'token')).toEqual({
            appId: false,
            clientId: false,
            clientSecret: false,
            privateKey: false,
            accessToken: true,
            username: false,
        })
        expect(authRequirements('bitbucket', 'app_password')).toEqual({
            appId: false,
            clientId: false,
            clientSecret: false,
            privateKey: false,
            accessToken: true,
            username: true,
        })
        expect(authRequirements('gitlab', 'token').accessToken).toBe(true)
        expect(authRequirements('gitea', 'token').username).toBe(false)
    })
})

describe('the connection state vocabulary', () => {
    it('maps every stored status to one tone and one word', () => {
        expect(connectionStatusTone('connected')).toBe('live')
        expect(connectionStatusTone('not_configured')).toBe('idle')
        expect(connectionStatusTone('unauthorized')).toBe('fault')
        expect(connectionStatusTone('error')).toBe('fault')
        expect(connectionStatusLabel('connected')).toBe('Connected')
        expect(connectionStatusLabel('not_configured')).toBe('Not configured')
        expect(connectionStatusLabel('unauthorized')).toBe('Unauthorized')
        expect(connectionStatusLabel('error')).toBe('Error')
    })

    it('names a typed refusal for every state the probe did not prove, naming the provider', () => {
        expect(connectionUnavailableLabel('connected')).toBeNull()
        expect(connectionUnavailableLabel('not_configured')).toBe(
            'Provider not connected'
        )
        expect(connectionUnavailableLabel('unauthorized')).toBe(
            'Provider refused the credential'
        )
        expect(connectionUnavailableLabel('error')).toBe(
            'Provider did not answer as configured'
        )
        for (const [provider, label] of [
            ['github', 'GitHub'],
            ['gitlab', 'GitLab'],
            ['bitbucket', 'Bitbucket'],
            ['gitea', 'Gitea'],
        ] as const) {
            expect(connectionUnavailableLabel('connected', provider)).toBeNull()
            expect(connectionUnavailableLabel('not_configured', provider)).toBe(
                `${label} not connected`
            )
            expect(connectionUnavailableLabel('unauthorized', provider)).toBe(
                `${label} refused the credential`
            )
            expect(connectionUnavailableLabel('error', provider)).toBe(
                `${label} did not answer as configured`
            )
        }
    })

    it('names every capability and what the probe actually granted', () => {
        const labels = capabilityLabels({
            repositoryRead: true,
            branchRead: false,
            webhookRegistration: true,
            statusWrite: false,
            checkRuns: true,
        })
        expect(labels).toEqual([
            { key: 'repositoryRead', label: 'Repositories', granted: true },
            { key: 'branchRead', label: 'Branches', granted: false },
            { key: 'webhookRegistration', label: 'Webhooks', granted: true },
            { key: 'statusWrite', label: 'Commit statuses', granted: false },
            { key: 'checkRuns', label: 'Check runs', granted: true },
        ])
    })

    it('separates "no secret" from "secret stored but no registration"', () => {
        expect(
            webhookState({ webhookConfigured: false, webhookUrl: null })
        ).toMatchObject({ tone: 'idle', word: 'Not configured' })
        expect(
            webhookState({ webhookConfigured: true, webhookUrl: null })
        ).toMatchObject({ tone: 'idle', word: 'Secret stored' })
        expect(
            webhookState({
                webhookConfigured: true,
                webhookUrl:
                    'https://deployer.example.com/api/webhooks/git-providers/github',
            })
        ).toMatchObject({
            tone: 'live',
            word: 'Registered',
            detail: 'https://deployer.example.com/api/webhooks/git-providers/github',
        })
    })
})

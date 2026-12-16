import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    bitbucketCodeProviderContract,
    giteaCodeProviderContract,
    githubCodeProviderContract,
    gitlabCodeProviderContract,
} from '@deployer/fleet-contracts'

import { IntegrationsClientsPort } from '../integrations.clients.port'

import { GitProvidersService } from './git-providers.service'

const BITBUCKET_ACCOUNT = {
    id: 'bb-1',
    name: 'Acme Bitbucket',
    workspace: 'acme',
    username: 'bot',
    authType: 'app_password' as const,
    isActive: true,
    status: 'ready' as const,
    webhookConfigured: true,
    webhookUrl: 'https://deployer.example.com/webhooks/bitbucket',
    lastDelivery: null,
    lastPreviewUrl: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
}

const GITHUB_APP = {
    id: 'gh-1',
    name: 'Acme GitHub',
    appId: '1234',
    clientId: 'Iv1.client',
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
}

const GITLAB_ACCOUNT = {
    id: 'gl-1',
    name: 'Acme GitLab',
    url: 'https://gitlab.example.com',
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
}

const GITEA_ACCOUNT = {
    id: 'gt-1',
    name: 'Acme Gitea',
    url: 'https://gitea.example.com',
    username: 'acme',
    isActive: true,
    webhookConfigured: false,
    webhookUrl: null,
    lastDelivery: null,
    lastPreviewUrl: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
}

type SourceOutcome =
    | { readonly ok: true; readonly apps: readonly unknown[] }
    | { readonly ok: false; readonly error: unknown }

function makeService(
    outcomes: {
        github?: SourceOutcome
        gitlab?: SourceOutcome
        gitea?: SourceOutcome
        bitbucket?: SourceOutcome
    } = {}
) {
    const success = (apps: readonly unknown[] = []): SourceOutcome => ({
        ok: true,
        apps,
    })
    const resolved: Record<string, SourceOutcome> = {
        github: outcomes.github ?? success([GITHUB_APP]),
        gitlab: outcomes.gitlab ?? success([GITLAB_ACCOUNT]),
        gitea: outcomes.gitea ?? success([GITEA_ACCOUNT]),
        bitbucket: outcomes.bitbucket ?? success([BITBUCKET_ACCOUNT]),
    }
    const clientFor = (key: string) => ({
        list: vi.fn((_input: unknown) => {
            const outcome = resolved[key]
            if (outcome === undefined) return Effect.succeed({ apps: [] })
            return outcome.ok
                ? Effect.succeed({
                      apps: outcome.apps,
                      total: outcome.apps.length,
                  })
                : Effect.fail(outcome.error)
        }),
    })
    const clients = new Map<unknown, unknown>([
        [githubCodeProviderContract, clientFor('github')],
        [gitlabCodeProviderContract, clientFor('gitlab')],
        [giteaCodeProviderContract, clientFor('gitea')],
        [bitbucketCodeProviderContract, clientFor('bitbucket')],
    ])
    const effectFor = vi.fn((_service: string, contract: unknown) =>
        clients.get(contract)
    )
    const service = new GitProvidersService.live()
    const provide = <A, E>(
        effect: Effect.Effect<A, E, IntegrationsClientsPort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(IntegrationsClientsPort, {
                    effectFor,
                } as never)
            )
        )
    return { service, provide, effectFor }
}

describe('BFF git providers list', () => {
    it('lists Bitbucket accounts alongside GitHub, GitLab and Gitea', async () => {
        const { service, provide } = makeService()

        const view = await provide(service.list())

        expect(view.bitbucketAccounts).toHaveLength(1)
        expect(view.bitbucketAccounts[0]).toMatchObject({
            id: 'bb-1',
            name: 'Acme Bitbucket',
            workspace: 'acme',
            status: 'ready',
        })
        expect(view.githubApps).toHaveLength(1)
        expect(view.gitlabAccounts).toHaveLength(1)
        expect(view.giteaAccounts).toHaveLength(1)
        expect(view.notChecked).toEqual([])
        expect(view.denied).toEqual([])
    })

    it('names a refused Bitbucket source in denied and a failed Gitea source in notChecked', async () => {
        const { service, provide } = makeService({
            bitbucket: {
                ok: false,
                error: Object.assign(new Error('forbidden'), {
                    code: 'FORBIDDEN',
                }),
            },
            gitea: {
                ok: false,
                error: new Error('gitea API failed: unavailable'),
            },
        })

        const view = await provide(service.list())

        expect(view.bitbucketAccounts).toEqual([])
        expect(view.denied).toContain('bitbucket')
        expect(view.notChecked).toContain('gitea')
        expect(view.notChecked).not.toContain('bitbucket')
        expect(view.githubApps).toHaveLength(1)
        expect(view.gitlabAccounts).toHaveLength(1)
    })
})

describe('BFF git provider detail', () => {
    it('resolves a Bitbucket account by id', async () => {
        const { service, provide } = makeService()

        const detail = await provide(service.get('bb-1'))

        expect(detail.bitbucketAccount).toMatchObject({
            id: 'bb-1',
            workspace: 'acme',
        })
        expect(detail.githubApp).toBeNull()
        expect(detail.gitlabAccount).toBeNull()
        expect(detail.giteaAccount).toBeNull()
    })

    it('reports a failed Bitbucket source as notChecked instead of 404', async () => {
        const { service, provide } = makeService({
            bitbucket: {
                ok: false,
                error: new Error('bitbucket API failed'),
            },
        })

        const detail = await provide(service.get('missing'))

        expect(detail.bitbucketAccount).toBeNull()
        expect(detail.notChecked).toContain('bitbucket')
        expect(detail.denied).toEqual([])
    })

    it('refuses an unknown id with not_found only when every source answered', async () => {
        const { service, provide } = makeService({
            github: { ok: true, apps: [] },
            gitlab: { ok: true, apps: [] },
            gitea: { ok: true, apps: [] },
            bitbucket: { ok: true, apps: [] },
        })

        const failure = await provide(Effect.flip(service.get('missing')))

        expect(failure).toMatchObject({ code: 'NOT_FOUND' })
    })
})

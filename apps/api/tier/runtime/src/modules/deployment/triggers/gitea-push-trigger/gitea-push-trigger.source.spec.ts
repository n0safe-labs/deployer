import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { TriggerServiceLinkPort } from '../deployment-trigger.ports'

import { GiteaPushTriggerSource } from './gitea-push-trigger.source'

const REPOSITORY_URL = 'https://gitea.example.com/acme/app'

/** A realistic Gitea `push` payload (the fields the source reads). */
const pushPayload = (over: Record<string, unknown> = {}) => ({
    ref: 'refs/heads/main',
    before: '95790bf891e76fee5e1747ab589903a6a1f80f22',
    after: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
    commits: [
        {
            id: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
            message: 'feat: webhook',
            added: ['apps/api/src/webhook.ts'],
            modified: [],
            removed: [],
        },
    ],
    head_commit: {
        id: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
        message: 'feat: webhook',
    },
    repository: {
        id: 15,
        full_name: 'acme/app',
        html_url: REPOSITORY_URL,
        clone_url: `${REPOSITORY_URL}.git`,
        default_branch: 'main',
    },
    ...over,
})

function setup(input: {
    providerConfig?: Record<string, unknown>
    enforcement?: {
        environment: {
            id: string
            isActive: boolean
            kind: string
            rules: Record<string, unknown> | null
            deploymentConfig: Record<string, unknown> | null
        } | null
        link: {
            isEnabled: boolean
            overrides: Record<string, unknown> | null
        } | null
    }
    triggers?: {
        name: string
        kind: string
        trigger: { source: string; sourceBranch?: string | null }
    }[]
    services?: { id: string; providerConfig: Record<string, unknown> }[]
}) {
    const services = input.services ?? [
        {
            id: 'svc-1',
            providerConfig: {
                sourceUrl: REPOSITORY_URL,
                branch: 'main',
                environment: 'production',
                ...(input.providerConfig ?? {}),
            },
        },
    ]
    const port = {
        findServicesBySourceUrl: vi.fn(() => Promise.resolve(services)),
        findEnvironmentTriggers: vi.fn(() =>
            Promise.resolve(input.triggers ?? [])
        ),
        getDeploymentEnforcementSeed: vi.fn(() =>
            Promise.resolve(
                input.enforcement ?? {
                    environment: {
                        id: 'env-1',
                        isActive: true,
                        kind: 'stable',
                        rules: { autoDeployEnabled: true },
                        deploymentConfig: null,
                    },
                    link: { isEnabled: true, overrides: null },
                }
            )
        ),
    }
    const source = new GiteaPushTriggerSource()
    const run = (payload: unknown) =>
        Effect.runPromise(
            source
                .toTriggerInput({
                    provider: 'gitea',
                    eventName: 'push',
                    payload,
                })
                .pipe(
                    Effect.provideService(TriggerServiceLinkPort, port as never)
                ) as Effect.Effect<unknown>
        )
    return { source, port, run }
}

describe('GiteaPushTriggerSource', () => {
    it('claims only gitea/push events', () => {
        const { source } = setup({})
        expect(
            source.matches({
                provider: 'gitea',
                eventName: 'push',
                payload: {},
            })
        ).toBe(true)
        expect(
            source.matches({
                provider: 'gitea',
                eventName: 'pull_request',
                payload: {},
            })
        ).toBe(false)
        expect(
            source.matches({
                provider: 'github',
                eventName: 'push',
                payload: {},
            })
        ).toBe(false)
    })

    it('deploys the tracked branch as a Gitea source with commit provenance', async () => {
        const { run } = setup({})
        expect(await run(pushPayload())).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'production',
                source: {
                    sourceType: 'gitea',
                    repositoryUrl: REPOSITORY_URL,
                    branch: 'main',
                    commitSha: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
                },
            },
        ])
    })

    it('does not deploy a branch the service does not track', async () => {
        const { run } = setup({})
        expect(
            await run(pushPayload({ ref: 'refs/heads/feature/x' }))
        ).toBeNull()
    })

    it('does not deploy when no changed file matches the watch paths', async () => {
        const { run } = setup({
            providerConfig: { watchPaths: ['apps/web/**'] },
        })
        expect(await run(pushPayload())).toBeNull()
    })

    it('deploys when a changed file matches the watch paths', async () => {
        const { run } = setup({
            providerConfig: { watchPaths: ['apps/api/**'] },
        })
        expect(await run(pushPayload())).toHaveLength(1)
    })

    it('honours the environment auto-deploy toggle', async () => {
        const { run } = setup({
            enforcement: {
                environment: {
                    id: 'env-1',
                    isActive: true,
                    kind: 'stable',
                    rules: { autoDeployEnabled: false },
                    deploymentConfig: null,
                },
                link: { isEnabled: true, overrides: null },
            },
        })
        expect(await run(pushPayload())).toBeNull()
    })

    it('honours a project branch trigger that maps a feature branch to a preview', async () => {
        const { run } = setup({
            triggers: [
                {
                    name: 'preview',
                    kind: 'preview',
                    trigger: { source: 'branch', sourceBranch: 'feature/*' },
                },
            ],
        })
        expect(await run(pushPayload({ ref: 'refs/heads/feature/x' }))).toEqual(
            [
                {
                    serviceId: 'svc-1',
                    environment: 'preview',
                    source: {
                        sourceType: 'gitea',
                        repositoryUrl: REPOSITORY_URL,
                        branch: 'feature/x',
                        commitSha: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
                    },
                },
            ]
        )
    })

    it('routes a tag push through the tag policy and ignores deleted/unlinked', async () => {
        const { run } = setup({})
        expect(await run(pushPayload({ ref: 'refs/tags/v1.0.0' }))).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'production',
                source: {
                    sourceType: 'gitea',
                    repositoryUrl: REPOSITORY_URL,
                    branch: 'v1.0.0',
                    commitSha: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
                },
            },
        ])
        expect(
            await run(
                pushPayload({
                    after: '0000000000000000000000000000000000000000',
                    head_commit: null,
                })
            )
        ).toBeNull()

        const unlinked = setup({ services: [] })
        expect(await unlinked.run(pushPayload())).toBeNull()
    })

    it('uses head_commit.id as the commit, falling back to after', async () => {
        const { run } = setup({})
        const result = (await run(pushPayload({ head_commit: null }))) as {
            source: { commitSha: string }
        }[]
        expect(result[0]?.source.commitSha).toBe(
            'da1560886d4f094c3e6c9ef40349f7d38b5d27d7'
        )
    })
})

describe('GiteaPushTriggerSource release policy', () => {
    it('does not deploy a branch or tag in manual mode', async () => {
        const { run } = setup({ providerConfig: { releaseMode: 'manual' } })
        expect(await run(pushPayload())).toBeNull()
        expect(await run(pushPayload({ ref: 'refs/tags/v1.0.0' }))).toBeNull()
    })

    it('routes a tag outside the configured tag glob to a no-match', async () => {
        const { run } = setup({
            providerConfig: { releaseMode: 'tag', releaseTag: 'v*' },
        })
        expect(await run(pushPayload({ ref: 'refs/tags/nightly' }))).toBeNull()
        expect(
            await run(pushPayload({ ref: 'refs/tags/v1.0.0' }))
        ).toHaveLength(1)
    })
})

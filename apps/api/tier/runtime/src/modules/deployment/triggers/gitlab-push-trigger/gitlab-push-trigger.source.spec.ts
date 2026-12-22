import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { TriggerServiceLinkPort } from '../deployment-trigger.ports'

import { GitlabPushTriggerSource } from './gitlab-push-trigger.source'

const PROJECT_URL = 'https://gitlab.example.com/acme/app'

/** A realistic GitLab `Push Hook` (the fields the source reads). */
const pushPayload = (over: Record<string, unknown> = {}) => ({
    object_kind: 'push',
    event_name: 'push',
    before: '95790bf891e76fee5e1747ab589903a6a1f80f22',
    after: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
    ref: 'refs/heads/main',
    checkout_sha: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
    project: {
        id: 15,
        web_url: PROJECT_URL,
        default_branch: 'main',
    },
    commits: [
        {
            id: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
            message: 'feat: webhook',
            added: ['apps/api/src/webhook.ts'],
            modified: [],
            removed: [],
        },
    ],
    repository: { homepage: PROJECT_URL },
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
                sourceUrl: PROJECT_URL,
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
    const source = new GitlabPushTriggerSource()
    const run = (payload: unknown) =>
        Effect.runPromise(
            source
                .toTriggerInput({
                    provider: 'gitlab',
                    eventName: 'push',
                    payload,
                })
                .pipe(
                    Effect.provideService(TriggerServiceLinkPort, port as never)
                ) as Effect.Effect<unknown>
        )
    return { source, port, run }
}

describe('GitlabPushTriggerSource', () => {
    it('claims only gitlab/push events', () => {
        const { source } = setup({})
        expect(
            source.matches({
                provider: 'gitlab',
                eventName: 'push',
                payload: {},
            })
        ).toBe(true)
        expect(
            source.matches({
                provider: 'gitlab',
                eventName: 'merge_request',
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

    it('deploys the tracked branch as a GitLab source with commit provenance', async () => {
        const { run } = setup({})
        expect(await run(pushPayload())).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'production',
                source: {
                    sourceType: 'gitlab',
                    repositoryUrl: PROJECT_URL,
                    branch: 'main',
                    commitSha: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
                },
            },
        ])
    })

    it('skips a service with no configured environment instead of assuming production', async () => {
        const { run, port } = setup({
            providerConfig: { environment: undefined },
        })

        expect(await run(pushPayload())).toBeNull()
        expect(port.getDeploymentEnforcementSeed).not.toHaveBeenCalled()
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
                        sourceType: 'gitlab',
                        repositoryUrl: PROJECT_URL,
                        branch: 'feature/x',
                        commitSha: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
                    },
                },
            ]
        )
    })

    it('deploys a tag push to the service environment, using the tag as the ref', async () => {
        const { run } = setup({})
        expect(await run(pushPayload({ ref: 'refs/tags/v1.0.0' }))).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'production',
                source: {
                    sourceType: 'gitlab',
                    repositoryUrl: PROJECT_URL,
                    branch: 'v1.0.0',
                    commitSha: 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7',
                },
            },
        ])
    })

    it('does not deploy a tag outside the saved tag pattern', async () => {
        const { run } = setup({ providerConfig: { tagPattern: 'v1.*' } })
        expect(await run(pushPayload({ ref: 'refs/tags/v2.0.0' }))).toBeNull()
        expect(
            await run(pushPayload({ ref: 'refs/tags/v1.2.3' }))
        ).toHaveLength(1)
    })

    it('ignores a deleted branch and an unlinked project', async () => {
        const { run } = setup({})
        expect(
            await run(
                pushPayload({
                    after: '0000000000000000000000000000000000000000',
                    checkout_sha: null,
                })
            )
        ).toBeNull()

        const unlinked = setup({ services: [] })
        expect(await unlinked.run(pushPayload())).toBeNull()
    })

    it('uses checkout_sha as the commit, falling back to after', async () => {
        const { run } = setup({})
        const result = (await run(pushPayload({ checkout_sha: null }))) as {
            source: { commitSha: string }
        }[]
        expect(result[0]?.source.commitSha).toBe(
            'da1560886d4f094c3e6c9ef40349f7d38b5d27d7'
        )
    })
})

describe('GitlabPushTriggerSource release policy', () => {
    it('does not deploy a branch or tag in manual mode', async () => {
        const { run } = setup({ providerConfig: { releaseMode: 'manual' } })
        expect(await run(pushPayload())).toBeNull()
        expect(await run(pushPayload({ ref: 'refs/tags/v1.0.0' }))).toBeNull()
    })

    it('refuses a branch outside the configured push glob', async () => {
        const { run } = setup({
            providerConfig: { releaseMode: 'push', releaseBranch: 'main' },
        })
        expect(await run(pushPayload())).toHaveLength(1)
        expect(
            await run(pushPayload({ ref: 'refs/heads/feature/x' }))
        ).toBeNull()
    })
})

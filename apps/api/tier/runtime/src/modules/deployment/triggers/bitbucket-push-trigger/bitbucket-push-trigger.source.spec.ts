import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { TriggerServiceLinkPort } from '../deployment-trigger.ports'

import { BitbucketPushTriggerSource } from './bitbucket-push-trigger.source'

const PROJECT_URL = 'https://bitbucket.org/acme/app'
const COMMIT = 'da1560886d4f094c3e6c9ef40349f7d38b5d27d7'

/** A realistic Bitbucket `repo:push` (the fields the source reads). */
const pushPayload = (over: Record<string, unknown> = {}) => ({
    push: {
        changes: [
            {
                old: {
                    type: 'branch',
                    name: 'main',
                    target: {
                        hash: '1111111111111111111111111111111111111111',
                    },
                },
                new: {
                    type: 'branch',
                    name: 'main',
                    target: {
                        type: 'commit',
                        hash: COMMIT,
                        message: 'feat: webhook',
                    },
                },
                created: false,
                closed: false,
                forced: false,
                commits: [
                    {
                        hash: COMMIT,
                        message: 'feat: webhook',
                        added: ['apps/api/src/webhook.ts'],
                        modified: [],
                        removed: [],
                    },
                ],
            },
        ],
    },
    repository: {
        uuid: '{repo-uuid}',
        full_name: 'acme/app',
        name: 'app',
        workspace: { slug: 'acme' },
        mainbranch: { name: 'main' },
        links: { html: { href: PROJECT_URL } },
    },
    actor: { display_name: 'Deploy Bot' },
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
    const source = new BitbucketPushTriggerSource()
    const run = (payload: unknown) =>
        Effect.runPromise(
            source
                .toTriggerInput({
                    provider: 'bitbucket',
                    eventName: 'push',
                    payload,
                })
                .pipe(
                    Effect.provideService(TriggerServiceLinkPort, port as never)
                ) as Effect.Effect<unknown>
        )
    return { source, port, run }
}

describe('BitbucketPushTriggerSource', () => {
    it('claims only bitbucket/push events', () => {
        const { source } = setup({})
        expect(
            source.matches({
                provider: 'bitbucket',
                eventName: 'push',
                payload: {},
            })
        ).toBe(true)
        expect(
            source.matches({
                provider: 'bitbucket',
                eventName: 'pullrequest',
                payload: {},
            })
        ).toBe(false)
        expect(
            source.matches({
                provider: 'gitlab',
                eventName: 'push',
                payload: {},
            })
        ).toBe(false)
    })

    it('deploys the tracked branch as a Bitbucket source with commit provenance', async () => {
        const { run } = setup({})
        expect(await run(pushPayload())).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'production',
                source: {
                    sourceType: 'bitbucket',
                    repositoryUrl: PROJECT_URL,
                    branch: 'main',
                    commitSha: COMMIT,
                },
            },
        ])
    })

    it('does not deploy a branch the service does not track', async () => {
        const { run } = setup({})
        const payload = pushPayload()
        payload.push.changes[0]!.new.name = 'feature/x'
        expect(await run(payload)).toBeNull()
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
        const payload = pushPayload()
        payload.push.changes[0]!.new.name = 'feature/x'
        expect(await run(payload)).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'preview',
                source: {
                    sourceType: 'bitbucket',
                    repositoryUrl: PROJECT_URL,
                    branch: 'feature/x',
                    commitSha: COMMIT,
                },
            },
        ])
    })

    it('routes a tag change through the tag policy and ignores deleted/unlinked', async () => {
        const { run } = setup({})
        const tag = pushPayload()
        tag.push.changes[0]!.new.type = 'tag'
        tag.push.changes[0]!.new.name = 'v1.0.0'
        expect(await run(tag)).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'production',
                source: {
                    sourceType: 'bitbucket',
                    repositoryUrl: PROJECT_URL,
                    branch: 'v1.0.0',
                    commitSha: COMMIT,
                },
            },
        ])

        const deleted = pushPayload()
        deleted.push.changes[0]!.new.target.hash = ''
        expect(await run(deleted)).toBeNull()

        const unlinked = setup({ services: [] })
        expect(await unlinked.run(pushPayload())).toBeNull()
    })

    it('deploys every branch change once, even in one delivery', async () => {
        const { run } = setup({})
        const payload = pushPayload()
        payload.push.changes.push({
            ...payload.push.changes[0]!,
            new: {
                type: 'branch',
                name: 'release',
                target: {
                    type: 'commit',
                    hash: '3333333333333333333333333333333333333333',
                    message: 'release',
                },
            },
        })
        const services = [
            {
                id: 'svc-1',
                providerConfig: {
                    sourceUrl: PROJECT_URL,
                    branch: null,
                    environment: 'production',
                },
            },
        ]
        const second = setup({
            services,
            triggers: [
                {
                    name: 'main',
                    kind: 'preview',
                    trigger: { source: 'branch', sourceBranch: 'main' },
                },
                {
                    name: 'release',
                    kind: 'preview',
                    trigger: { source: 'branch', sourceBranch: 'release' },
                },
            ],
        })
        expect(await second.run(payload)).toHaveLength(2)
        expect(await run(payload)).toHaveLength(1)
    })
})

describe('BitbucketPushTriggerSource release policy', () => {
    it('does not deploy a branch or tag in manual mode', async () => {
        const { run } = setup({ providerConfig: { releaseMode: 'manual' } })
        expect(await run(pushPayload())).toBeNull()
        const tag = pushPayload()
        tag.push.changes[0]!.new.type = 'tag'
        tag.push.changes[0]!.new.name = 'v1.0.0'
        expect(await run(tag)).toBeNull()
    })

    it('refuses a branch outside the configured push glob', async () => {
        const { run } = setup({
            providerConfig: { releaseMode: 'push', releaseBranch: 'main' },
        })
        expect(await run(pushPayload())).toHaveLength(1)
        const feature = pushPayload()
        feature.push.changes[0]!.new.name = 'feature/x'
        expect(await run(feature)).toBeNull()
    })
})

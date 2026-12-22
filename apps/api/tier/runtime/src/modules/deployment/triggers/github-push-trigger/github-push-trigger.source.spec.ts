import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { TriggerServiceLinkPort } from '../deployment-trigger.ports'

import { GithubPushTriggerSource } from './github-push-trigger.source'

const PROJECT_URL = 'https://github.com/acme/app'

function setup(input: { providerConfig?: Record<string, unknown> } = {}) {
    const services = [
        {
            id: 'svc-1',
            providerConfig: {
                sourceUrl: PROJECT_URL,
                environment: 'production',
                branch: 'main',
                ...(input.providerConfig ?? {}),
            },
        },
    ]
    const port = {
        findServicesBySourceUrl: vi.fn(() => Promise.resolve(services)),
        findEnvironmentTriggers: vi.fn(() => Promise.resolve([])),
        getDeploymentEnforcementSeed: vi.fn(() =>
            Promise.resolve({
                environment: {
                    id: 'env-1',
                    isActive: true,
                    kind: 'stable',
                    rules: { autoDeployEnabled: true },
                    deploymentConfig: null,
                },
                link: { isEnabled: true, overrides: null },
            })
        ),
    }
    const source = new GithubPushTriggerSource()
    const run = (payload: unknown) =>
        Effect.runPromise(
            source
                .toTriggerInput({
                    provider: 'github',
                    eventName: 'push',
                    payload,
                })
                .pipe(
                    Effect.provideService(TriggerServiceLinkPort, port as never)
                ) as Effect.Effect<unknown>
        )
    return { source, port, run }
}

const push = (over: Record<string, unknown> = {}) => ({
    ref: 'refs/heads/main',
    after: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    head_commit: { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    commits: [{ added: ['src/index.ts'] }],
    repository: { html_url: PROJECT_URL, default_branch: 'main' },
    ...over,
})

const tagPush = (tag: string, over: Record<string, unknown> = {}) =>
    push({
        ref: `refs/tags/${tag}`,
        after: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        head_commit: null,
        commits: [],
        ...over,
    })

describe('GithubPushTriggerSource', () => {
    it('claims github push events only', () => {
        const { source } = setup()
        expect(
            source.matches({
                provider: 'github',
                eventName: 'push',
                payload: {},
            })
        ).toBe(true)
        expect(
            source.matches({
                provider: 'gitlab',
                eventName: 'push',
                payload: {},
            })
        ).toBe(false)
    })

    it('deploys a branch push for a legacy service (no releaseMode)', async () => {
        const { run } = setup()
        expect(await run(push())).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: PROJECT_URL,
                    branch: 'main',
                    commitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                },
            },
        ])
    })

    it('routes refs/tags to the tag policy, not branch tracking', async () => {
        const { run } = setup({
            providerConfig: { releaseMode: 'tag', releaseTag: 'v*' },
        })
        expect(await run(tagPush('v1.2.3'))).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: PROJECT_URL,
                    branch: 'v1.2.3',
                },
            },
        ])
        expect(await run(tagPush('nightly'))).toBeNull()
    })

    it('does not deploy a tag in manual mode', async () => {
        const { run } = setup({
            providerConfig: { releaseMode: 'manual' },
        })
        expect(await run(tagPush('v1.2.3'))).toBeNull()
    })

    it('does not deploy a branch push in tag mode', async () => {
        const { run } = setup({
            providerConfig: { releaseMode: 'tag', releaseTag: 'v*' },
        })
        expect(await run(push())).toBeNull()
    })

    it('does not deploy a branch outside the push branch glob', async () => {
        const { run } = setup({
            providerConfig: { releaseMode: 'push', releaseBranch: 'main' },
        })
        expect(await run(push())).toHaveLength(1)
        expect(await run(push({ ref: 'refs/heads/feature' }))).toBeNull()
    })

    it('uses the rules environment and path filter for a branch push', async () => {
        const { run } = setup({
            providerConfig: {
                releaseMode: 'rules',
                releaseFallback: 'skip',
                releaseRules: [
                    {
                        id: 'web',
                        name: 'Web',
                        event: 'push',
                        branch: 'main',
                        paths: ['apps/web/**'],
                        action: 'deploy',
                        environment: 'staging',
                    },
                ],
            },
        })
        expect(
            await run(
                push({
                    commits: [{ added: ['apps/web/src/page.tsx'] }],
                })
            )
        ).toMatchObject([{ serviceId: 'svc-1', environment: 'staging' }])
        expect(await run(push())).toBeNull()
    })

    it('ignores a deleted ref and a non-branch/tag ref', async () => {
        const { run } = setup()
        expect(await run(push({ deleted: true }))).toBeNull()
        expect(await run(push({ ref: 'refs/notes/commits' }))).toBeNull()
    })
})

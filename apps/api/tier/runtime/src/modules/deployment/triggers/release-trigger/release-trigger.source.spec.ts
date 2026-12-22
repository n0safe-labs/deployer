import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { TriggerServiceLinkPort } from '../deployment-trigger.ports'

import { ReleaseTriggerSource } from './release-trigger.source'

const PROJECT_URL = 'https://github.com/acme/app'

function setup(input: {
    providerConfig?: Record<string, unknown>
    services?: { id: string; providerConfig: Record<string, unknown> }[]
}) {
    const services = input.services ?? [
        {
            id: 'svc-1',
            providerConfig: {
                sourceUrl: PROJECT_URL,
                environment: 'production',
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
    const source = new ReleaseTriggerSource()
    const run = (payload: unknown, eventName = 'release') =>
        Effect.runPromise(
            source
                .toTriggerInput({
                    provider: 'github',
                    eventName,
                    payload,
                })
                .pipe(
                    Effect.provideService(TriggerServiceLinkPort, port as never)
                ) as Effect.Effect<unknown>
        )
    return { source, port, run }
}

const githubRelease = (over: Record<string, unknown> = {}) => ({
    action: 'published',
    release: {
        tag_name: 'v1.2.3',
        name: 'Stable 1.2.3',
    },
    repository: { html_url: PROJECT_URL },
    ...over,
})

describe('ReleaseTriggerSource', () => {
    it('claims release events from both git providers', () => {
        const { source } = setup({})
        expect(
            source.matches({
                provider: 'github',
                eventName: 'release',
                payload: {},
            })
        ).toBe(true)
        expect(
            source.matches({
                provider: 'gitlab',
                eventName: 'release',
                payload: {},
            })
        ).toBe(true)
        expect(
            source.matches({
                provider: 'github',
                eventName: 'push',
                payload: {},
            })
        ).toBe(false)
    })

    it('deploys the released tag to the service environment', async () => {
        const { run } = setup({})
        expect(await run(githubRelease())).toEqual([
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
    })

    it('does not deploy a tag outside the saved tag pattern', async () => {
        const { run } = setup({ providerConfig: { tagPattern: 'v1.*' } })
        expect(
            await run(githubRelease({ release: { tag_name: 'v2.0.0' } }))
        ).toBeNull()
        expect(await run(githubRelease())).toHaveLength(1)
    })

    it('does not deploy a release name outside the saved release pattern', async () => {
        const { run } = setup({
            providerConfig: { releasePattern: 'Stable *' },
        })
        expect(
            await run(
                githubRelease({ release: { tag_name: 'v1.2.3', name: 'Beta' } })
            )
        ).toBeNull()
    })

    it('ignores a draft/edited action and a service with no environment', async () => {
        const { run } = setup({})
        expect(await run(githubRelease({ action: 'edited' }))).toBeNull()

        const noEnv = setup({
            services: [
                { id: 'svc-1', providerConfig: { sourceUrl: PROJECT_URL } },
            ],
        })
        expect(await noEnv.run(githubRelease())).toBeNull()
    })
})

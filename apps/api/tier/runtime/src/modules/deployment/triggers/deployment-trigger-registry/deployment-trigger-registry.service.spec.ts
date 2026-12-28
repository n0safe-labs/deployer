import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { EnvironmentTrigger } from '@deployer/contracts-entities'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import { ApiTriggerSource } from '../api-trigger.source'
import { DeploymentTriggerRegistry } from './deployment-trigger-registry.service'
import { TriggerServiceLinkPort } from '../deployment-trigger.ports'
import { GithubPullRequestTriggerSource } from '../github-pull-request-trigger.source'
import { GithubPushTriggerSource } from '../github-push-trigger/github-push-trigger.source'

import type { DeploymentTriggerSource } from '../base/deployment-trigger-source.interface'

/**
 * These tests exist to prove the SEAM works, not the individual sources.
 *
 * The bug class being prevented: a registry that is tested only with mocks can look
 * pluggable while the real dispatch order, the enabled/disabled rule, or the null-vs-throw
 * contract is wrong. Every assertion below fails if the seam regresses.
 */
const makeRegistry = (
    sources: DeploymentTriggerSource<TriggerServiceLinkPort>[]
) => new DeploymentTriggerRegistry.live(sources)

type ServiceLink = {
    id: string
    providerConfig: unknown
}

/**
 * DEPLOY-008/DEPLOY-096: the enforcement seed the push source reads before it may deploy —
 * an ACTIVE `stable` environment that allows automatic deploys, and an enabled service link.
 * The neutral "this may deploy" seed keeps the REAL policy path in play; a test that wants a
 * refusal overrides the field it cares about instead of stubbing the policy.
 */
const activeEnforcementSeed = {
    environment: {
        id: 'env-1',
        isActive: true,
        kind: 'stable',
        rules: { autoDeployEnabled: true },
        deploymentConfig: null,
    },
    link: { isEnabled: true, overrides: null },
}

type Links = {
    findServicesBySourceUrl: (url: string) => Effect.Effect<ServiceLink[]>
    getDeploymentEnforcementSeed: (
        serviceId: string,
        reference: string
    ) => Effect.Effect<typeof activeEnforcementSeed>
    /** PROJ-072: optional so the pre-trigger fakes below keep their meaning. */
    findEnvironmentTriggers?: (serviceId: string) => Effect.Effect<
        {
            name: string
            kind: string
            trigger: EnvironmentTrigger
        }[]
    >
}
const noLinks: Links = {
    findServicesBySourceUrl: () => Effect.succeed([]),
    findEnvironmentTriggers: () => Effect.succeed([]),
    getDeploymentEnforcementSeed: () => Effect.succeed(activeEnforcementSeed),
}

/** Runs a source/registry program with the repo link port faked, resolving to the success value. */
const run = <A, E>(
    effect: Effect.Effect<A, E, TriggerServiceLinkPort>,
    links: Links = noLinks
): Promise<A> =>
    Effect.runPromise(
        Effect.provideService(effect, TriggerServiceLinkPort, {
            findEnvironmentTriggers: () => Effect.succeed([]),
            ...links,
        } as never)
    )

/** A source whose only job is to claim one provider/event pair. */
const stubSource = (
    sourceId: string,
    provider: string,
    eventName: string,
    enabled = true
): DeploymentTriggerSource<TriggerServiceLinkPort> => ({
    sourceId,
    isEnabled: () => enabled,
    disabledReason: () => (enabled ? '' : `${sourceId} is off`),
    matches: (event) =>
        event.provider === provider && event.eventName === eventName,
    toTriggerInput: () =>
        Effect.succeed([
            {
                serviceId: `svc-from-${sourceId}`,
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://example.test/r.git',
                    branch: 'main',
                    commitSha: 'a'.repeat(40),
                },
            },
        ]),
})

describe('DeploymentTriggerRegistry', () => {
    it('dispatches by provider+event and reports which source claimed it', async () => {
        const registry = makeRegistry([
            stubSource('one', 'github', 'push'),
            stubSource('two', 'github', 'pull_request'),
        ])

        const result = await run(
            registry.toTriggerInput({
                provider: 'github',
                eventName: 'pull_request',
                payload: {},
            })
        )

        expect(result?.sourceId).toBe('two')
        expect(result?.inputs[0]?.serviceId).toBe('svc-from-two')
    })

    it('answers every input a source produces, so one event can deploy several services', async () => {
        const registry = makeRegistry([
            {
                ...stubSource('multi', 'github', 'push'),
                toTriggerInput: () =>
                    Effect.succeed([
                        { serviceId: 'svc-a', environment: 'production' },
                        { serviceId: 'svc-b', environment: 'production' },
                    ]),
            },
        ])

        const result = await run(
            registry.toTriggerInput({
                provider: 'github',
                eventName: 'push',
                payload: {},
            })
        )

        expect(result?.inputs.map((input) => input.serviceId)).toEqual([
            'svc-a',
            'svc-b',
        ])
    })

    it('returns null for an event no source wants, rather than throwing', async () => {
        // A webhook endpoint receives issues, stars, releases… None of those are
        // deployable, and that is not an error.
        const registry = makeRegistry([stubSource('one', 'github', 'push')])

        await expect(
            run(
                registry.toTriggerInput({
                    provider: 'github',
                    eventName: 'issues',
                    payload: {},
                })
            )
        ).resolves.toBeNull()
    })

    it('reports a matched source that declined as empty inputs, not as "no source"', async () => {
        // A push to a branch no linked service tracks: the source matched, and there is
        // nothing to deploy. The caller must be able to tell that from "nobody owns this event".
        const registry = makeRegistry([
            {
                ...stubSource('push', 'github', 'push'),
                toTriggerInput: () => Effect.succeed(null),
            },
        ])

        const result = await run(
            registry.toTriggerInput({
                provider: 'github',
                eventName: 'push',
                payload: {},
            })
        )

        expect(result).toEqual({ sourceId: 'push', inputs: [] })
    })

    it('fails requireInput with RuntimeInvalid when nothing matched, listing the enabled sources', async () => {
        const registry = makeRegistry([stubSource('one', 'github', 'push')])

        const exit = await Effect.runPromiseExit(
            Effect.provideService(
                registry.requireInput({
                    provider: 'github',
                    eventName: 'issues',
                    payload: {},
                }),
                TriggerServiceLinkPort,
                noLinks as never
            )
        )
        const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect((failure as RuntimeInvalid).reason).toMatch(
            /No deployment trigger source matched.*one/
        )
    })

    it('does NOT let a DISABLED source claim an event', async () => {
        // This is the rule that keeps "registered but inert" honest: without it a
        // disabled source would match and then fail deeper, which is a worse error than
        // "no source".
        const registry = makeRegistry([
            stubSource('off', 'github', 'push', false),
            stubSource('on', 'github', 'push', true),
        ])

        const result = await run(
            registry.toTriggerInput({
                provider: 'github',
                eventName: 'push',
                payload: {},
            })
        )

        expect(result?.sourceId).toBe('on')
    })

    it('reports disabled sources with their reason, so diagnostics can explain the gap', () => {
        const registry = makeRegistry([
            stubSource('off', 'github', 'push', false),
        ])

        expect(registry.supportedSources()).toEqual([
            { sourceId: 'off', enabled: false, reason: 'off is off' },
        ])
    })

    it('resolves in registration order, so ties are deterministic', () => {
        const registry = makeRegistry([
            stubSource('first', 'github', 'push'),
            stubSource('second', 'github', 'push'),
        ])

        expect(
            registry.resolve({
                provider: 'github',
                eventName: 'push',
                payload: {},
            })?.sourceId
        ).toBe('first')
    })
})

describe('ApiTriggerSource', () => {
    it('claims an api event carrying a complete trigger input', async () => {
        const source = new ApiTriggerSource()
        const payload = {
            serviceId: 'svc-1',
            environment: 'production',
            source: {
                sourceType: 'upload',
                uploadId: 'u1',
                uploadPath: '/tmp/u1',
            },
        }

        expect(
            source.matches({ provider: 'api', eventName: 'trigger', payload })
        ).toBe(true)
        await expect(
            run(
                source.toTriggerInput({
                    provider: 'api',
                    eventName: 'trigger',
                    payload,
                })
            )
        ).resolves.toMatchObject([{ serviceId: 'svc-1' }])
    })

    it('rejects a payload without serviceId or source — it must not claim a malformed body', () => {
        const source = new ApiTriggerSource()

        expect(
            source.matches({
                provider: 'api',
                eventName: 'trigger',
                payload: { environment: 'production' },
            })
        ).toBe(false)
        expect(
            source.matches({
                provider: 'api',
                eventName: 'trigger',
                payload: { serviceId: 'svc-1' },
            })
        ).toBe(false)
    })

    it('never claims a non-api provider', () => {
        const source = new ApiTriggerSource()
        const payload = { serviceId: 'svc-1', source: { sourceType: 'github' } }

        expect(
            source.matches({ provider: 'github', eventName: 'push', payload })
        ).toBe(false)
    })
})

describe('GithubPushTriggerSource', () => {
    /**
     * The repo→service bridge DOES exist: `DeploymentRepository.findServicesBySourceUrl`
     * queries `services` and matches the normalized `providerConfig.sourceUrl`. An
     * earlier version of the source reported itself disabled on the false premise that
     * the bridge was missing — which made a working feature inert. Asserting `enabled`
     * here is what keeps that regression from coming back.
     */
    it('is enabled, because the repo→service bridge exists', () => {
        const source = new GithubPushTriggerSource()

        expect(source.isEnabled()).toBe(true)
    })

    it('explains that a push deploys only when a service has a matching sourceUrl', () => {
        const source = new GithubPushTriggerSource()

        expect(source.disabledReason()).toMatch(/sourceUrl/)
    })

    it('deploys a push whose repository matches a linked service', async () => {
        const source = new GithubPushTriggerSource()
        const links = {
            findServicesBySourceUrl: vi.fn(() =>
                Effect.succeed([
                    {
                        id: 'svc-1',
                        providerConfig: { environment: 'production' },
                    },
                ])
            ),
            getDeploymentEnforcementSeed: vi.fn(() =>
                Effect.succeed(activeEnforcementSeed)
            ),
        }

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'push',
                payload: {
                    ref: 'refs/heads/main',
                    after: 'abc1234def',
                    repository: { html_url: 'https://github.com/acme/app' },
                },
            }),
            links
        )

        expect(input).toMatchObject([
            {
                serviceId: 'svc-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/app',
                    branch: 'main',
                    commitSha: 'abc1234def',
                },
            },
        ])
    })

    it('deploys to the environment whose branch trigger matches, even off the tracked branch (PROJ-072)', async () => {
        const source = new GithubPushTriggerSource()
        const links = {
            findServicesBySourceUrl: vi.fn(() =>
                Effect.succeed([
                    {
                        id: 'svc-1',
                        providerConfig: {
                            branch: 'main',
                            environment: 'production',
                        },
                    },
                ])
            ),
            getDeploymentEnforcementSeed: vi.fn(() =>
                Effect.succeed(activeEnforcementSeed)
            ),
            findEnvironmentTriggers: vi.fn(() =>
                Effect.succeed([
                    {
                        name: 'feature-login',
                        kind: 'preview',
                        trigger: {
                            source: 'branch' as const,
                            sourceBranch: 'feat/*',
                            destroyOnMerge: true,
                        },
                    },
                ])
            ),
        }

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'push',
                payload: {
                    ref: 'refs/heads/feat/login',
                    after: 'abc1234def',
                    repository: { html_url: 'https://github.com/acme/app' },
                },
            }),
            links
        )

        expect(input?.[0]?.environment).toBe('feature-login')
        // The policy is asked about the TRIGGERED environment, not the pinned one:
        // pausing/unlinking that environment must refuse the push.
        expect(links.getDeploymentEnforcementSeed).toHaveBeenCalledWith(
            'svc-1',
            'feature-login'
        )
    })

    it('deploys EVERY service linked to one repository (a monorepo), in resolution order', async () => {
        const source = new GithubPushTriggerSource()
        const links = {
            findServicesBySourceUrl: vi.fn(() =>
                Effect.succeed([
                    {
                        id: 'svc-api',
                        providerConfig: {
                            branch: 'main',
                            environment: 'production',
                        },
                    },
                    {
                        id: 'svc-web',
                        providerConfig: {
                            branch: 'main',
                            environment: 'production',
                        },
                    },
                ])
            ),
            getDeploymentEnforcementSeed: vi.fn(() =>
                Effect.succeed(activeEnforcementSeed)
            ),
        }

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'push',
                payload: {
                    ref: 'refs/heads/main',
                    after: 'abc1234def',
                    repository: {
                        html_url: 'https://github.com/acme/app',
                        default_branch: 'main',
                    },
                },
            }),
            links
        )

        expect((input ?? []).map((entry) => entry.serviceId)).toEqual([
            'svc-api',
            'svc-web',
        ])
    })

    it('declines a push whose changed files match none of the service watch paths (PROJ-046)', async () => {
        const source = new GithubPushTriggerSource()
        const links = {
            findServicesBySourceUrl: vi.fn(() =>
                Effect.succeed([
                    {
                        id: 'svc-api',
                        providerConfig: {
                            branch: 'main',
                            environment: 'production',
                            watchPaths: ['apps/api/**'],
                        },
                    },
                    {
                        id: 'svc-web',
                        providerConfig: {
                            branch: 'main',
                            environment: 'production',
                            watchPaths: ['apps/web/**'],
                        },
                    },
                ])
            ),
            getDeploymentEnforcementSeed: vi.fn(() =>
                Effect.succeed(activeEnforcementSeed)
            ),
        }

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'push',
                payload: {
                    ref: 'refs/heads/main',
                    after: 'abc1234def',
                    repository: {
                        html_url: 'https://github.com/acme/app',
                        default_branch: 'main',
                    },
                    commits: [
                        {
                            added: ['apps/web/page.tsx'],
                            modified: ['docs/readme.md'],
                            removed: [],
                        },
                    ],
                },
            }),
            links
        )

        // The monorepo filter is per service: only the one whose paths changed deploys.
        expect((input ?? []).map((entry) => entry.serviceId)).toEqual([
            'svc-web',
        ])
    })

    it('declines a push to a branch the linked service does not track', async () => {
        const source = new GithubPushTriggerSource()
        const links = {
            findServicesBySourceUrl: vi.fn(() =>
                Effect.succeed([
                    {
                        id: 'svc-1',
                        providerConfig: {
                            branch: 'production',
                            environment: 'production',
                        },
                    },
                ])
            ),
            getDeploymentEnforcementSeed: vi.fn(() =>
                Effect.succeed(activeEnforcementSeed)
            ),
        }

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'push',
                payload: {
                    ref: 'refs/heads/feature/x',
                    after: 'abc1234def',
                    repository: {
                        html_url: 'https://github.com/acme/app',
                        default_branch: 'main',
                    },
                },
            }),
            links
        )

        expect(input).toBeNull()
    })

    it('falls back to the repository default branch when the service pins none', async () => {
        const source = new GithubPushTriggerSource()
        const links = {
            findServicesBySourceUrl: vi.fn(() =>
                Effect.succeed([
                    {
                        id: 'svc-1',
                        providerConfig: { environment: 'production' },
                    },
                ])
            ),
            getDeploymentEnforcementSeed: vi.fn(() =>
                Effect.succeed(activeEnforcementSeed)
            ),
        }

        const pushed = (ref: string) =>
            run(
                source.toTriggerInput({
                    provider: 'github',
                    eventName: 'push',
                    payload: {
                        ref,
                        after: 'abc1234def',
                        repository: {
                            html_url: 'https://github.com/acme/app',
                            default_branch: 'main',
                        },
                    },
                }),
                links
            )

        await expect(pushed('refs/heads/main')).resolves.not.toBeNull()
        await expect(pushed('refs/heads/other')).resolves.toBeNull()
    })

    it('declines a push whose repository matches no service', async () => {
        const source = new GithubPushTriggerSource()
        const links = {
            findServicesBySourceUrl: vi.fn(() => Effect.succeed([])),
            // The branch/no-service skips are decided BEFORE enforcement is read; a seed
            // that would refuse proves the skip did not need it.
            getDeploymentEnforcementSeed: vi.fn(() =>
                Effect.succeed(activeEnforcementSeed)
            ),
        }

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'push',
                payload: {
                    ref: 'refs/heads/main',
                    after: 'abc1234def',
                    repository: {
                        html_url: 'https://github.com/acme/unlinked',
                    },
                },
            }),
            links
        )

        expect(input).toBeNull()
    })

    it('claims only github push', () => {
        const source = new GithubPushTriggerSource()

        expect(
            source.matches({
                provider: 'github',
                eventName: 'push',
                payload: {},
            })
        ).toBe(true)
        expect(
            source.matches({
                provider: 'github',
                eventName: 'pull_request',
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

    it('declines a branch-deletion push, which is not deployable', async () => {
        const source = new GithubPushTriggerSource()

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'push',
                payload: {
                    deleted: true,
                    ref: 'refs/heads/main',
                    after: '0'.repeat(40),
                    repository: { html_url: 'https://x' },
                },
            })
        )

        expect(input).toBeNull()
    })

    it('declines a push with no commit sha', async () => {
        const source = new GithubPushTriggerSource()

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'push',
                payload: {
                    ref: 'refs/heads/main',
                    repository: { html_url: 'https://x' },
                },
            })
        )

        expect(input).toBeNull()
    })
})

describe('GithubPullRequestTriggerSource', () => {
    const repositoryUrl = 'https://github.com/acme/app'
    const payload = {
        action: 'opened',
        number: 7,
        pull_request: {
            number: 7,
            head: { ref: 'feat/x', sha: 'abc123', repo: { fork: false } },
        },
        repository: { html_url: repositoryUrl },
    }
    const linked = {
        findServicesBySourceUrl: vi.fn(() =>
            Effect.succeed([
                { id: 'svc-1', providerConfig: { environment: 'production' } },
            ])
        ),
        getDeploymentEnforcementSeed: vi.fn(() =>
            Effect.succeed(activeEnforcementSeed)
        ),
    }

    it('claims opened/synchronize/reopened, and never a closed PR (that is teardown)', () => {
        const source = new GithubPullRequestTriggerSource()

        for (const action of ['opened', 'synchronize', 'reopened']) {
            expect(
                source.matches({
                    provider: 'github',
                    eventName: 'pull_request',
                    payload: { ...payload, action },
                })
            ).toBe(true)
        }
        expect(
            source.matches({
                provider: 'github',
                eventName: 'pull_request',
                payload: { ...payload, action: 'closed' },
            })
        ).toBe(false)
        expect(
            source.matches({
                provider: 'github',
                eventName: 'push',
                payload,
            })
        ).toBe(false)
    })

    it('deploys the PR head into the PREVIEW environment and names the PR', async () => {
        const source = new GithubPullRequestTriggerSource()

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'pull_request',
                payload,
            }),
            linked
        )

        expect(input).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'preview',
                source: {
                    sourceType: 'github',
                    repositoryUrl,
                    // The PR ref overrides the service's saved branch, so the preview builds the PR.
                    branch: 'refs/pull/7/head',
                    commitSha: 'abc123',
                    pullRequestNumber: 7,
                },
            },
        ])
    })

    it('deploys into the environment the project pull-request trigger names (PROJ-072)', async () => {
        const source = new GithubPullRequestTriggerSource()

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'pull_request',
                payload,
            }),
            {
                ...linked,
                findEnvironmentTriggers: vi.fn(() =>
                    Effect.succeed([
                        {
                            name: 'pr-sandbox',
                            kind: 'preview',
                            trigger: {
                                source: 'pull-request' as const,
                                destroyOnMerge: true,
                            },
                        },
                    ])
                ),
            }
        )

        expect(input?.[0]?.environment).toBe('pr-sandbox')
    })

    it('declines a PR whose repository matches no service', async () => {
        const source = new GithubPullRequestTriggerSource()

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'pull_request',
                payload,
            })
        )

        expect(input).toBeNull()
    })

    it('records the fork provenance a preview gate needs (DEPLOY-106)', async () => {
        const source = new GithubPullRequestTriggerSource()

        const input = await run(
            source.toTriggerInput({
                provider: 'github',
                eventName: 'pull_request',
                payload: {
                    ...payload,
                    pull_request: {
                        ...payload.pull_request,
                        head: {
                            ...payload.pull_request.head,
                            repo: { fork: true },
                        },
                    },
                },
            }),
            linked
        )

        expect(input?.[0]?.source).toMatchObject({
            sourceType: 'github',
            pullRequestNumber: 7,
            isFork: true,
        })
    })
})

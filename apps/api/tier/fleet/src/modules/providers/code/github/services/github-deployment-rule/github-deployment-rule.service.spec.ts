import { Cause, Effect, Exit } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    GithubDeploymentRules,
    type GithubDeploymentRulesShape,
} from '@/core/ports/github-deployment-rules.port'

import {
    GithubDeploymentRuleService,
    globMatch,
} from './github-deployment-rule.service'

const rule = (overrides: Record<string, unknown> = {}) => ({
    id: 'r1',
    name: 'main only',
    priority: 1,
    isActive: true,
    event: 'pull_request',
    branchPattern: null,
    tagPattern: null,
    pathConditions: null,
    customCondition: null,
    action: 'preview',
    deploymentStrategy: null,
    bypassCache: false,
    ...overrides,
})

describe('globMatch', () => {
    it('matches literal paths and single-segment star', () => {
        expect(globMatch('src/index.ts', 'src/index.ts')).toBe(true)
        expect(globMatch('src/*.ts', 'src/index.ts')).toBe(true)
        expect(globMatch('src/*.ts', 'src/deep/index.ts')).toBe(false)
        expect(globMatch('src/index.ts', 'src/index.js')).toBe(false)
    })

    it('matches any depth with **', () => {
        expect(globMatch('**', 'anything/at/all.md')).toBe(true)
        expect(globMatch('docs/**', 'docs/a/b/c.md')).toBe(true)
        expect(globMatch('docs/**', 'src/docs/a.md')).toBe(false)
        expect(globMatch('**/*.spec.ts', 'a/b/c.spec.ts')).toBe(true)
    })

    it('matches several stars inside one segment', () => {
        expect(globMatch('pkg-*-x', 'pkg-123-x')).toBe(true)
        expect(globMatch('pkg-*-x', 'pkg-123-y')).toBe(false)
    })
})

describe('GithubDeploymentRuleService', () => {
    const findActiveByProjectId = vi.fn()
    const recordTriggerState = vi.fn(() => Effect.void)
    // The fake needs nothing from the context beyond what is provided here.
    const service = provideTo(
        new GithubDeploymentRuleService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(GithubDeploymentRules, {
                    findActiveByProjectId,
                    recordTriggerState,
                } as unknown as GithubDeploymentRulesShape)
            ) as Effect.Effect<unknown>
    )

    beforeEach(() => {
        vi.clearAllMocks()
        findActiveByProjectId.mockReturnValue(Effect.succeed([]))
    })

    it('deploys when the project has no rules at all', async () => {
        const result = await Effect.runPromise(
            service.resolveAction({
                projectId: 'p1',
                event: 'pull_request',
                branch: 'main',
            })
        )
        expect(result).toEqual({ action: 'deploy', reason: 'no_rules' })
        expect(findActiveByProjectId).toHaveBeenCalledWith('p1')
    })

    it("answers the first matching rule's action, with the rule that decided", async () => {
        findActiveByProjectId.mockReturnValue(
            Effect.succeed([
                rule({ id: 'r2', name: 'skip docs', action: 'skip' }),
                rule(),
            ])
        )

        const result = await Effect.runPromise(
            service.resolveAction({
                projectId: 'p1',
                event: 'pull_request',
                branch: 'main',
            })
        )

        expect(result).toMatchObject({
            action: 'skip',
            reason: 'rule:skip docs',
            rule: { id: 'r2', name: 'skip docs', bypassCache: false },
        })
    })

    it('ignores a rule written for another event', async () => {
        findActiveByProjectId.mockReturnValue(
            Effect.succeed([rule({ event: 'push', action: 'skip' })])
        )

        const result = await Effect.runPromise(
            service.resolveAction({
                projectId: 'p1',
                event: 'pull_request',
                branch: 'main',
            })
        )

        expect(result.action).toBe('skip')
    })

    it('matches a branch by glob and by regex:, and not by another branch', async () => {
        findActiveByProjectId.mockReturnValue(
            Effect.succeed([
                rule({ branchPattern: 'release/*', action: 'skip' }),
            ])
        )
        expect(
            (
                await Effect.runPromise(
                    service.resolveAction({
                        projectId: 'p1',
                        event: 'pull_request',
                        branch: 'release/1.0',
                    })
                )
            ).action
        ).toBe('skip')
        expect(
            (
                await Effect.runPromise(
                    service.resolveAction({
                        projectId: 'p1',
                        event: 'pull_request',
                        branch: 'feat/x',
                    })
                )
            ).action
        ).toBe('skip')

        findActiveByProjectId.mockReturnValue(
            Effect.succeed([
                rule({ branchPattern: 'regex:^feat/', action: 'skip' }),
            ])
        )
        expect(
            (
                await Effect.runPromise(
                    service.resolveAction({
                        projectId: 'p1',
                        event: 'pull_request',
                        branch: 'feat/x',
                    })
                )
            ).action
        ).toBe('skip')

        findActiveByProjectId.mockReturnValue(
            Effect.succeed([rule({ branchPattern: 'regex:(', action: 'skip' })])
        )
        expect(
            (
                await Effect.runPromise(
                    service.resolveAction({
                        projectId: 'p1',
                        event: 'pull_request',
                        branch: 'feat/x',
                    })
                )
            ).action
        ).toBe('skip')
    })

    it('evaluates path conditions against the changed files', async () => {
        findActiveByProjectId.mockReturnValue(
            Effect.succeed([
                rule({
                    action: 'skip',
                    pathConditions: { include: ['docs/**'] },
                }),
            ])
        )

        const docsOnly = await Effect.runPromise(
            service.resolveAction({
                projectId: 'p1',
                event: 'pull_request',
                branch: 'main',
                changedFiles: ['docs/a.md'],
            })
        )
        const code = await Effect.runPromise(
            service.resolveAction({
                projectId: 'p1',
                event: 'pull_request',
                branch: 'main',
                changedFiles: ['src/a.ts'],
            })
        )

        expect(docsOnly).toMatchObject({
            action: 'skip',
            reason: 'rule:main only',
        })
        expect(code).toMatchObject({
            action: 'skip',
            reason: 'no_rule_matched',
        })
    })

    it('treats exclude as a watch path: a change outside it matches, one inside does not', async () => {
        findActiveByProjectId.mockReturnValue(
            Effect.succeed([
                rule({
                    event: 'push',
                    action: 'skip',
                    pathConditions: { exclude: ['src/**'] },
                }),
            ])
        )

        const docsOnly = await Effect.runPromise(
            service.resolveAction({
                projectId: 'p1',
                event: 'push',
                branch: 'main',
                changedFiles: ['docs/a.md'],
            })
        )
        const code = await Effect.runPromise(
            service.resolveAction({
                projectId: 'p1',
                event: 'push',
                branch: 'main',
                changedFiles: ['src/a.ts', 'docs/a.md'],
            })
        )

        expect(docsOnly).toMatchObject({
            action: 'skip',
            reason: 'rule:main only',
        })
        expect(code).toMatchObject({
            action: 'skip',
            reason: 'no_rule_matched',
        })
    })

    it('matches a release by tag and release name, and records the trigger state', async () => {
        findActiveByProjectId.mockReturnValue(
            Effect.succeed([
                rule({
                    event: 'release',
                    tagPattern: 'v*',
                    releasePattern: 'Stable *',
                    action: 'deploy',
                }),
            ])
        )

        const matched = await Effect.runPromise(
            service.resolveAction({
                projectId: 'p1',
                event: 'release',
                tag: 'v1.2.3',
                releaseName: 'Stable 1.2.3',
            })
        )
        expect(matched).toMatchObject({
            action: 'deploy',
            reason: 'rule:main only',
        })
        expect(recordTriggerState).toHaveBeenCalledWith(
            'r1',
            expect.objectContaining({
                lastMatchedRef: 'v1.2.3',
                lastOutcome: 'deployed',
            })
        )

        const wrongName = await Effect.runPromise(
            service.resolveAction({
                projectId: 'p1',
                event: 'release',
                tag: 'v1.2.3',
                releaseName: 'Beta 1.2.3',
            })
        )
        expect(wrongName).toMatchObject({ reason: 'no_rule_matched' })
    })

    it('does not fire a schedule rule that has no schedule', async () => {
        findActiveByProjectId.mockReturnValue(
            Effect.succeed([rule({ event: 'schedule', action: 'deploy' })])
        )
        const result = await Effect.runPromise(
            service.resolveAction({ projectId: 'p1', event: 'schedule' })
        )
        expect(result).toMatchObject({ reason: 'no_rule_matched' })
    })

    it("lets the repository's failure through, for the host to translate", async () => {
        const failure = new Error('db down')
        findActiveByProjectId.mockReturnValue(Effect.fail(failure))

        const exit = await Effect.runPromiseExit(
            service.resolveAction({ projectId: 'p1', event: 'pull_request' })
        )

        expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(failure)
    })
})

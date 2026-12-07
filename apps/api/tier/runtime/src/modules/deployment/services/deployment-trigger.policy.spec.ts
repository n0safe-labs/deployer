import { describe, expect, it } from 'vitest'

import {
    evaluateDeploymentTriggerPolicy,
    type DeploymentEnvironmentFacts,
    type DeploymentLinkFacts,
    type DeploymentTriggerPolicyInput,
} from './deployment-trigger.policy'

const activeEnvironment = (
    facts: Partial<DeploymentEnvironmentFacts> = {}
): DeploymentEnvironmentFacts => ({
    isActive: true,
    kind: 'stable',
    rules: { autoDeployEnabled: true },
    deploymentConfig: null,
    ...facts,
})

const linked = (
    facts: Partial<DeploymentLinkFacts> = {}
): DeploymentLinkFacts => ({
    isEnabled: true,
    overrides: null,
    ...facts,
})

const github = {
    sourceUrl: 'https://github.com/acme/app',
    branch: 'main',
    autoSyncEnabled: true,
    webhookEnabled: true,
}

const input = (
    facts: Partial<DeploymentTriggerPolicyInput> = {}
): DeploymentTriggerPolicyInput => ({
    origin: 'manual',
    environmentName: 'production',
    environment: activeEnvironment(),
    link: linked(),
    providerConfig: github,
    branch: null,
    ...facts,
})

/** The refusal code a decision carries, or null when it allows the deploy. */
function refused(decision: ReturnType<typeof evaluateDeploymentTriggerPolicy>) {
    return decision.allowed ? null : decision.code
}

describe('evaluateDeploymentTriggerPolicy (DEPLOY-008/DEPLOY-096)', () => {
    it('allows a manual deploy to an active, enabled environment', () => {
        expect(evaluateDeploymentTriggerPolicy(input())).toEqual({
            allowed: true,
            overrides: {},
        })
    })

    it('refuses a target environment that does not exist', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({ environment: null })
        )

        expect(refused(decision)).toBe('environment_not_found')
        expect(decision.allowed).toBe(false)
        if (!decision.allowed) {
            expect(decision.reason).toContain("'production'")
        }
    })

    it('refuses a paused environment for a person as well as a push', () => {
        for (const origin of ['manual', 'event'] as const) {
            const decision = evaluateDeploymentTriggerPolicy(
                input({
                    origin,
                    environment: activeEnvironment({ isActive: false }),
                })
            )

            expect(refused(decision)).toBe('environment_inactive')
        }
    })

    it('refuses a service whose link to the environment is disabled', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({ link: linked({ isEnabled: false }) })
        )

        expect(refused(decision)).toBe('environment_link_disabled')
    })

    it('refuses a service switched off by its link override', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({
                link: linked({
                    isEnabled: true,
                    overrides: { disabled: true },
                }),
            })
        )

        expect(refused(decision)).toBe('environment_link_disabled')
        if (!decision.allowed) {
            expect(decision.reason).toContain('override')
        }
    })

    it('refuses a push when the environment disables automatic deploys', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({
                origin: 'event',
                environment: activeEnvironment({
                    rules: { autoDeployEnabled: false },
                }),
            })
        )

        expect(refused(decision)).toBe('auto_deploy_disabled')
    })

    it('applies the automatic-deploy switch to an image auto-update', () => {
        expect(
            refused(
                evaluateDeploymentTriggerPolicy(
                    input({
                        origin: 'auto-update',
                        environment: activeEnvironment({
                            rules: { autoDeployEnabled: false },
                        }),
                    })
                )
            )
        ).toBe('auto_deploy_disabled')
    })

    it('does not apply git provider toggles to an image auto-update', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({
                origin: 'auto-update',
                providerConfig: {
                    ...github,
                    webhookEnabled: false,
                    autoSyncEnabled: false,
                    branch: 'release',
                },
                branch: 'main',
            })
        )

        expect(decision.allowed).toBe(true)
    })

    it('still allows a manual deploy when automatic deploys are disabled', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({
                origin: 'manual',
                environment: activeEnvironment({
                    rules: { autoDeployEnabled: false },
                }),
            })
        )

        expect(decision.allowed).toBe(true)
    })

    it('refuses a push when the service has webhooks disabled', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({
                origin: 'event',
                providerConfig: { ...github, webhookEnabled: false },
            })
        )

        expect(refused(decision)).toBe('webhook_disabled')
    })

    it('refuses a push when the service has auto-sync disabled', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({
                origin: 'event',
                providerConfig: { ...github, autoSyncEnabled: false },
            })
        )

        expect(refused(decision)).toBe('auto_sync_disabled')
    })

    it('refuses a push to a branch the service does not track', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({ origin: 'event', branch: 'feature/x' })
        )

        expect(refused(decision)).toBe('branch_not_tracked')
        if (!decision.allowed) {
            expect(decision.reason).toContain('feature/x')
            expect(decision.reason).toContain('main')
        }
    })

    it('allows a push to the tracked branch, and a manual deploy to any branch', () => {
        expect(
            evaluateDeploymentTriggerPolicy(
                input({ origin: 'event', branch: 'main' })
            ).allowed
        ).toBe(true)
        expect(
            evaluateDeploymentTriggerPolicy(
                input({ origin: 'manual', branch: 'feature/x' })
            ).allowed
        ).toBe(true)
    })

    it('does not pin a preview environment to the tracked branch', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({
                origin: 'event',
                environmentName: 'preview',
                environment: activeEnvironment({ kind: 'preview' }),
                branch: 'feature/pt-123',
            })
        )

        expect(decision.allowed).toBe(true)
    })

    it('applies the link overrides the plan consumes to the effective config', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({
                link: linked({
                    overrides: {
                        replicas: { min: 2, max: 4 },
                        strategy: 'blue-green',
                        providerRefOverride: 'ignored-for-now',
                    },
                }),
            })
        )

        expect(decision).toEqual({
            allowed: true,
            overrides: {
                replicas: { min: 2, max: 4 },
                deploymentStrategy: 'blue-green',
            },
        })
    })

    it('treats an absent link or absent provider flags as "no explicit choice"', () => {
        const decision = evaluateDeploymentTriggerPolicy(
            input({ origin: 'event', link: null, providerConfig: null })
        )

        expect(decision.allowed).toBe(true)
    })

    describe('watch paths (PROJ-046 / DEPLOY-041)', () => {
        const watched = { ...github, watchPaths: ['apps/api/**'] }

        it('refuses a push that touched none of the service paths', () => {
            const decision = evaluateDeploymentTriggerPolicy(
                input({
                    origin: 'event',
                    branch: 'main',
                    providerConfig: watched,
                    changedFiles: ['apps/web/page.tsx', 'docs/readme.md'],
                })
            )

            expect(refused(decision)).toBe('watch_paths_unmatched')
            if (!decision.allowed) {
                expect(decision.reason).toContain('apps/api/**')
            }
        })

        it('allows a push that touched a watched path', () => {
            const decision = evaluateDeploymentTriggerPolicy(
                input({
                    origin: 'event',
                    branch: 'main',
                    providerConfig: watched,
                    changedFiles: ['apps/web/page.tsx', 'apps/api/index.ts'],
                })
            )

            expect(decision.allowed).toBe(true)
        })

        it('never refuses a manual deploy, which names no files', () => {
            const decision = evaluateDeploymentTriggerPolicy(
                input({
                    origin: 'manual',
                    providerConfig: watched,
                    changedFiles: ['apps/web/page.tsx'],
                })
            )

            expect(decision.allowed).toBe(true)
        })

        it('deploys when the push does not name its files, rather than silently dropping it', () => {
            const decision = evaluateDeploymentTriggerPolicy(
                input({
                    origin: 'event',
                    branch: 'main',
                    providerConfig: watched,
                    changedFiles: [],
                })
            )

            expect(decision.allowed).toBe(true)
        })

        it('deploys every push when no watch list is saved', () => {
            const decision = evaluateDeploymentTriggerPolicy(
                input({
                    origin: 'event',
                    branch: 'main',
                    providerConfig: { ...github, watchPaths: [] },
                    changedFiles: ['apps/web/page.tsx'],
                })
            )

            expect(decision.allowed).toBe(true)
        })
    })
})

import { randomUUID } from 'node:crypto'

import { Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    SloRollbackAction,
    SloRollbackOutcome,
    SloRollbackPolicy,
} from '@deployer/runtime-contracts/modules/observability/slo-rollback'

import { RuntimeConflict } from '../../../core/runtime.errors'
import { SloRollbackExecutor } from './slo-rollback.executor'
import { SloRollbackDeploymentPort } from './slo-rollback.ports'
import {
    SloRollbackRepository,
    type SloRollbackDeploymentCandidate,
    type SloRollbackNewActionRecord,
    type SloRollbackNewPolicyRecord,
} from './slo-rollback.repository'
import { SloRollbackService } from './slo-rollback.service'
import { SloRollbackWorker } from './slo-rollback.worker'

const NOW = new Date('2026-12-16T12:00:00.000Z')
const ORG = 'org-a'
const OTHER_ORG = 'org-b'
const SERVICE = '11111111-1111-4111-8111-111111111111'
const OTHER_SERVICE = '11111111-1111-4111-8111-111111111112'
const CURRENT = '22222222-2222-4222-8222-222222222222'
const PRIOR = '33333333-3333-4333-8333-333333333333'
const ROLLBACK = '44444444-4444-4444-8444-444444444444'

const objective = {
    metric: 'http.request.good',
    comparator: 'gte' as const,
    threshold: 1,
    target: 0.999,
}

const windows = [{ windowSeconds: 3_600, burnRateThreshold: 14.4 }]

function createInput(overrides: Record<string, unknown> = {}) {
    return {
        organizationId: ORG,
        serviceId: SERVICE,
        environment: 'production',
        enabled: true,
        objective,
        windows,
        cooldownSeconds: 1_800,
        minRequests: 50,
        maxRollbacksPerDeployment: 1 as const,
        actorId: 'user-1',
        ...overrides,
    } as never
}

function actionRecord(
    input: SloRollbackNewActionRecord,
    overrides: Partial<SloRollbackAction> = {}
): SloRollbackAction {
    const createdAt = input.now.toISOString()
    return {
        id: randomUUID(),
        organizationId: input.organizationId,
        policyId: input.policyId,
        serviceId: input.serviceId,
        environment: input.environment,
        trigger: input.trigger,
        status: input.status,
        rollbackAttempt: input.rollbackAttempt,
        fromDeploymentId: input.fromDeploymentId,
        targetDeploymentId: input.targetDeploymentId,
        rollbackDeploymentId: input.rollbackDeploymentId ?? null,
        reason: input.reason,
        actorId: input.actorId,
        details: input.details,
        createdAt,
        updatedAt: createdAt,
        ...overrides,
    }
}

class FakeRepository {
    policies = new Map<string, SloRollbackPolicy>()
    actions: SloRollbackAction[] = []
    deployments: SloRollbackDeploymentCandidate[] = []
    windowStats: (input: { serviceId: string; environment: string }) => {
        samples: number
        good: number
    } = () => ({ samples: 0, good: 0 })
    forceClaimConflict = false
    now = NOW
    listEnabled = vi.fn(async (input: { limit: number }) =>
        [...this.policies.values()]
            .filter((policy) => policy.enabled)
            .slice(0, input.limit)
    )
    readWindowStats = vi.fn(
        async (input: { serviceId: string; environment: string }) =>
            this.windowStats(input)
    )

    async listPolicies(input: {
        organizationId: string
        serviceId: string
        environment?: string
    }) {
        return [...this.policies.values()].filter(
            (policy) =>
                policy.organizationId === input.organizationId &&
                policy.serviceId === input.serviceId &&
                (input.environment === undefined ||
                    policy.environment === input.environment)
        )
    }

    async getPolicy(input: { organizationId: string; policyId: string }) {
        return (
            this.policies.get(`${input.organizationId}:${input.policyId}`) ??
            null
        )
    }

    async createPolicy(
        input: SloRollbackNewPolicyRecord
    ): Promise<SloRollbackPolicy | null> {
        const duplicate = await this.listPolicies({
            organizationId: input.organizationId,
            serviceId: input.serviceId,
            environment: input.environment,
        })
        if (duplicate.length > 0) return null
        const at = input.now.toISOString()
        const policy: SloRollbackPolicy = {
            id: randomUUID(),
            organizationId: input.organizationId,
            serviceId: input.serviceId,
            environment: input.environment,
            enabled: input.enabled,
            objective: input.objective,
            windows: [...input.windows],
            cooldownSeconds: input.cooldownSeconds,
            minRequests: input.minRequests,
            maxRollbacksPerDeployment: 1,
            createdBy: input.actorId,
            updatedBy: input.actorId,
            createdAt: at,
            updatedAt: at,
        }
        this.policies.set(`${policy.organizationId}:${policy.id}`, policy)
        return policy
    }

    async updatePolicy(input: {
        policyId: string
        organizationId: string
        enabled: boolean
        objective: SloRollbackPolicy['objective']
        windows: readonly SloRollbackPolicy['windows'][number][]
        cooldownSeconds: number
        minRequests: number
        actorId: string | null
        now: Date
    }): Promise<SloRollbackPolicy | null> {
        const key = `${input.organizationId}:${input.policyId}`
        const existing = this.policies.get(key)
        if (existing === undefined) return null
        const updated: SloRollbackPolicy = {
            ...existing,
            enabled: input.enabled,
            objective: input.objective,
            windows: [...input.windows],
            cooldownSeconds: input.cooldownSeconds,
            minRequests: input.minRequests,
            updatedBy: input.actorId,
            updatedAt: input.now.toISOString(),
        }
        this.policies.set(key, updated)
        return updated
    }

    async deletePolicy(input: {
        organizationId: string
        policyId: string
    }): Promise<boolean> {
        return this.policies.delete(`${input.organizationId}:${input.policyId}`)
    }

    async listEnabledPolicies(input: { limit: number }) {
        return this.listEnabled(input)
    }

    async findLatestSuccessfulDeployments(input: {
        limit?: number
    }): Promise<readonly SloRollbackDeploymentCandidate[]> {
        return this.deployments.slice(0, input.limit ?? 2)
    }

    async insertAction(
        input: SloRollbackNewActionRecord
    ): Promise<SloRollbackAction> {
        const action = actionRecord(input)
        this.actions.push(action)
        return action
    }

    async claimRollbackAction(
        input: SloRollbackNewActionRecord
    ): Promise<SloRollbackAction | null> {
        if (this.forceClaimConflict) return null
        const duplicate = this.actions.some(
            (action) =>
                action.organizationId === input.organizationId &&
                action.rollbackAttempt &&
                action.fromDeploymentId === input.fromDeploymentId
        )
        if (duplicate) return null
        return this.insertAction({
            ...input,
            rollbackAttempt: true,
            status: 'rollback_claimed',
        })
    }

    async finishAction(input: {
        organizationId: string
        actionId: string
        status: SloRollbackOutcome
        rollbackDeploymentId?: string | null
        reason: string | null
        details: Record<string, unknown>
        now: Date
    }): Promise<SloRollbackAction | null> {
        const index = this.actions.findIndex(
            (action) =>
                action.id === input.actionId &&
                action.organizationId === input.organizationId
        )
        const existing = this.actions[index]
        if (existing === undefined) return null
        const updated: SloRollbackAction = {
            ...existing,
            status: input.status,
            rollbackDeploymentId: input.rollbackDeploymentId ?? null,
            reason: input.reason,
            details: input.details,
            updatedAt: input.now.toISOString(),
        }
        this.actions[index] = updated
        return updated
    }

    async countRollbackAttempts(input: {
        organizationId: string
        fromDeploymentId: string
    }): Promise<number> {
        return this.actions.filter(
            (action) =>
                action.organizationId === input.organizationId &&
                action.rollbackAttempt &&
                action.fromDeploymentId === input.fromDeploymentId
        ).length
    }

    async findLastRollbackAttempt(input: {
        organizationId: string
        policyId: string
    }): Promise<SloRollbackAction | null> {
        const matches = this.actions
            .filter(
                (action) =>
                    action.organizationId === input.organizationId &&
                    action.policyId === input.policyId &&
                    action.rollbackAttempt
            )
            .sort(
                (left, right) =>
                    Date.parse(right.createdAt) - Date.parse(left.createdAt)
            )
        return matches[0] ?? null
    }

    async listActions(input: {
        organizationId: string
        policyId: string
        limit: number
    }): Promise<readonly SloRollbackAction[]> {
        return this.actions
            .filter(
                (action) =>
                    action.organizationId === input.organizationId &&
                    action.policyId === input.policyId
            )
            .sort(
                (left, right) =>
                    Date.parse(right.createdAt) - Date.parse(left.createdAt)
            )
            .slice(0, input.limit)
    }
}

function serviceWith(repo: FakeRepository) {
    return new SloRollbackService.live(
        repo as unknown as SloRollbackRepository,
        { now: () => NOW }
    )
}

function deploymentPort(
    rollbackDeployment: ReturnType<typeof vi.fn>
): SloRollbackDeploymentPort['Service'] {
    return { rollbackDeployment } as never
}

function runEvaluate(
    service: InstanceType<typeof SloRollbackService.live>,
    input: {
        organizationId: string
        policyId: string
        actorId: string | null
        trigger: 'manual' | 'scheduler'
    },
    port: SloRollbackDeploymentPort['Service']
) {
    return Effect.runPromise(
        service
            .evaluate(input)
            .pipe(
                Effect.provideService(
                    SloRollbackExecutor,
                    new SloRollbackExecutor.live()
                ),
                Effect.provideService(SloRollbackDeploymentPort, port)
            )
    )
}

function runEvaluateExit(
    service: InstanceType<typeof SloRollbackService.live>,
    input: {
        organizationId: string
        policyId: string
        actorId: string | null
        trigger: 'manual' | 'scheduler'
    },
    port: SloRollbackDeploymentPort['Service']
) {
    return Effect.runPromiseExit(
        service
            .evaluate(input)
            .pipe(
                Effect.provideService(
                    SloRollbackExecutor,
                    new SloRollbackExecutor.live()
                ),
                Effect.provideService(SloRollbackDeploymentPort, port)
            )
    )
}

async function seedPolicy(
    repo: FakeRepository,
    service: InstanceType<typeof SloRollbackService.live>,
    overrides: Record<string, unknown> = {}
) {
    return Effect.runPromise(
        service.createPolicy(createInput(overrides) as never)
    )
}

describe('SloRollbackService policy CRUD and tenant scoping', () => {
    it('creates, lists, updates, reads status and deletes within the owning organization only', async () => {
        const repo = new FakeRepository()
        const service = serviceWith(repo)
        const created = await seedPolicy(repo, service)
        expect(created).toMatchObject({
            organizationId: ORG,
            serviceId: SERVICE,
            environment: 'production',
            enabled: true,
            maxRollbacksPerDeployment: 1,
            createdBy: 'user-1',
        })

        const listed = await Effect.runPromise(
            service.listPolicies({
                organizationId: ORG,
                serviceId: SERVICE,
                environment: 'production',
            })
        )
        expect(listed.map((policy) => policy.id)).toEqual([created.id])
        expect(
            await Effect.runPromise(
                service.listPolicies({
                    organizationId: OTHER_ORG,
                    serviceId: SERVICE,
                })
            )
        ).toEqual([])

        const crossTenantGet = await Effect.runPromiseExit(
            service.getPolicy({
                organizationId: OTHER_ORG,
                policyId: created.id,
            })
        )
        expect(Exit.isFailure(crossTenantGet)).toBe(true)
        if (Exit.isFailure(crossTenantGet)) {
            expect(crossTenantGet.cause.toString()).toContain('RuntimeNotFound')
        }

        const updated = await Effect.runPromise(
            service.updatePolicy({
                organizationId: ORG,
                policyId: created.id,
                actorId: 'user-2',
                enabled: false,
                minRequests: 100,
                maxRollbacksPerDeployment: undefined,
                objective: undefined,
                windows: undefined,
                cooldownSeconds: undefined,
            } as never)
        )
        expect(updated.enabled).toBe(false)
        expect(updated.minRequests).toBe(100)
        expect(updated.updatedBy).toBe('user-2')

        const status = await Effect.runPromise(
            service.status({
                organizationId: ORG,
                policyId: created.id,
            })
        )
        expect(status.policy.id).toBe(created.id)
        expect(status.latest).toBeNull()

        const crossTenantDelete = await Effect.runPromiseExit(
            service.deletePolicy({
                organizationId: OTHER_ORG,
                policyId: created.id,
            })
        )
        expect(Exit.isFailure(crossTenantDelete)).toBe(true)
        expect(
            await Effect.runPromise(
                service.deletePolicy({
                    organizationId: ORG,
                    policyId: created.id,
                })
            )
        ).toEqual({ deleted: true })
    })

    it('refuses duplicate policies and invalid policy values with typed errors', async () => {
        const repo = new FakeRepository()
        const service = serviceWith(repo)
        await seedPolicy(repo, service)
        const duplicate = await Effect.runPromiseExit(
            service.createPolicy(createInput() as never)
        )
        expect(Exit.isFailure(duplicate)).toBe(true)
        if (Exit.isFailure(duplicate)) {
            expect(duplicate.cause.toString()).toContain('SloRollbackRefused')
        }
        const invalid = await Effect.runPromiseExit(
            service.createPolicy(
                createInput({
                    objective: { ...objective, target: 1 },
                }) as never
            )
        )
        expect(Exit.isFailure(invalid)).toBe(true)
        if (Exit.isFailure(invalid)) {
            expect(invalid.cause.toString()).toContain('SloRollbackRefused')
        }
        expect(repo.policies.size).toBe(1)
    })
})

describe('SloRollbackService evaluation and executor', () => {
    async function ready(overrides: Record<string, unknown> = {}) {
        const repo = new FakeRepository()
        const service = serviceWith(repo)
        const policy = await seedPolicy(repo, service, overrides)
        repo.deployments = [
            {
                id: CURRENT,
                hasReleaseManifest: true,
                hasContainerImage: true,
            },
            {
                id: PRIOR,
                hasReleaseManifest: true,
                hasContainerImage: true,
            },
        ]
        return { repo, service, policy }
    }

    it('returns insufficient_data with no rollback when the real metric source has no samples', async () => {
        const { repo, service, policy } = await ready()
        const rollbackDeployment = vi.fn(() => Effect.succeed({ id: ROLLBACK }))
        const result = await runEvaluate(
            service,
            {
                organizationId: ORG,
                policyId: policy.id,
                actorId: 'user-1',
                trigger: 'manual',
            },
            deploymentPort(rollbackDeployment)
        )
        expect(result.status).toBe('insufficient_data')
        expect(result.windows[0]?.burnRate).toBeNull()
        expect(result.reason).toContain('No real metric samples')
        expect(rollbackDeployment).not.toHaveBeenCalled()
        expect(repo.actions.at(-1)).toMatchObject({
            status: 'insufficient_data',
            rollbackAttempt: false,
        })
    })

    it('enforces minRequests before considering a burn-rate breach', async () => {
        const { repo, service, policy } = await ready()
        repo.windowStats = () => ({ samples: 10, good: 0 })
        const rollbackDeployment = vi.fn(() => Effect.succeed({ id: ROLLBACK }))
        const result = await runEvaluate(
            service,
            {
                organizationId: ORG,
                policyId: policy.id,
                actorId: 'user-1',
                trigger: 'manual',
            },
            deploymentPort(rollbackDeployment)
        )
        expect(result.status).toBe('min_requests_not_met')
        expect(result.windows[0]?.breached).toBe(false)
        expect(rollbackDeployment).not.toHaveBeenCalled()
        expect(repo.actions.at(-1)?.status).toBe('min_requests_not_met')
    })

    it('reports healthy no_breach from real samples without rolling back', async () => {
        const { repo, service, policy } = await ready()
        repo.windowStats = () => ({ samples: 1_000, good: 1_000 })
        const rollbackDeployment = vi.fn(() => Effect.succeed({ id: ROLLBACK }))
        const result = await runEvaluate(
            service,
            {
                organizationId: ORG,
                policyId: policy.id,
                actorId: 'user-1',
                trigger: 'manual',
            },
            deploymentPort(rollbackDeployment)
        )
        expect(result.status).toBe('no_breach')
        expect(result.windows[0]).toMatchObject({
            burnRate: 0,
            breached: false,
        })
        expect(rollbackDeployment).not.toHaveBeenCalled()
        expect(repo.actions.at(-1)?.status).toBe('no_breach')
    })

    it('executes rollback through the prior successful deployment with system operator authority', async () => {
        const { repo, service, policy } = await ready()
        repo.windowStats = () => ({ samples: 1_000, good: 900 })
        const rollbackDeployment = vi.fn(() => Effect.succeed({ id: ROLLBACK }))
        const result = await runEvaluate(
            service,
            {
                organizationId: ORG,
                policyId: policy.id,
                actorId: 'user-1',
                trigger: 'manual',
            },
            deploymentPort(rollbackDeployment)
        )
        expect(result.status).toBe('rollback_queued')
        expect(result.rollbackDeploymentId).toBe(ROLLBACK)
        expect(result.fromDeploymentId).toBe(CURRENT)
        expect(result.targetDeploymentId).toBe(PRIOR)
        expect(rollbackDeployment).toHaveBeenCalledTimes(1)
        expect(rollbackDeployment).toHaveBeenCalledWith(
            CURRENT,
            PRIOR,
            null,
            expect.stringContaining('SLO burn-rate breach'),
            'operator'
        )
        expect(repo.actions.at(-1)).toMatchObject({
            status: 'rollback_queued',
            rollbackAttempt: true,
            fromDeploymentId: CURRENT,
            targetDeploymentId: PRIOR,
            rollbackDeploymentId: ROLLBACK,
            actorId: 'user-1',
            trigger: 'manual',
        })
    })

    it('enforces cooldown from the last rollback attempt and allows after it elapses', async () => {
        const { repo, service, policy } = await ready({
            cooldownSeconds: 1_800,
        })
        repo.windowStats = () => ({ samples: 1_000, good: 900 })
        const rollbackDeployment = vi.fn(() => Effect.succeed({ id: ROLLBACK }))
        const port = deploymentPort(rollbackDeployment)
        await runEvaluate(
            service,
            {
                organizationId: ORG,
                policyId: policy.id,
                actorId: null,
                trigger: 'scheduler',
            },
            port
        )
        expect(rollbackDeployment).toHaveBeenCalledTimes(1)

        // Move the recorded attempt inside cooldown and reset deployment claim
        // by using a new current deployment; cooldown is per policy.
        repo.actions = repo.actions.map((action) => ({
            ...action,
            createdAt: new Date(NOW.getTime() - 60_000).toISOString(),
        }))
        repo.deployments = [
            {
                id: '55555555-5555-4555-8555-555555555555',
                hasReleaseManifest: true,
                hasContainerImage: true,
            },
            repo.deployments[0]!,
        ]
        const cooling = await runEvaluate(
            service,
            {
                organizationId: ORG,
                policyId: policy.id,
                actorId: null,
                trigger: 'scheduler',
            },
            port
        )
        expect(cooling.status).toBe('cooldown_active')
        expect(rollbackDeployment).toHaveBeenCalledTimes(1)

        repo.actions = repo.actions.map((action) => ({
            ...action,
            createdAt: new Date(NOW.getTime() - 4_000_000).toISOString(),
        }))
        const allowed = await runEvaluate(
            service,
            {
                organizationId: ORG,
                policyId: policy.id,
                actorId: null,
                trigger: 'scheduler',
            },
            port
        )
        expect(allowed.status).toBe('rollback_queued')
        expect(rollbackDeployment).toHaveBeenCalledTimes(2)
    })

    it('refuses duplicate rollback for the same deployment and on concurrent claim conflict', async () => {
        const { repo, service, policy } = await ready({
            cooldownSeconds: 0,
        })
        repo.windowStats = () => ({ samples: 1_000, good: 900 })
        const rollbackDeployment = vi.fn(() => Effect.succeed({ id: ROLLBACK }))
        const port = deploymentPort(rollbackDeployment)
        const first = await runEvaluate(
            service,
            {
                organizationId: ORG,
                policyId: policy.id,
                actorId: 'user-1',
                trigger: 'manual',
            },
            port
        )
        expect(first.status).toBe('rollback_queued')
        const duplicate = await runEvaluate(
            service,
            {
                organizationId: ORG,
                policyId: policy.id,
                actorId: 'user-1',
                trigger: 'manual',
            },
            port
        )
        expect(duplicate.status).toBe('max_rollbacks_reached')
        expect(rollbackDeployment).toHaveBeenCalledTimes(1)

        const concurrent = await ready({ cooldownSeconds: 0 })
        concurrent.repo.windowStats = () => ({ samples: 1_000, good: 900 })
        concurrent.repo.forceClaimConflict = true
        const concurrentPort = deploymentPort(
            vi.fn(() => Effect.succeed({ id: ROLLBACK }))
        )
        const claimLost = await runEvaluate(
            concurrent.service,
            {
                organizationId: ORG,
                policyId: concurrent.policy.id,
                actorId: null,
                trigger: 'scheduler',
            },
            concurrentPort
        )
        expect(claimLost.status).toBe('max_rollbacks_reached')
        expect(concurrentPort.rollbackDeployment).not.toHaveBeenCalled()
    })

    it('persists refused and failed rollback outcomes honestly', async () => {
        const { repo, service, policy } = await ready({ cooldownSeconds: 0 })
        repo.windowStats = () => ({ samples: 1_000, good: 900 })
        const refused = await runEvaluate(
            service,
            {
                organizationId: ORG,
                policyId: policy.id,
                actorId: 'user-1',
                trigger: 'manual',
            },
            deploymentPort(
                vi.fn(() =>
                    Effect.fail(
                        new RuntimeConflict({
                            reason: 'target has no sealed release manifest',
                        })
                    )
                )
            )
        )
        expect(refused.status).toBe('rollback_refused')
        expect(refused.reason).toContain('sealed release manifest')
        expect(repo.actions.at(-1)).toMatchObject({
            status: 'rollback_refused',
            rollbackAttempt: true,
        })

        const second = await ready({ cooldownSeconds: 0 })
        second.repo.windowStats = () => ({ samples: 1_000, good: 900 })
        const failed = await runEvaluate(
            second.service,
            {
                organizationId: ORG,
                policyId: second.policy.id,
                actorId: null,
                trigger: 'scheduler',
            },
            deploymentPort(
                vi.fn(() => Effect.fail(new Error('queue unavailable')))
            )
        )
        expect(failed.status).toBe('rollback_failed')
        expect(failed.reason).toContain('queue unavailable')
    })

    it('returns no_rollback_target when no prior successful deployment exists', async () => {
        const { repo, service, policy } = await ready()
        repo.windowStats = () => ({ samples: 1_000, good: 900 })
        repo.deployments = [repo.deployments[0]!]
        const rollbackDeployment = vi.fn(() => Effect.succeed({ id: ROLLBACK }))
        const result = await runEvaluate(
            service,
            {
                organizationId: ORG,
                policyId: policy.id,
                actorId: null,
                trigger: 'scheduler',
            },
            deploymentPort(rollbackDeployment)
        )
        expect(result.status).toBe('no_rollback_target')
        expect(rollbackDeployment).not.toHaveBeenCalled()
    })

    it('evaluates enabled policies across tenants for the worker and persists status', async () => {
        const repo = new FakeRepository()
        const service = serviceWith(repo)
        await seedPolicy(repo, service)
        await seedPolicy(repo, service, {
            organizationId: OTHER_ORG,
            serviceId: OTHER_SERVICE,
        })
        const rollbackDeployment = vi.fn(() => Effect.succeed({ id: ROLLBACK }))
        const result = await Effect.runPromise(
            service
                .evaluateEnabled({ limit: 10 })
                .pipe(
                    Effect.provideService(
                        SloRollbackExecutor,
                        new SloRollbackExecutor.live()
                    ),
                    Effect.provideService(
                        SloRollbackDeploymentPort,
                        deploymentPort(rollbackDeployment)
                    )
                )
        )
        expect(result.evaluated).toBe(2)
        expect(result.failures).toEqual([])
        expect(result.results.map((entry) => entry.status)).toEqual([
            'insufficient_data',
            'insufficient_data',
        ])
    })

    it('worker tick is disabled honestly and runs enabled policies when configured', async () => {
        const repo = new FakeRepository()
        const service = serviceWith(repo)
        const policy = await seedPolicy(repo, service)
        repo.windowStats = () => ({ samples: 1_000, good: 1_000 })
        const disabled = new SloRollbackWorker.live({
            env: { OBSERVABILITY_SLO_ROLLBACK_ENABLED: 'false' },
        })
        const disabledResult = await Effect.runPromise(
            disabled
                .tick()
                .pipe(
                    Effect.provideService(SloRollbackService, service as never),
                    Effect.provideService(
                        SloRollbackExecutor,
                        new SloRollbackExecutor.live()
                    ),
                    Effect.provideService(
                        SloRollbackDeploymentPort,
                        deploymentPort(vi.fn())
                    )
                )
        )
        expect(disabledResult).toMatchObject({
            ran: false,
            skipped: true,
            reason: 'disabled',
        })

        const worker = new SloRollbackWorker.live({ env: {} })
        const tickResult = await Effect.runPromise(
            worker
                .tick()
                .pipe(
                    Effect.provideService(SloRollbackService, service as never),
                    Effect.provideService(
                        SloRollbackExecutor,
                        new SloRollbackExecutor.live()
                    ),
                    Effect.provideService(
                        SloRollbackDeploymentPort,
                        deploymentPort(vi.fn())
                    )
                )
        )
        expect(tickResult).toMatchObject({
            ran: true,
            skipped: false,
            evaluated: 1,
            failures: 0,
            error: null,
        })
        expect(
            repo.actions.some((action) => action.policyId === policy.id)
        ).toBe(true)
    })
})

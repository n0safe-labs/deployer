import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { FleetNotFound } from '../../../../core/fleet.errors'
import { NodeEventPort } from '../../../cluster/cluster.ports'
import { FleetDatabasePort } from '../../repositories/fleet.repository'
import { DriftReconciliationRefusedError } from './drift-reconciliation.errors'
import {
    DriftActualStatePort,
    DriftReconcileTriggerPort,
} from './drift-reconciliation.ports'
import type { DriftDesiredDeploymentRow } from './drift-reconciliation.repository'
import { observationFromLabels } from './drift-reconciliation.rules'
import { DriftReconciliationRepository } from './drift-reconciliation.repository'
import { DriftReconcileService } from './drift-reconcile.service'
import {
    FakeDriftActualStatePort,
    FakeDriftReconcileTriggerPort,
    InMemoryDriftReconciliationRepository,
} from './drift-reconciliation.test-fakes'

const SERVICE_A = '11111111-1111-4111-8111-111111111111'
const SERVICE_B = '11111111-1111-4111-8111-222222222222'
const DEPLOYMENT_A = '22222222-2222-4222-8222-111111111111'
const DEPLOYMENT_A_OLD = '22222222-2222-4222-8222-333333333333'
const PROJECT_A = '33333333-3333-4333-8333-111111111111'
const ENV_A = '44444444-4444-4444-8444-111111111111'
const IMAGE_V2 = 'ghcr.io/acme/api:v2'
const IMAGE_V1 = 'ghcr.io/acme/api:v1'

type AuditEvent = {
    readonly topic: string
    readonly payload: Record<string, unknown>
}

type Env = {
    readonly repo: InMemoryDriftReconciliationRepository
    readonly actualPort: FakeDriftActualStatePort
    readonly triggerPort: FakeDriftReconcileTriggerPort
    readonly org: string
    readonly actorId: string
    now: Date
    readonly events: AuditEvent[]
}

function makeEnv(over: Partial<Env> = {}): Env {
    return {
        repo: over.repo ?? new InMemoryDriftReconciliationRepository(),
        actualPort: over.actualPort ?? new FakeDriftActualStatePort(),
        triggerPort: over.triggerPort ?? new FakeDriftReconcileTriggerPort(),
        org: over.org ?? 'org-a',
        actorId: over.actorId ?? 'actor-a',
        now: over.now ?? new Date('2026-12-22T10:00:00.000Z'),
        events: over.events ?? [],
    }
}

function serviceFor(env: Env) {
    return new DriftReconcileService.live(() => env.now)
}

function run<A>(
    effect: Effect.Effect<A, unknown, unknown>,
    env: Env,
    over: {
        readonly org?: string
        readonly actorId?: string
    } = {}
): Promise<A> {
    const wrapped = effect.pipe(
        Effect.provideService(DriftReconciliationRepository, env.repo as never),
        Effect.provideService(DriftActualStatePort, env.actualPort as never),
        Effect.provideService(
            DriftReconcileTriggerPort,
            env.triggerPort as never
        ),
        Effect.provideService(FleetDatabasePort, {} as never),
        Effect.provideService(
            CurrentActor,
            Actor.user(over.actorId ?? env.actorId, 'operator', 'session-1')
        ),
        Effect.provideService(NodeEventPort, {
            enqueue: (input: AuditEvent) =>
                Effect.sync(() => {
                    env.events.push(input)
                }),
        } as never)
    )
    return runWithTenant(over.org ?? env.org, () =>
        Effect.runPromise(wrapped as never)
    ) as Promise<A>
}

function desired(
    over: Partial<DriftDesiredDeploymentRow> = {}
): DriftDesiredDeploymentRow {
    return {
        deploymentId: DEPLOYMENT_A,
        organizationId: 'org-a',
        serviceId: SERVICE_A,
        environment: 'production',
        environmentId: ENV_A,
        projectId: PROJECT_A,
        serviceName: 'api',
        expectedImageRef: IMAGE_V2,
        deploymentCreatedAt: new Date('2026-12-22T09:00:00.000Z'),
        ...over,
    }
}

function observed(input: {
    readonly serviceId?: string
    readonly deploymentId?: string
    readonly imageRef?: string
    readonly environment?: string
    readonly projectId?: string
}) {
    const observation = observationFromLabels({
        labels: {
            'deployer.managed': 'true',
            'deployer.managed_reason': 'deployment_execution',
            'deployer.deployment_id': input.deploymentId ?? DEPLOYMENT_A_OLD,
            'deployer.service_id': input.serviceId ?? SERVICE_A,
            'deployer.environment': input.environment ?? 'production',
            'deployer.image_ref': input.imageRef ?? IMAGE_V1,
            'deployer.project_id': input.projectId ?? PROJECT_A,
        },
        source: 'container',
    })
    if (observation === null) throw new Error('expected observation')
    return observation
}

describe('DriftReconcileService alerts, scans and persistence', () => {
    it('persists an alert-mode report and per-service action without triggering a deploy', async () => {
        const env = makeEnv()
        const service = serviceFor(env)
        env.repo.desired = [desired()]
        env.actualPort.observations = [observed({})]

        const policy = await run(
            service.setPolicy({ environment: 'production', mode: 'alert' }),
            env
        )
        expect(policy).toMatchObject({
            persisted: true,
            organizationId: 'org-a',
            environment: 'production',
            mode: 'alert',
            cooldownSeconds: 300,
            rowVersion: 1,
            createdBy: 'actor-a',
        })

        const report = await run(
            service.scan({ environment: 'production' }),
            env
        )
        expect(report).toMatchObject({
            organizationId: 'org-a',
            environment: 'production',
            mode: 'alert',
            trigger: 'manual',
            status: 'drifted',
            totalServices: 1,
            driftedCount: 1,
            cleanCount: 0,
            reconciledCount: 0,
            refusedCount: 0,
            refusal: null,
        })
        expect(report.actions).toHaveLength(1)
        expect(report.actions[0]).toMatchObject({
            serviceId: SERVICE_A,
            projectId: PROJECT_A,
            expectedDeploymentId: DEPLOYMENT_A,
            expectedImageRef: IMAGE_V2,
            actualDeploymentId: DEPLOYMENT_A_OLD,
            actualImageRef: IMAGE_V1,
            driftType: 'both_mismatch',
            severity: 'major',
            outcome: 'alerted',
            triggeredDeploymentId: null,
            refusal: null,
        })
        expect(env.triggerPort.calls).toHaveLength(0)
        expect(report.report).toMatchObject({
            driftDetected: true,
            totalServices: 1,
            cleanServices: [],
        })

        const fetched = await run(service.getReport(report.id), env)
        expect(fetched.actions).toHaveLength(1)
        const listed = await run(
            service.listReports({ environment: 'production' }),
            env
        )
        expect(listed.map((row) => row.id)).toEqual([report.id])
        const actions = await run(
            service.listActions({ reportId: report.id }),
            env
        )
        expect(actions).toHaveLength(1)
        expect(
            env.events.some(
                (event) =>
                    event.topic === 'fleet.drift.scan.completed' &&
                    event.payload.reportId === report.id
            )
        ).toBe(true)
    })

    it('uses the pure detector to separate clean services from never-deployed drift', async () => {
        const env = makeEnv()
        const service = serviceFor(env)
        env.repo.desired = [
            desired(),
            desired({
                serviceId: SERVICE_B,
                deploymentId: '22222222-2222-4222-8222-444444444444',
            }),
        ]
        env.actualPort.observations = [
            observed({
                deploymentId: DEPLOYMENT_A,
                imageRef: IMAGE_V2,
            }),
        ]
        const report = await run(
            service.scan({ environment: 'production' }),
            env
        )
        expect(report.status).toBe('drifted')
        expect(report.totalServices).toBe(2)
        expect(report.cleanCount).toBe(1)
        expect(report.driftedCount).toBe(1)
        expect(report.report).toMatchObject({
            cleanServices: [SERVICE_A],
            driftedServices: [
                {
                    serviceId: SERVICE_B,
                    severity: 'major',
                    driftType: 'never_deployed',
                },
            ],
        })
        expect(report.actions).toHaveLength(1)
        expect(report.actions[0]).toMatchObject({
            serviceId: SERVICE_B,
            driftType: 'never_deployed',
            outcome: 'alerted',
        })
    })

    it('reports clean with no action when desired and labeled actual match', async () => {
        const env = makeEnv()
        const service = serviceFor(env)
        env.repo.desired = [desired()]
        env.actualPort.observations = [
            observed({ deploymentId: DEPLOYMENT_A, imageRef: IMAGE_V2 }),
        ]
        const report = await run(
            service.scan({ environment: 'production' }),
            env
        )
        expect(report).toMatchObject({
            status: 'clean',
            totalServices: 1,
            driftedCount: 0,
            cleanCount: 1,
            actions: [],
        })
        expect(env.triggerPort.calls).toHaveLength(0)
    })

    it('ignores drift and records ignored actions when policy mode is ignore', async () => {
        const env = makeEnv()
        const service = serviceFor(env)
        env.repo.desired = [desired()]
        env.actualPort.observations = [observed({})]
        await run(
            service.setPolicy({ environment: 'production', mode: 'ignore' }),
            env
        )
        const report = await run(
            service.scan({ environment: 'production' }),
            env
        )
        expect(report.status).toBe('ignored')
        expect(report.actions[0]).toMatchObject({ outcome: 'ignored' })
        expect(env.triggerPort.calls).toHaveLength(0)
    })
})

describe('DriftReconcileService auto-reconcile, cooldown and pause lease', () => {
    it('triggers a real reconcile once, then blocks a duplicate sweep during cooldown', async () => {
        const env = makeEnv()
        const service = serviceFor(env)
        env.repo.desired = [desired()]
        env.actualPort.observations = [observed({})]
        await run(
            service.setPolicy({
                environment: 'production',
                mode: 'reconcile',
                cooldownSeconds: 600,
            }),
            env
        )

        const first = await run(
            service.scan({ environment: 'production' }),
            env
        )
        expect(first.status).toBe('reconciled')
        expect(first.reconciledCount).toBe(1)
        expect(first.refusedCount).toBe(0)
        expect(first.actions[0]).toMatchObject({
            outcome: 'triggered',
            expectedDeploymentId: DEPLOYMENT_A,
            expectedImageRef: IMAGE_V2,
            refusal: null,
        })
        expect(first.actions[0]?.triggeredDeploymentId).toBeTruthy()
        expect(env.triggerPort.calls).toHaveLength(1)
        expect(env.triggerPort.calls[0]).toMatchObject({
            organizationId: 'org-a',
            environment: 'production',
            environmentId: ENV_A,
            serviceId: SERVICE_A,
            expectedDeploymentId: DEPLOYMENT_A,
            expectedImageRef: IMAGE_V2,
        })

        const policy = await run(service.getPolicy('production'), env)
        expect(policy.cooldownUntil).toBe(
            new Date(env.now.getTime() + 600_000).toISOString()
        )
        expect(policy.rowVersion).toBe(2)

        env.now = new Date(env.now.getTime() + 1_000)
        const second = await run(
            service.scan({ environment: 'production' }),
            env
        )
        expect(second.status).toBe('drifted')
        expect(second.actions[0]).toMatchObject({
            outcome: 'skipped_cooldown',
        })
        expect(env.triggerPort.calls).toHaveLength(1)

        env.now = new Date(env.now.getTime() + 601_000)
        const third = await run(
            service.scan({ environment: 'production' }),
            env
        )
        expect(third.status).toBe('reconciled')
        expect(env.triggerPort.calls).toHaveLength(2)
    })

    it('blocks reconcile while paused and enforces the pause lease owner', async () => {
        const env = makeEnv()
        const service = serviceFor(env)
        env.repo.desired = [desired()]
        env.actualPort.observations = [observed({})]
        await run(
            service.setPolicy({ environment: 'production', mode: 'reconcile' }),
            env
        )
        const paused = await run(
            service.pausePolicy({
                environment: 'production',
                durationSeconds: 300,
                reason: 'change freeze',
            }),
            env
        )
        expect(paused.pausedUntil).toBe(
            new Date(env.now.getTime() + 300_000).toISOString()
        )
        expect(paused.pauseLeaseOwner).toBe('actor-a')
        expect(paused.pauseReason).toBe('change freeze')

        const blocked = await run(
            service.scan({ environment: 'production' }),
            env
        )
        expect(blocked.status).toBe('drifted')
        expect(blocked.actions[0]).toMatchObject({
            outcome: 'skipped_paused',
        })
        expect(env.triggerPort.calls).toHaveLength(0)

        let pauseConflict: unknown = null
        try {
            await run(
                service.pausePolicy({
                    environment: 'production',
                    durationSeconds: 300,
                }),
                env,
                { actorId: 'actor-b' }
            )
        } catch (error) {
            pauseConflict = error
        }
        expect(pauseConflict).toMatchObject({ code: 'pause_lease_held' })

        let resumeConflict: unknown = null
        try {
            await run(
                service.resumePolicy({ environment: 'production' }),
                env,
                { actorId: 'actor-b' }
            )
        } catch (error) {
            resumeConflict = error
        }
        expect(resumeConflict).toMatchObject({ code: 'pause_lease_held' })

        const resumed = await run(
            service.resumePolicy({ environment: 'production' }),
            env
        )
        expect(resumed.pausedUntil).toBeNull()
        expect(resumed.pauseLeaseOwner).toBeNull()

        const reconciled = await run(
            service.scan({ environment: 'production' }),
            env
        )
        expect(reconciled.status).toBe('reconciled')
        expect(env.triggerPort.calls).toHaveLength(1)
    })

    it('rejects a stale policy row version', async () => {
        const env = makeEnv()
        const service = serviceFor(env)
        const created = await run(
            service.setPolicy({ environment: 'production', mode: 'alert' }),
            env,
            { actorId: 'actor-a' }
        )
        let conflict: unknown = null
        try {
            await run(
                service.setPolicy({
                    environment: 'production',
                    mode: 'ignore',
                    rowVersion: created.rowVersion + 4,
                }),
                env,
                { actorId: 'actor-b' }
            )
        } catch (error) {
            conflict = error
        }
        expect(conflict).toMatchObject({
            code: 'policy_row_version_conflict',
        })
    })
})

describe('DriftReconcileService typed refusals', () => {
    it('refuses typed and persists a refused report when Docker actual state is unavailable', async () => {
        const env = makeEnv()
        const service = serviceFor(env)
        env.repo.desired = [desired()]
        env.actualPort.failure = new DriftReconciliationRefusedError({
            code: 'docker_actual_state_unavailable',
            dependency: 'docker-engine',
            reason: 'docker socket refused',
            manualPath: 'docs/manual.md',
            reportId: null,
            actionId: null,
        })
        let caught: unknown = null
        try {
            await run(service.scan({ environment: 'production' }), env)
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(DriftReconciliationRefusedError)
        const refusal = caught as DriftReconciliationRefusedError
        expect(refusal).toMatchObject({
            code: 'docker_actual_state_unavailable',
            dependency: 'docker-engine',
            reason: 'docker socket refused',
            manualPath: 'docs/manual.md',
        })
        expect(refusal.reportId).not.toBeNull()

        const report = await run(service.getReport(refusal.reportId ?? ''), env)
        expect(report).toMatchObject({
            status: 'refused',
            totalServices: 1,
            driftedCount: 0,
            cleanCount: 0,
            reconciledCount: 0,
            refusedCount: 0,
            refusal: {
                code: 'docker_actual_state_unavailable',
                dependency: 'docker-engine',
                reason: 'docker socket refused',
                manualPath: 'docs/manual.md',
            },
        })
        expect(report.report).toMatchObject({
            status: 'refused',
            desiredServiceCount: 1,
        })
        expect(env.triggerPort.calls).toHaveLength(0)
    })

    it('refuses typed and persists the refused action when the runtime trigger is unavailable', async () => {
        const env = makeEnv()
        const service = serviceFor(env)
        env.repo.desired = [desired()]
        env.actualPort.observations = [observed({})]
        await run(
            service.setPolicy({ environment: 'production', mode: 'reconcile' }),
            env
        )
        env.triggerPort.failure = new DriftReconciliationRefusedError({
            code: 'runtime_trigger_unavailable',
            dependency: 'runtime-deployment-trigger',
            reason: 'platform secret is missing',
            manualPath: 'docs/manual-trigger.md',
            reportId: null,
            actionId: null,
        })
        let caught: unknown = null
        try {
            await run(service.scan({ environment: 'production' }), env)
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(DriftReconciliationRefusedError)
        const refusal = caught as DriftReconciliationRefusedError
        expect(refusal).toMatchObject({
            code: 'runtime_trigger_unavailable',
            dependency: 'runtime-deployment-trigger',
            reason: 'platform secret is missing',
            manualPath: 'docs/manual-trigger.md',
        })
        expect(refusal.reportId).not.toBeNull()
        expect(refusal.actionId).not.toBeNull()

        const report = await run(service.getReport(refusal.reportId ?? ''), env)
        expect(report.status).toBe('refused')
        expect(report.refusedCount).toBe(1)
        expect(report.reconciledCount).toBe(0)
        expect(report.refusal).toEqual({
            code: 'runtime_trigger_unavailable',
            dependency: 'runtime-deployment-trigger',
            reason: 'platform secret is missing',
            manualPath: 'docs/manual-trigger.md',
        })
        expect(report.actions).toHaveLength(1)
        expect(report.actions[0]).toMatchObject({
            id: refusal.actionId,
            outcome: 'refused',
            triggeredDeploymentId: null,
            refusal: {
                code: 'runtime_trigger_unavailable',
                dependency: 'runtime-deployment-trigger',
                reason: 'platform secret is missing',
                manualPath: 'docs/manual-trigger.md',
            },
        })
        // The cooldown claim was consumed so a refused trigger does not loop every tick.
        const policy = await run(service.getPolicy('production'), env)
        expect(policy.cooldownUntil).not.toBeNull()
    })
})

describe('DriftReconcileService tenant scoping and scheduled sweep', () => {
    it('isolates policies, reports, actions and mutations across organizations', async () => {
        const env = makeEnv()
        const service = serviceFor(env)
        env.repo.desired = [desired()]
        env.actualPort.observations = [observed({})]
        await run(
            service.setPolicy({ environment: 'production', mode: 'alert' }),
            env,
            { org: 'org-a' }
        )
        const reportA = await run(
            service.scan({ environment: 'production' }),
            env,
            { org: 'org-a' }
        )

        expect(
            await run(service.listPolicies({}), env, { org: 'org-b' })
        ).toEqual([])
        const defaultPolicy = await run(service.getPolicy('production'), env, {
            org: 'org-b',
        })
        expect(defaultPolicy).toMatchObject({
            organizationId: 'org-b',
            persisted: false,
            mode: 'alert',
        })
        expect(
            await run(service.listReports({}), env, { org: 'org-b' })
        ).toEqual([])
        expect(
            await run(service.listActions({}), env, { org: 'org-b' })
        ).toEqual([])

        let caught: unknown = null
        try {
            await run(service.getReport(reportA.id), env, { org: 'org-b' })
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(FleetNotFound)

        const scanB = await run(
            service.scan({ environment: 'production' }),
            env,
            { org: 'org-b' }
        )
        expect(scanB.organizationId).toBe('org-b')
        expect(scanB.totalServices).toBe(0)
        expect(scanB.id).not.toBe(reportA.id)
        const reportsB = await run(service.listReports({}), env, {
            org: 'org-b',
        })
        expect(reportsB.map((row) => row.id)).toEqual([scanB.id])
        const reportsA = await run(service.listReports({}), env, {
            org: 'org-a',
        })
        expect(reportsA.map((row) => row.id)).toEqual([reportA.id])

        const policyB = await run(
            service.setPolicy({ environment: 'production', mode: 'ignore' }),
            env,
            { org: 'org-b' }
        )
        expect(policyB.organizationId).toBe('org-b')
        const policyA = await run(service.getPolicy('production'), env, {
            org: 'org-a',
        })
        expect(policyA.mode).toBe('alert')
        expect(env.repo.policies.size).toBe(2)
        expect([...env.repo.policies.keys()].sort()).toEqual([
            'org-a|production',
            'org-b|production',
        ])
    })

    it('scheduled sweep enumerates data-derived org/environment scopes and never uses a default org', async () => {
        const env = makeEnv()
        const service = serviceFor(env)
        env.repo.desired = [
            desired(),
            desired({
                organizationId: 'org-b',
                serviceId: SERVICE_B,
                deploymentId: '22222222-2222-4222-8222-555555555555',
                projectId: '33333333-3333-4333-8333-555555555555',
                environment: 'staging',
            }),
        ]
        env.actualPort.observations = [
            observed({}),
            observed({
                serviceId: SERVICE_B,
                environment: 'staging',
                projectId: '33333333-3333-4333-8333-555555555555',
            }),
        ]

        const summary = await run(service.runScheduledSweep(), env)
        expect(summary).toMatchObject({
            scannedScopes: 2,
            drifted: 2,
            clean: 0,
            reconciled: 0,
            refused: 0,
            ignored: 0,
        })
        const reportsA = await run(service.listReports({}), env, {
            org: 'org-a',
        })
        const reportsB = await run(service.listReports({}), env, {
            org: 'org-b',
        })
        expect(reportsA).toHaveLength(1)
        expect(reportsA[0]).toMatchObject({
            organizationId: 'org-a',
            environment: 'production',
            trigger: 'scheduled',
            createdBy: 'system:drift-reconcile-scheduler',
        })
        expect(reportsB).toHaveLength(1)
        expect(reportsB[0]).toMatchObject({
            organizationId: 'org-b',
            environment: 'staging',
            trigger: 'scheduled',
            createdBy: 'system:drift-reconcile-scheduler',
        })
        expect(
            env.events.filter(
                (event) => event.topic === 'fleet.drift.scan.completed'
            )
        ).toHaveLength(2)
    })
})

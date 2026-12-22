import { describe, expect, it } from 'vitest'

import {
    buildScheduleExecutorModel,
    clientRefusalOf,
    scheduleExecutorActionBody,
    scheduleExecutorConfigDraftOf,
    scheduleExecutorConfigureBody,
    scheduleExecutorDeleteQuery,
    scheduleExecutorUpdateBody,
} from './schedule-executor-model'

import type { BffScheduleExecutorMapping } from '@deployer/bff-contracts/modules/schedule-executors/schedule-executors'

const SCHEDULE_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'

function mapping(
    overrides: Partial<BffScheduleExecutorMapping> = {}
): BffScheduleExecutorMapping {
    return {
        id: '44444444-4444-4444-8444-444444444444',
        scheduleId: SCHEDULE_ID,
        organizationId: 'org-1',
        projectId: PROJECT_ID,
        serviceId: SERVICE_ID,
        provider: 'kubernetes',
        clusterId: 'cluster-a',
        namespace: 'jobs',
        externalUid: 'uid-1',
        externalName: 'nightly',
        jobName: 'nightly',
        datacenter: '',
        status: 'provisioned',
        specHash: 'a'.repeat(64),
        lastSyncedAt: '2026-12-16T00:00:00.000Z',
        lastError: null,
        refusalCode: null,
        dependency: null,
        idempotencyKey: 'key-1',
        rowVersion: 2,
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
        ...overrides,
    }
}

const kubernetesSchedule = {
    kind: 'cron' as const,
    expression: '0 3 * * *',
    placement: {
        provider: 'kubernetes' as const,
        clusterId: 'cluster-a',
        namespace: 'jobs',
    },
}

const nomadSchedule = {
    kind: 'cron' as const,
    expression: '0 3 * * *',
    placement: {
        provider: 'nomad' as const,
        namespace: 'batch',
        datacenter: 'dc1',
    },
}

function stateOf(
    mappings: BffScheduleExecutorMapping[],
    operations = [] as BffScheduleExecutorStateOperations
) {
    return {
        scheduleId: SCHEDULE_ID,
        mappings,
        operations,
        generatedAt: '2026-12-16T01:00:00.000Z',
    }
}

type BffScheduleExecutorStateOperations = Parameters<
    typeof buildScheduleExecutorModel
>[0]['state'] extends infer S
    ? S extends { readonly operations: infer O }
        ? O
        : never
    : never

describe('schedule executor render model', () => {
    it('does not claim active or healthy for provisioned, unknown or absent mappings', () => {
        const none = buildScheduleExecutorModel({
            schedule: kubernetesSchedule,
            state: stateOf([]),
        })
        expect(none.mapping).toBeNull()
        expect(none.notice?.title).toBe('No external executor configured')
        expect(none.canConfigure).toBe(true)

        const provisioned = buildScheduleExecutorModel({
            schedule: kubernetesSchedule,
            state: stateOf([mapping({ status: 'provisioned' })]),
        })
        expect(provisioned.mapping?.healthy).toBe(false)
        expect(provisioned.mapping?.statusLabel).toContain('no active jobs')

        const unknown = buildScheduleExecutorModel({
            schedule: kubernetesSchedule,
            state: stateOf([
                mapping({
                    status: 'unknown',
                    refusalCode: 'upstream_failed',
                    dependency: 'kubernetes-api',
                    lastError: 'timeout',
                }),
            ]),
        })
        expect(unknown.mapping?.healthy).toBe(false)
        expect(unknown.mapping?.statusLabel).toContain('Unknown')
        expect(unknown.mapping?.refusal?.dependency).toBe('kubernetes-api')
        expect(unknown.notice?.tone).toBe('warning')
    })

    it('marks active only when the runtime observed active work', () => {
        const active = buildScheduleExecutorModel({
            schedule: kubernetesSchedule,
            state: stateOf([mapping({ status: 'active' })]),
        })
        expect(active.mapping?.healthy).toBe(true)
        expect(active.mapping?.statusLabel).toContain('active jobs observed')
    })

    it('shows suspended actions and honest failed/refusal details', () => {
        const suspended = buildScheduleExecutorModel({
            schedule: kubernetesSchedule,
            state: stateOf([mapping({ status: 'suspended', rowVersion: 3 })]),
        })
        expect(suspended.mapping?.actions.canResume).toBe(true)
        expect(suspended.mapping?.actions.canSuspend).toBe(false)
        expect(suspended.mapping?.rowVersion).toBe(3)

        const failed = buildScheduleExecutorModel({
            schedule: nomadSchedule,
            state: stateOf([
                mapping({
                    provider: 'nomad',
                    clusterId: '',
                    namespace: 'batch',
                    datacenter: 'dc1',
                    status: 'failed',
                    refusalCode: 'external_resource_failed',
                    lastError: 'allocation failed',
                }),
            ]),
        })
        expect(failed.mapping?.healthy).toBe(false)
        expect(failed.mapping?.statusLabel).toBe('Failed')
        expect(failed.mapping?.refusal?.detail).toBe('allocation failed')
        expect(failed.notice?.tone).toBe('danger')
    })

    it('renders operation states with refusal dependency and manual path', () => {
        const model = buildScheduleExecutorModel({
            schedule: kubernetesSchedule,
            state: stateOf(
                [mapping()],
                [
                    {
                        id: '55555555-5555-4555-8555-555555555555',
                        scheduleId: SCHEDULE_ID,
                        organizationId: 'org-1',
                        projectId: PROJECT_ID,
                        serviceId: SERVICE_ID,
                        provider: 'kubernetes',
                        operation: 'create',
                        idempotencyKey: 'key-1',
                        requestHash: 'b'.repeat(64),
                        status: 'refused',
                        externalUid: null,
                        externalName: null,
                        error: 'cluster credentials missing',
                        refusalCode: 'dependency_missing',
                        dependency: 'kubernetes-cluster-credentials',
                        manualPath: 'Configure the cluster connection.',
                        detail: null,
                        actorId: 'user-1',
                        startedAt: '2026-12-16T00:00:00.000Z',
                        finishedAt: '2026-12-16T00:00:01.000Z',
                        createdAt: '2026-12-16T00:00:00.000Z',
                        updatedAt: '2026-12-16T00:00:01.000Z',
                    },
                ]
            ),
        })
        expect(model.operations[0]).toMatchObject({
            statusLabel: 'Refused',
            tone: 'warning',
            refusal: {
                code: 'dependency_missing',
                dependency: 'kubernetes-cluster-credentials',
                manualPath: 'Configure the cluster connection.',
            },
        })
    })

    it('explains unsupported interval and incomplete placement without fake state', () => {
        const interval = buildScheduleExecutorModel({
            schedule: {
                kind: 'interval',
                expression: '15m',
                placement: {
                    provider: 'kubernetes',
                    clusterId: 'cluster-a',
                    namespace: 'jobs',
                },
            },
            state: stateOf([]),
        })
        expect(interval.externalSupported).toBe(true)
        expect(interval.limitation).toContain('5-field cron')
        expect(interval.canConfigure).toBe(false)
        expect(interval.notice?.tone).toBe('warning')

        const gaps = buildScheduleExecutorModel({
            schedule: {
                kind: 'cron',
                expression: '0 3 * * *',
                placement: { provider: 'kubernetes' },
            },
            state: stateOf([]),
        })
        expect(gaps.placementGaps).toEqual(['clusterId', 'namespace'])
        expect(gaps.canConfigure).toBe(false)
        expect(gaps.notice?.title).toBe('Placement is incomplete')

        const docker = buildScheduleExecutorModel({
            schedule: {
                kind: 'cron',
                expression: '0 3 * * *',
                placement: { provider: 'docker' },
            },
            state: stateOf([]),
        })
        expect(docker.externalSupported).toBe(false)
        expect(docker.canConfigure).toBe(false)
        expect(docker.notice?.title).toBe('Docker / Swarm placement')
    })

    it('maps typed error refusals and preserves dependency/manual path', () => {
        const refusal = clientRefusalOf({
            code: 'SCHEDULE_EXECUTOR_DEPENDENCY_MISSING',
            message: 'missing token',
            data: {
                code: 'dependency_missing',
                reason: 'NOMAD_TOKEN is missing',
                dependency: 'NOMAD_TOKEN',
                manualPath: 'Set NOMAD_TOKEN.',
            },
        })
        expect(refusal).toEqual({
            code: 'dependency_missing',
            label: 'External dependency missing',
            detail: 'NOMAD_TOKEN is missing',
            dependency: 'NOMAD_TOKEN',
            manualPath: 'Set NOMAD_TOKEN.',
        })
        const model = buildScheduleExecutorModel({
            schedule: nomadSchedule,
            state: null,
            error: {
                data: {
                    code: 'dependency_missing',
                    reason: 'NOMAD_TOKEN is missing',
                    dependency: 'NOMAD_TOKEN',
                    manualPath: 'Set NOMAD_TOKEN.',
                },
            },
        })
        expect(model.mapping).toBeNull()
        expect(model.notice?.detail).toContain('Dependency: NOMAD_TOKEN')
        expect(model.notice?.detail).toContain('Manual path: Set NOMAD_TOKEN.')
    })

    it('derives config draft from placement and returns null for Docker', () => {
        expect(scheduleExecutorConfigDraftOf(kubernetesSchedule)).toEqual({
            provider: 'kubernetes',
            clusterId: 'cluster-a',
            namespace: 'jobs',
            datacenter: '',
            jobName: '',
        })
        expect(scheduleExecutorConfigDraftOf(nomadSchedule)).toEqual({
            provider: 'nomad',
            clusterId: '',
            namespace: 'batch',
            datacenter: 'dc1',
            jobName: '',
        })
        expect(
            scheduleExecutorConfigDraftOf({
                placement: { provider: 'docker' },
            })
        ).toBeNull()
    })
})

describe('schedule executor request bodies', () => {
    it('builds configure bodies while stripping blank optional fields', () => {
        const body = scheduleExecutorConfigureBody(
            {
                provider: 'kubernetes',
                clusterId: ' cluster-a ',
                namespace: '',
                datacenter: '',
                jobName: ' nightly ',
            },
            'key-1'
        )
        expect(body).toEqual({
            provider: 'kubernetes',
            clusterId: 'cluster-a',
            jobName: 'nightly',
            idempotencyKey: 'key-1',
        })
        expect('namespace' in body).toBe(false)
        expect('datacenter' in body).toBe(false)
        expect(
            scheduleExecutorConfigureBody(
                {
                    provider: 'nomad',
                    clusterId: '',
                    namespace: ' batch ',
                    datacenter: '',
                    jobName: '',
                },
                'key-2'
            )
        ).toEqual({
            provider: 'nomad',
            namespace: 'batch',
            idempotencyKey: 'key-2',
        })
    })

    it('takes rowVersion and provider from the mapping for update, action and delete', () => {
        const draft = {
            provider: 'kubernetes' as const,
            clusterId: 'cluster-a',
            namespace: 'jobs',
            datacenter: '',
            jobName: 'nightly',
        }
        const mapped = mapping({ provider: 'nomad', rowVersion: 7 })
        expect(scheduleExecutorUpdateBody(draft, mapped, 'key-3')).toEqual({
            provider: 'nomad',
            clusterId: 'cluster-a',
            namespace: 'jobs',
            jobName: 'nightly',
            expectedRowVersion: 7,
            idempotencyKey: 'key-3',
        })
        expect(scheduleExecutorActionBody(mapped, 'key-4')).toEqual({
            provider: 'nomad',
            expectedRowVersion: 7,
            idempotencyKey: 'key-4',
        })
        expect(scheduleExecutorDeleteQuery(mapped, 'key-5')).toEqual({
            provider: 'nomad',
            expectedRowVersion: 7,
            idempotencyKey: 'key-5',
        })
    })
})

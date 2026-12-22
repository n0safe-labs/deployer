import { Context, Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import { RuntimeAppG04Config } from './runtime-app.g04.config'
import { RuntimeAppG04Repository } from './runtime-app.g04.repository'
import {
    DEFAULT_G04_CONFIG,
    type RuntimeAppG04ConfigShape,
    type RuntimeJobRecord,
    type RuntimeScheduleRecord,
    type RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'
import {
    makeMemoryG04Repository,
    testClaims,
    type MemoryG04Repository,
} from './runtime-app.g04.test-helpers'
import {
    RuntimeAppScheduleExecutorPort,
    type RuntimeAppScheduleExecutorPortShape,
} from './runtime-app.schedule-executors'
import { RuntimeAppSchedulesService } from './runtime-app.schedules.service'

export const SCHEDULE_TEST_NOW = new Date('2026-01-05T00:00:00.000Z')
export const SCHEDULE_TEST_ORG = '44444444-4444-4444-8444-444444444444'
export const SCHEDULE_TEST_SERVICE = '11111111-1111-4111-8111-111111111111'
export const SCHEDULE_TEST_DEPLOYMENT = '22222222-2222-4222-8222-222222222222'
export const SCHEDULE_TEST_PROJECT = '33333333-3333-4333-8333-333333333333'
export const SCHEDULE_TEST_ENVIRONMENT_ID =
    '55555555-5555-4555-8555-555555555555'

export function makeScheduleRecord(
    overrides: Partial<RuntimeScheduleRecord> = {}
): RuntimeScheduleRecord {
    const claims = testClaims()
    return {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        name: 'nightly',
        description: null,
        kind: 'interval',
        expression: '60s',
        timezone: null,
        overlap: 'skip',
        command: ['node', 'job.js'],
        placement: 'docker',
        enabled: true,
        rowVersion: 1,
        pausedAt: null,
        pausedBy: null,
        lastRunAt: null,
        nextRunAt: new Date(SCHEDULE_TEST_NOW.getTime() + 60_000),
        runCount: 0,
        dispatchLeaseOwner: null,
        dispatchLeaseExpiresAt: null,
        externalClusterId: '',
        externalNamespace: '',
        externalDatacenter: '',
        externalJobName: '',
        createdBy: claims.sub,
        createdAt: SCHEDULE_TEST_NOW,
        updatedAt: SCHEDULE_TEST_NOW,
        ...overrides,
    }
}

export function makeRunRecord(
    overrides: Partial<RuntimeScheduleRunRecord> = {}
): RuntimeScheduleRunRecord {
    return {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        scheduleId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        organizationId: SCHEDULE_TEST_ORG,
        serviceId: SCHEDULE_TEST_SERVICE,
        deploymentId: SCHEDULE_TEST_DEPLOYMENT,
        environment: 'production',
        trigger: 'schedule',
        actorType: 'scheduler',
        actorId: null,
        status: 'enqueued',
        jobId: null,
        scheduledFor: SCHEDULE_TEST_NOW,
        startedAt: null,
        finishedAt: null,
        error: null,
        externalProvider: null,
        externalClusterId: '',
        externalNamespace: '',
        externalName: null,
        externalUid: null,
        externalStatus: null,
        specHash: null,
        refusalCode: null,
        dependency: null,
        manualPath: null,
        createdAt: SCHEDULE_TEST_NOW,
        updatedAt: SCHEDULE_TEST_NOW,
        ...overrides,
    }
}

export function makeJobRecord(
    overrides: Partial<RuntimeJobRecord> = {}
): RuntimeJobRecord {
    return {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        organizationId: SCHEDULE_TEST_ORG,
        projectId: SCHEDULE_TEST_PROJECT,
        environmentId: SCHEDULE_TEST_ENVIRONMENT_ID,
        environment: 'production',
        serviceId: SCHEDULE_TEST_SERVICE,
        deploymentId: SCHEDULE_TEST_DEPLOYMENT,
        workloadId: 'wl_1',
        nodeId: null,
        name: 'nightly',
        payload: {},
        idempotencyKey: null,
        status: 'queued',
        attempts: 0,
        maxAttempts: 3,
        timeoutMs: 30_000,
        ttlSeconds: 3600,
        runAt: SCHEDULE_TEST_NOW,
        expiresAt: new Date(SCHEDULE_TEST_NOW.getTime() + 3_600_000),
        leaseOwner: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
        result: null,
        error: null,
        cancelledAt: null,
        completedAt: null,
        createdAt: SCHEDULE_TEST_NOW,
        updatedAt: SCHEDULE_TEST_NOW,
        ...overrides,
    }
}

export type ScheduleHarnessOptions = {
    readonly repo?: MemoryG04Repository
    readonly now?: Date
    readonly executorPort?: RuntimeAppScheduleExecutorPortShape
    readonly executorTimeoutMs?: number
    readonly config?: Partial<RuntimeAppG04ConfigShape>
    readonly recordImageClaims?: boolean
    readonly image?: {
        readonly containerImage: string | null
        readonly imageDigest: string | null
    } | null
}

export function makeScheduleHarness(options: ScheduleHarnessOptions = {}) {
    const repo = options.repo ?? makeMemoryG04Repository()
    if (options.image !== undefined) {
        repo.state.workloadImage =
            options.image === null
                ? null
                : {
                      containerImage: options.image.containerImage,
                      imageDigest: options.image.imageDigest,
                  }
    }
    let now = options.now ?? SCHEDULE_TEST_NOW
    const imageClaims: WorkloadAssertionClaims[] = []
    const repoWithExternalList = repo as unknown as {
        listExternalScheduleRuns?: (input: {
            readonly limit: number
        }) => Promise<
            {
                schedule: RuntimeScheduleRecord
                run: RuntimeScheduleRunRecord
            }[]
        >
    }
    repoWithExternalList.listExternalScheduleRuns = ({ limit }) =>
        Promise.resolve(
            repo.state.scheduleRuns
                .filter(
                    (run) =>
                        run.status === 'enqueued' &&
                        run.externalProvider !== null &&
                        run.externalProvider !== undefined
                )
                .sort(
                    (left, right) =>
                        left.updatedAt.getTime() - right.updatedAt.getTime() ||
                        left.id.localeCompare(right.id)
                )
                .slice(0, limit)
                .flatMap((run) => {
                    const schedule = repo.state.schedules.find(
                        (row) => row.id === run.scheduleId
                    )
                    return schedule === undefined ? [] : [{ schedule, run }]
                })
        )
    if (options.recordImageClaims) {
        const original = repo.workloadImage
        ;(
            repo as unknown as {
                workloadImage: typeof repo.workloadImage
            }
        ).workloadImage = (claims) => {
            imageClaims.push(claims)
            return original(claims)
        }
    }
    const config: RuntimeAppG04ConfigShape = {
        ...DEFAULT_G04_CONFIG,
        cosignEnforceAvailable: true,
        egressDefaultDenyAvailable: true,
        now: () => now,
        ...options.config,
    }
    const schedules = new RuntimeAppSchedulesService.live({
        now: () => now,
        executorTimeoutMs: options.executorTimeoutMs,
    })
    let context = Context.empty().pipe(
        Context.add(RuntimeAppG04Repository, repo),
        Context.add(RuntimeAppG04Config, config),
        Context.add(RuntimeAppSchedulesService, schedules)
    )
    if (options.executorPort !== undefined) {
        context = context.pipe(
            Context.add(RuntimeAppScheduleExecutorPort, options.executorPort)
        )
    }
    const provide = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            (effect as Effect.Effect<A, E>).pipe(
                Effect.provide(context as never)
            )
        )
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) => provide(effect)
    const runExit = async <A, E>(effect: Effect.Effect<A, E, unknown>) => {
        try {
            return { ok: true as const, value: await provide(effect) }
        } catch (error) {
            return { ok: false as const, error: error as E }
        }
    }
    return {
        repo,
        schedules,
        config,
        context,
        imageClaims,
        setNow: (date: Date) => {
            now = date
        },
        now: () => now,
        run,
        runExit,
    }
}

import { Context, Effect } from 'effect'

import { ProcessEngineError, ProcessEnginePort } from './runtime-app.g04.engine'
import {
    InMemoryRuntimeAppGcRepository,
    RuntimeAppGcRepository,
} from './runtime-app.gc.repository'
import { RuntimeAppGcService } from './runtime-app.gc.service'

import type {
    ProcessContainerSummary,
    RuntimeAppProcessRecord,
    RuntimeAppTaskRecord,
    RuntimeJobAttemptRecord,
    RuntimeJobRecord,
    RuntimePortLeaseRecord,
    RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'
import type {
    RuntimeAppSecretLeaseGcRow,
    RuntimeAppStorageLeaseGcRow,
} from './runtime-app.gc.rules'

export const GC_NOW = new Date('2026-12-16T12:00:00.000Z')
export const GC_ORG_A = '44444444-4444-4444-8444-444444444444'
export const GC_ORG_B = '99999999-9999-4999-8999-999999999999'
export const GC_PROJECT = '33333333-3333-4333-8333-333333333333'
export const GC_ENV_ID = '55555555-5555-4555-8555-555555555555'
export const GC_SERVICE = '11111111-1111-4111-8111-111111111111'
export const GC_DEPLOYMENT = '22222222-2222-4222-8222-222222222222'
export const GC_WORKLOAD = 'wl_gc_test'

function tenant(org: string) {
    return {
        organizationId: org,
        projectId: GC_PROJECT,
        environmentId: GC_ENV_ID,
        environment: 'production',
        serviceId: GC_SERVICE,
        deploymentId: GC_DEPLOYMENT,
        workloadId: GC_WORKLOAD,
    }
}

export function makeProcess(
    overrides: Partial<RuntimeAppProcessRecord> = {}
): RuntimeAppProcessRecord {
    return {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        ...tenant(GC_ORG_A),
        nodeId: 'node-a',
        name: 'worker',
        image: 'registry.example/app',
        imageDigest: `sha256:${'a'.repeat(64)}`,
        command: ['node', 'worker.js'],
        spec: {} as RuntimeAppProcessRecord['spec'],
        ownershipLabels: {},
        status: 'running',
        containerId: null,
        exitCode: null,
        restartCount: 0,
        pidsLimit: 256,
        memoryBytes: 1024,
        nanoCpus: 1000,
        diskBytes: 2048,
        logConfig: { driver: 'json-file', maxSize: '10m', maxFile: 3 },
        lastError: null,
        stoppedAt: null,
        expiresAt: new Date(GC_NOW.getTime() + 60_000),
        createdAt: new Date(GC_NOW.getTime() - 60_000),
        updatedAt: new Date(GC_NOW.getTime() - 60_000),
        ...overrides,
    }
}

export function makeJob(
    overrides: Partial<RuntimeJobRecord> = {}
): RuntimeJobRecord {
    return {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        ...tenant(GC_ORG_A),
        nodeId: 'node-a',
        name: 'job',
        payload: {},
        idempotencyKey: null,
        status: 'queued',
        attempts: 0,
        maxAttempts: 3,
        timeoutMs: 30_000,
        ttlSeconds: 60,
        runAt: GC_NOW,
        expiresAt: new Date(GC_NOW.getTime() - 1_000),
        leaseOwner: null,
        leaseExpiresAt: null,
        heartbeatAt: null,
        result: null,
        error: null,
        cancelledAt: null,
        completedAt: null,
        createdAt: GC_NOW,
        updatedAt: GC_NOW,
        ...overrides,
    }
}

export function makeAttempt(
    overrides: Partial<RuntimeJobAttemptRecord> = {}
): RuntimeJobAttemptRecord {
    return {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        jobId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        organizationId: GC_ORG_A,
        serviceId: GC_SERVICE,
        deploymentId: GC_DEPLOYMENT,
        attemptNumber: 1,
        workerId: 'worker-a',
        status: 'leased',
        leasedAt: GC_NOW,
        heartbeatAt: null,
        leaseExpiresAt: new Date(GC_NOW.getTime() + 30_000),
        finishedAt: null,
        result: null,
        error: null,
        createdAt: GC_NOW,
        ...overrides,
    }
}

export function makeScheduleRun(
    overrides: Partial<RuntimeScheduleRunRecord> = {}
): RuntimeScheduleRunRecord {
    return {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        scheduleId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        organizationId: GC_ORG_A,
        serviceId: GC_SERVICE,
        deploymentId: GC_DEPLOYMENT,
        environment: 'production',
        trigger: 'schedule',
        actorType: 'scheduler',
        actorId: null,
        status: 'enqueued',
        jobId: null,
        scheduledFor: GC_NOW,
        startedAt: null,
        finishedAt: null,
        error: null,
        createdAt: new Date(GC_NOW.getTime() - 10_000),
        updatedAt: new Date(GC_NOW.getTime() - 10_000),
        ...overrides,
    }
}

export function makeLease(
    overrides: Partial<RuntimePortLeaseRecord> = {}
): RuntimePortLeaseRecord {
    return {
        id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        ...tenant(GC_ORG_A),
        nodeId: 'node-a',
        processId: null,
        port: 8080,
        protocol: 'tcp',
        status: 'active',
        reason: null,
        releasedAt: null,
        expiresAt: new Date(GC_NOW.getTime() - 1_000),
        createdAt: new Date(GC_NOW.getTime() - 60_000),
        updatedAt: new Date(GC_NOW.getTime() - 60_000),
        ...overrides,
    }
}

export function makeTask(
    overrides: Partial<RuntimeAppTaskRecord> = {}
): RuntimeAppTaskRecord {
    return {
        taskId: '12121212-1212-4121-8121-121212121212',
        ...tenant(GC_ORG_A),
        nodeId: 'node-a',
        image: 'registry.example/app',
        imageDigest: `sha256:${'a'.repeat(64)}`,
        command: ['echo', 'hi'],
        commandDigest: 'digest',
        status: 'running',
        exitCode: null,
        output: '',
        outputTruncated: false,
        timedOut: false,
        timeoutMs: 10_000,
        ttlSeconds: 60,
        maxOutputBytes: 1024,
        containerId: null,
        error: null,
        startedAt: GC_NOW,
        finishedAt: null,
        expiresAt: new Date(GC_NOW.getTime() - 1_000),
        createdAt: GC_NOW,
        updatedAt: GC_NOW,
        ...overrides,
    }
}

export function makeStorageLease(
    overrides: Partial<RuntimeAppStorageLeaseGcRow> = {}
): RuntimeAppStorageLeaseGcRow {
    return {
        id: '13131313-1313-4131-8131-131313131313',
        ...tenant(GC_ORG_A),
        bucketId: '14141414-1414-4141-8141-141414141414',
        bucketName: 'bucket-a',
        accessKeyId: 'access-key-id',
        status: 'active',
        expiresAt: new Date(GC_NOW.getTime() - 1_000),
        ...overrides,
    }
}

export function makeSecretLease(
    overrides: Partial<RuntimeAppSecretLeaseGcRow> = {}
): RuntimeAppSecretLeaseGcRow {
    return {
        id: '15151515-1515-4151-8151-151515151515',
        ...tenant(GC_ORG_A),
        secretRef: 'DATABASE_URL',
        action: 'read',
        status: 'active',
        expiresAt: new Date(GC_NOW.getTime() - 1_000),
        ...overrides,
    }
}

export type FakeGcContainer = {
    readonly id: string
    readonly name: string
    readonly labels: Record<string, string>
    status: string
}

export type FakeGcEngine = {
    calls: string[]
    containers: Map<string, FakeGcContainer>
    occupiedPorts: Set<string>
    failList: boolean
    failConflict: boolean
    failConflictMessage: string | null
    failInspect: boolean
    failRemoveIds: Set<string>
    listChildProcesses: () => Promise<ProcessContainerSummary[]>
    inspectProcess: (containerId: string) => Promise<{
        id: string
        status: string
        labels: Record<string, string>
    }>
    removeProcess: (
        containerId: string,
        options?: { force?: boolean }
    ) => Promise<void>
    findPortConflicts: (input: {
        nodeId: string
        port: number
        protocol: 'tcp' | 'udp'
    }) => Promise<boolean>
}

export function makeGcEngine(): FakeGcEngine {
    const engine: FakeGcEngine = {
        calls: [],
        containers: new Map(),
        occupiedPorts: new Set(),
        failList: false,
        failConflict: false,
        failConflictMessage: null,
        failInspect: false,
        failRemoveIds: new Set(),
        async listChildProcesses() {
            await Promise.resolve();
            engine.calls.push('listChildProcesses')
            if (engine.failList) {
                throw new ProcessEngineError('unavailable', 'list failed')
            }
            return [...engine.containers.values()].map((container) => ({
                id: container.id,
                name: container.name,
                labels: { ...container.labels },
                status: container.status,
            }))
        },
        async inspectProcess(containerId) {
            await Promise.resolve();
            engine.calls.push(`inspectProcess:${containerId}`)
            if (engine.failInspect) {
                throw new ProcessEngineError('unavailable', 'inspect failed')
            }
            const container = engine.containers.get(containerId)
            if (container === undefined) {
                throw new ProcessEngineError('not_found', 'missing')
            }
            return {
                id: container.id,
                status: container.status,
                labels: { ...container.labels },
            }
        },
        async removeProcess(containerId) {
            await Promise.resolve();
            engine.calls.push(`removeProcess:${containerId}`)
            if (engine.failRemoveIds.has(containerId)) {
                throw new ProcessEngineError('unavailable', 'remove failed')
            }
            const container = engine.containers.get(containerId)
            if (container === undefined) {
                throw new ProcessEngineError('not_found', 'missing')
            }
            engine.containers.delete(containerId)
        },
        async findPortConflicts(input) {
            await Promise.resolve();
            engine.calls.push(
                `findPortConflicts:${input.nodeId}:${String(input.port)}:${input.protocol}`
            )
            if (engine.failConflict) {
                throw new ProcessEngineError(
                    'unavailable',
                    engine.failConflictMessage ?? 'conflict probe failed'
                )
            }
            return engine.occupiedPorts.has(
                `${input.nodeId}:${String(input.port)}:${input.protocol}`
            )
        },
    }
    return engine
}

export function makeGcHarness(
    options: {
        readonly seed?: ConstructorParameters<
            typeof InMemoryRuntimeAppGcRepository
        >[0]
        readonly engine?: FakeGcEngine | null
        readonly now?: Date
        readonly localNodeId?: string
        readonly leaseMs?: number
    } = {}
) {
    const repo = new InMemoryRuntimeAppGcRepository(options.seed ?? {})
    const engine =
        options.engine === undefined ? makeGcEngine() : options.engine
    let now = options.now ?? GC_NOW
    const service = new RuntimeAppGcService.live({
        now: () => now,
        actorId: 'test-actor',
        localNodeId: options.localNodeId,
        leaseMs: options.leaseMs,
    })
    const baseContext = Context.empty().pipe(
        Context.add(RuntimeAppGcRepository, repo)
    )
    const context =
        engine === null
            ? baseContext
            : baseContext.pipe(Context.add(ProcessEnginePort, engine as never))
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            (effect as Effect.Effect<A, E>).pipe(
                Effect.provide(context as never)
            )
        )
    return {
        repo,
        engine,
        service,
        run,
        now: () => now,
        setNow: (date: Date) => {
            now = date
        },
    }
}

import '@orpc/effect/extensions/effect'

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { getEventMeta } from '@orpc/server'
import { Context, Effect } from 'effect'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'
import { encodeRuntimeEventCursor } from '@deployer/runtime-app-contracts'

import {
    openRuntimeGovernanceStore,
    type RuntimeGovernanceStoreShape,
} from '../../../local/runtime-audit-store/runtime-audit-store'
import { NodeState } from '../../node/services/node-state/node-state.service'
import {
    RuntimeDomainConflictError,
    RuntimeDomainDeadlineExceededError,
    RuntimeDomainGateway,
    RuntimeDomainNotFoundError,
    RuntimeDomainPayloadTooLargeError,
    RuntimeDomainPreconditionError,
    RuntimeDomainResourceExhaustedError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainGatewayShape,
    type RuntimeDomainWatchChunk,
    type RuntimeEventPublish,
    type RuntimeJob,
    type RuntimeLifecycleEvent,
    type RuntimeProcess,
    type RuntimeProcessList,
    type RuntimeProcessLogLine,
    type RuntimeScheduleRun,
} from '../services/runtime-domain-gateway.service'
import {
    RuntimeEventsInvalidArgumentError,
    RuntimeEventsService,
} from '../services/runtime-events.service'
import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import {
    RuntimeJobsInvalidArgumentError,
    RuntimeJobsService,
} from '../services/runtime-jobs.service'
import {
    RuntimeProcessesInvalidArgumentError,
    RuntimeProcessesService,
} from '../services/runtime-processes.service'
import {
    RuntimeSchedulesInvalidArgumentError,
    RuntimeSchedulesService,
} from '../services/runtime-schedules.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeController } from './runtime.controller'

const PROCESS_ID = '00000000-0000-4000-8000-000000000401'
const JOB_ID = '00000000-0000-4000-8000-000000000403'
const SCHEDULE_ID = '00000000-0000-4000-8000-000000000404'
const RUN_ID = '00000000-0000-4000-8000-000000000405'
const IMAGE = `ghcr.io/deployer/tool@sha256:${'a'.repeat(64)}`

const ALL_SCOPES = [
    'identity',
    'processes.read',
    'processes.write',
    'processes.exec',
    'jobs.read',
    'jobs.write',
    'schedules.read',
    'schedules.manage',
    'events.read',
    'events.publish',
] as const

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: [...ALL_SCOPES],
    expiresAt: 4_102_444_800_000,
}

const GENERATED_AT = '2026-01-01T00:00:00.000Z'

const PROCESS: RuntimeProcess = {
    id: PROCESS_ID,
    serviceId: PRINCIPAL.serviceId,
    deploymentId: PRINCIPAL.deploymentId,
    environment: PRINCIPAL.environment,
    workloadId: PRINCIPAL.workloadId,
    nodeId: PRINCIPAL.node,
    name: 'job-runner',
    image: IMAGE,
    imageDigest: `sha256:${'a'.repeat(64)}`,
    command: ['true'],
    status: 'running',
    containerId: 'ctr-1',
    exitCode: null,
    restartCount: 0,
    pidsLimit: 128,
    memoryBytes: 268435456,
    nanoCpus: 500000000,
    diskBytes: 268435456,
    logConfig: {
        driver: 'json-file',
        maxSize: '10m',
        maxFile: 3,
    },
    ownershipLabels: { 'deployer.process': 'job-runner' },
    createdAt: GENERATED_AT,
    updatedAt: GENERATED_AT,
    expiresAt: null,
    stoppedAt: null,
    lastError: null,
}
const PROCESS_LIST: RuntimeProcessList = {
    serviceId: PRINCIPAL.serviceId,
    deploymentId: PRINCIPAL.deploymentId,
    environment: PRINCIPAL.environment,
    processes: [PROCESS],
    quota: {
        maxChildren: 4,
        createRateLimitPerMinute: 10,
        killSwitch: false,
        execEnabled: true,
        execRequiresApproval: false,
    },
    generatedAt: GENERATED_AT,
}
const JOB: RuntimeJob = {
    id: JOB_ID,
    serviceId: PRINCIPAL.serviceId,
    deploymentId: PRINCIPAL.deploymentId,
    environment: PRINCIPAL.environment,
    workloadId: PRINCIPAL.workloadId,
    name: 'job-1',
    status: 'queued',
    payload: {},
    attempts: 0,
    maxAttempts: 3,
    timeoutMs: 30000,
    ttlSeconds: 3600,
    runAt: GENERATED_AT,
    expiresAt: GENERATED_AT,
    leaseOwner: null,
    leaseExpiresAt: null,
    result: null,
    error: null,
    completedAt: null,
    cancelledAt: null,
    createdAt: GENERATED_AT,
    updatedAt: GENERATED_AT,
}
const SCHEDULE_RUN: RuntimeScheduleRun = {
    id: RUN_ID,
    scheduleId: SCHEDULE_ID,
    serviceId: PRINCIPAL.serviceId,
    deploymentId: PRINCIPAL.deploymentId,
    environment: PRINCIPAL.environment,
    trigger: 'manual',
    actorType: 'workload',
    actorId: null,
    status: 'enqueued',
    jobId: null,
    scheduledFor: null,
    startedAt: null,
    finishedAt: null,
    error: null,
    createdAt: GENERATED_AT,
    updatedAt: GENERATED_AT,
}
const EVENT_PUBLISH: RuntimeEventPublish = {
    eventId: 'evt-1',
    type: 'app.deploy.started',
    category: 'custom',
    accepted: true,
    replayed: true,
    publishedAt: GENERATED_AT,
}

const PROCESS_LOG_LINE: RuntimeProcessLogLine = {
    id: 'line-1',
    processId: PROCESS_ID,
    at: '2026-01-01T00:00:00.000Z',
    stream: 'stdout',
    level: 'info',
    message: 'hello',
}

const LIFECYCLE_EVENT: RuntimeLifecycleEvent = {
    eventId: 'evt-1',
    sequence: '42',
    type: 'app.lifecycle.started',
    category: 'lifecycle',
    source: 'publish',
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    payload: {},
    publishedAt: '2026-01-01T00:00:00.000Z',
}

type GatewayOverrides = Partial<
    Record<keyof RuntimeDomainGatewayShape, unknown>
>

function gatewayWith(overrides: GatewayOverrides): RuntimeDomainGatewayShape {
    return overrides as unknown as RuntimeDomainGatewayShape
}

function fakeRuntime(features: readonly string[]): RuntimeServiceShape {
    return {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: features as never,
            }),
    } as unknown as RuntimeServiceShape
}

let dir: string
let store: RuntimeGovernanceStoreShape

beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'runtime-g04-controller-'))
    store = await openRuntimeGovernanceStore(dir)
})

afterAll(async () => {
    await Effect.runPromise(store.close())
    rmSync(dir, { recursive: true, force: true })
})

function contextFor(options: {
    readonly gateway: RuntimeDomainGatewayShape
    readonly features?: readonly string[]
    readonly scopes?: readonly string[]
    readonly headers?: Record<string, string | string[]>
    readonly overrides?: {
        readonly processes?: unknown
        readonly jobs?: unknown
        readonly schedules?: unknown
        readonly events?: unknown
    }
}) {
    const idempotency = new RuntimeIdempotencyService.live(store)
    const context = Context.make(
        RuntimeService,
        fakeRuntime(
            options.features ?? ['processes', 'jobs', 'schedules', 'events']
        )
    )
        .pipe(Context.add(RuntimeIdempotencyService, idempotency as never))
        .pipe(
            Context.add(
                RuntimeProcessesService,
                (options.overrides?.processes ??
                    new RuntimeProcessesService.live()) as never
            )
        )
        .pipe(
            Context.add(
                RuntimeJobsService,
                (options.overrides?.jobs ??
                    new RuntimeJobsService.live()) as never
            )
        )
        .pipe(
            Context.add(
                RuntimeSchedulesService,
                (options.overrides?.schedules ??
                    new RuntimeSchedulesService.live()) as never
            )
        )
        .pipe(
            Context.add(
                RuntimeEventsService,
                (options.overrides?.events ??
                    new RuntimeEventsService.live()) as never
            )
        )
        .pipe(Context.add(RuntimeDomainGateway, options.gateway as never))
        .pipe(Context.add(NodeState, {} as never))
    return {
        'effect/context': context,
        workload: {
            ...PRINCIPAL,
            scopes: options.scopes ?? [...ALL_SCOPES],
        },
        request: { headers: options.headers ?? {} },
        requestId: 'req-1',
    }
}

async function* chunksOf<T>(
    values: readonly T[],
    onClose?: () => void
): AsyncGenerator<RuntimeDomainWatchChunk<T>, void, undefined> {
    await Promise.resolve()
    try {
        for (const value of values) {
            yield { cursor: 'cursor', event: value }
        }
    } finally {
        onClose?.()
    }
}

describe('RuntimeController G04 procedures', () => {
    const controller = new RuntimeController()

    it('gates new routes on scopes first and then advertised features', async () => {
        const listProcesses = vi.fn(() => Effect.succeed(PROCESS_LIST))
        const gateway = gatewayWith({ listProcesses })

        const featureDenied = await callProcedure(
            controller.processesList(),
            {},
            contextFor({
                gateway,
                features: ['identity'],
                scopes: ['processes.read'],
            })
        ).catch((error: unknown) => error)
        expect(featureDenied).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                details: { feature: 'processes' },
            },
        })
        expect(listProcesses).not.toHaveBeenCalled()

        const scopeDenied = await callProcedure(
            controller.processesList(),
            {},
            contextFor({
                gateway,
                features: ['processes'],
                scopes: ['identity'],
            })
        ).catch((error: unknown) => error)
        expect(scopeDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })

        const execScopeDenied = await callProcedure(
            controller.processesExec(),
            {
                processId: PROCESS_ID,
                command: ['id'],
            },
            contextFor({
                gateway,
                features: ['processes'],
                scopes: ['processes.write', 'processes.read'],
            })
        ).catch((error: unknown) => error)
        expect(execScopeDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })

        const awaitFeatureDenied = await callProcedure(
            controller.jobsAwait(),
            {
                params: { jobId: JOB_ID },
                body: { timeoutMs: 5000 },
            },
            contextFor({
                gateway,
                features: ['identity'],
                scopes: ['jobs.read'],
            })
        ).catch((error: unknown) => error)
        expect(awaitFeatureDenied).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, details: { feature: 'jobs' } },
        })

        const deleteScopeDenied = await callProcedure(
            controller.schedulesDelete(),
            { params: { scheduleId: SCHEDULE_ID } },
            contextFor({
                gateway,
                features: ['schedules'],
                scopes: ['schedules.read'],
            })
        ).catch((error: unknown) => error)
        expect(deleteScopeDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })

        const lifecycleScopeDenied = await callProcedure(
            controller.eventsLifecycle(),
            { query: {} },
            contextFor({
                gateway,
                features: ['events'],
                scopes: ['events.publish'],
            })
        ).catch((error: unknown) => error)
        expect(lifecycleScopeDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
    })

    it('replays process create by idempotency key and rejects conflicting bodies', async () => {
        const createProcess = vi.fn(() => Effect.succeed(PROCESS))
        const gateway = gatewayWith({ createProcess })
        const context = contextFor({
            gateway,
            headers: { 'idempotency-key': 'proc-idem-1' },
        })
        const body = { image: IMAGE, command: ['true'] }

        await expect(
            callProcedure(controller.processesCreate(), body, context)
        ).resolves.toEqual(PROCESS)
        await expect(
            callProcedure(controller.processesCreate(), body, context)
        ).resolves.toEqual(PROCESS)
        expect(createProcess).toHaveBeenCalledTimes(1)
        expect(createProcess).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            { image: IMAGE, command: ['true'], ttlSeconds: 3600 }
        )

        const conflict = await callProcedure(
            controller.processesCreate(),
            { image: IMAGE, command: ['false'] },
            context
        ).catch((error: unknown) => error)
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'idempotency_conflict' },
        })
        expect(createProcess).toHaveBeenCalledTimes(1)
    })

    it('serves policy get/update, start and signal with scopes, idempotency and typed details', async () => {
        const policy = {
            maxChildren: 8,
            createRateLimitPerMinute: 10,
            killSwitch: false,
            execEnabled: true,
            execRequiresApproval: false,
            taskCommandAllowlist: null,
            maxCpuNano: 1000000000,
            maxMemoryBytes: 536870912,
            runAsUid: 1000,
            runAsGid: 1000,
            privileged: false,
            capabilitiesDrop: ['ALL'],
            capabilitiesAdd: [],
            readonlyRootfs: true,
            noNewPrivileges: true,
            seccompProfile: 'RuntimeDefault',
            revision: 1,
        }
        const getProcessPolicy = vi.fn(() => Effect.succeed(policy as never))
        const updateProcessPolicy = vi.fn(() =>
            Effect.succeed({ ...policy, maxChildren: 4, revision: 2 } as never)
        )
        const startProcess = vi.fn(() => Effect.succeed(PROCESS))
        const signalProcess = vi.fn(() => Effect.succeed(PROCESS))
        const gateway = gatewayWith({
            getProcessPolicy,
            updateProcessPolicy,
            startProcess,
            signalProcess,
        })

        const readContext = contextFor({
            gateway,
            features: ['processes'],
            scopes: ['processes.read'],
        })
        await expect(
            callProcedure(controller.processesPolicyGet(), {}, readContext)
        ).resolves.toMatchObject({ revision: 1 })
        expect(getProcessPolicy).toHaveBeenCalledTimes(1)

        const writeDenied = await callProcedure(
            controller.processesPolicyUpdate(),
            { maxChildren: 4 },
            readContext
        ).catch((error: unknown) => error)
        expect(writeDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        const startDenied = await callProcedure(
            controller.processesStart(),
            { params: { processId: PROCESS_ID } },
            readContext
        ).catch((error: unknown) => error)
        expect(startDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        const signalDenied = await callProcedure(
            controller.processesSignal(),
            {
                params: { processId: PROCESS_ID },
                body: { signal: 'SIGTERM' },
            },
            readContext
        ).catch((error: unknown) => error)
        expect(signalDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })

        const writeContext = contextFor({
            gateway,
            features: ['processes'],
            scopes: ['processes.write'],
            headers: { 'idempotency-key': 'ctrl-policy-update' },
        })
        await expect(
            callProcedure(
                controller.processesPolicyUpdate(),
                { maxChildren: 4 },
                writeContext
            )
        ).resolves.toMatchObject({ maxChildren: 4, revision: 2 })
        await expect(
            callProcedure(
                controller.processesPolicyUpdate(),
                { maxChildren: 4 },
                writeContext
            )
        ).resolves.toMatchObject({ maxChildren: 4, revision: 2 })
        expect(updateProcessPolicy).toHaveBeenCalledTimes(1)
        const conflict = await callProcedure(
            controller.processesPolicyUpdate(),
            { maxChildren: 5 },
            writeContext
        ).catch((error: unknown) => error)
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'idempotency_conflict' },
        })

        const startContext = contextFor({
            gateway,
            features: ['processes'],
            scopes: ['processes.write'],
            headers: { 'idempotency-key': 'ctrl-process-start' },
        })
        await expect(
            callProcedure(
                controller.processesStart(),
                { params: { processId: PROCESS_ID } },
                startContext
            )
        ).resolves.toEqual(PROCESS)
        await callProcedure(
            controller.processesStart(),
            { params: { processId: PROCESS_ID } },
            startContext
        )
        expect(startProcess).toHaveBeenCalledTimes(1)
        expect(startProcess).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            PROCESS_ID
        )

        const signalContext = contextFor({
            gateway,
            features: ['processes'],
            scopes: ['processes.write'],
            headers: { 'idempotency-key': 'ctrl-process-signal' },
        })
        await expect(
            callProcedure(
                controller.processesSignal(),
                {
                    params: { processId: PROCESS_ID },
                    body: { signal: 'SIGTERM' },
                },
                signalContext
            )
        ).resolves.toEqual(PROCESS)
        await callProcedure(
            controller.processesSignal(),
            {
                params: { processId: PROCESS_ID },
                body: { signal: 'SIGTERM' },
            },
            signalContext
        )
        expect(signalProcess).toHaveBeenCalledTimes(1)
        expect(signalProcess).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            PROCESS_ID,
            { signal: 'SIGTERM' }
        )
        const signalConflict = await callProcedure(
            controller.processesSignal(),
            {
                params: { processId: PROCESS_ID },
                body: { signal: 'SIGKILL' },
            },
            signalContext
        ).catch((error: unknown) => error)
        expect(signalConflict).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'idempotency_conflict' },
        })

        const typedGateway = gatewayWith({
            updateProcessPolicy: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainPreconditionError(
                        'runtime',
                        'hardening_policy_weakening_forbidden',
                        {
                            field: 'privileged',
                            dependency: 'process-policy',
                            manualPath:
                                'Operator → Runtime → workload process policy',
                        }
                    )
                )
            ),
        })
        const typed = await callProcedure(
            controller.processesPolicyUpdate(),
            { privileged: true },
            contextFor({
                gateway: typedGateway,
                features: ['processes'],
                scopes: ['processes.write'],
            })
        ).catch((error: unknown) => error)
        expect(typed).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'hardening_policy_weakening_forbidden',
                details: {
                    field: 'privileged',
                    dependency: 'process-policy',
                    manualPath: 'Operator → Runtime → workload process policy',
                },
            },
        })
    })

    it('maps process exec failures to typed contract errors', async () => {
        const failures = [
            [
                new RuntimeDomainPreconditionError('runtime', 'exec_disabled'),
                'FAILED_PRECONDITION',
                412,
                'exec_disabled',
            ],
            [
                new RuntimeDomainNotFoundError('runtime', 'process_not_found'),
                'NOT_FOUND',
                404,
                'process_not_found',
            ],
            [
                new RuntimeDomainResourceExhaustedError(
                    'runtime',
                    'quota_exceeded',
                    1500
                ),
                'RESOURCE_EXHAUSTED',
                429,
                'quota_exceeded',
            ],
            [
                new RuntimeDomainUnavailableError(
                    'runtime',
                    'domain_unavailable',
                    503
                ),
                'UNAVAILABLE',
                503,
                'domain_unavailable',
            ],
        ] as const

        for (const [error, code, statusCode, reason] of failures) {
            const execProcess = vi.fn(() => Effect.fail(error))
            const gateway = gatewayWith({ execProcess })
            const rejection = await callProcedure(
                controller.processesExec(),
                {
                    processId: PROCESS_ID,
                    command: ['id'],
                },
                contextFor({
                    gateway,
                    features: ['processes'],
                    scopes: ['processes.exec'],
                })
            ).catch((cause: unknown) => cause)
            expect(rejection).toMatchObject({
                code,
                data: { statusCode },
            })
            if (code === 'RESOURCE_EXHAUSTED') {
                expect(rejection).toMatchObject({
                    data: { reason, retryable: true, retryAfterMs: 1500 },
                })
            } else if (code === 'FAILED_PRECONDITION') {
                expect(rejection).toMatchObject({ data: { reason } })
            }
        }
    })

    it('maps new service invalid-argument errors to 400 INVALID_ARGUMENT', async () => {
        const cases = [
            {
                call: () =>
                    callProcedure(
                        controller.processesCreate(),
                        { image: IMAGE, command: ['true'] },
                        contextFor({
                            gateway: gatewayWith({}),
                            features: ['processes'],
                            scopes: ['processes.write'],
                            overrides: {
                                processes: {
                                    create: () =>
                                        Effect.fail(
                                            new RuntimeProcessesInvalidArgumentError(
                                                'invalid_process_input',
                                                'bad process'
                                            )
                                        ),
                                },
                            },
                        })
                    ),
                reason: 'invalid_process_input',
            },
            {
                call: () =>
                    callProcedure(
                        controller.jobsCancel(),
                        { params: { jobId: JOB_ID } },
                        contextFor({
                            gateway: gatewayWith({}),
                            features: ['jobs'],
                            scopes: ['jobs.write'],
                            overrides: {
                                jobs: {
                                    cancel: () =>
                                        Effect.fail(
                                            new RuntimeJobsInvalidArgumentError(
                                                'invalid_job_id',
                                                'bad job'
                                            )
                                        ),
                                },
                            },
                        })
                    ),
                reason: 'invalid_job_id',
            },
            {
                call: () =>
                    callProcedure(
                        controller.schedulesCreate(),
                        {
                            name: 'nightly',
                            kind: 'cron',
                            expression: '0 0 * * *',
                        },
                        contextFor({
                            gateway: gatewayWith({}),
                            features: ['schedules'],
                            scopes: ['schedules.manage'],
                            overrides: {
                                schedules: {
                                    create: () =>
                                        Effect.fail(
                                            new RuntimeSchedulesInvalidArgumentError(
                                                'invalid_create_input',
                                                'bad schedule'
                                            )
                                        ),
                                },
                            },
                        })
                    ),
                reason: 'invalid_create_input',
            },
            {
                call: () =>
                    callProcedure(
                        controller.eventsPublish(),
                        { eventId: 'evt-1', type: 'app.deploy.started' },
                        contextFor({
                            gateway: gatewayWith({}),
                            features: ['events'],
                            scopes: ['events.publish'],
                            overrides: {
                                events: {
                                    publish: () =>
                                        Effect.fail(
                                            new RuntimeEventsInvalidArgumentError(
                                                'invalid_publish_input',
                                                'bad event'
                                            )
                                        ),
                                },
                            },
                        })
                    ),
                reason: 'invalid_publish_input',
            },
        ] as const

        for (const entry of cases) {
            const rejection = await entry
                .call()
                .catch((error: unknown) => error)
            expect(rejection).toMatchObject({
                code: 'INVALID_ARGUMENT',
                data: { statusCode: 400, reason: entry.reason },
            })
        }
    })

    it('bounds jobs await through the gateway and maps deadlines to 504', async () => {
        const awaitJob = vi.fn(() => Effect.succeed(JOB))
        const gateway = gatewayWith({ awaitJob })
        const context = contextFor({
            gateway,
            features: ['jobs'],
            scopes: ['jobs.read'],
        })

        await expect(
            callProcedure(
                controller.jobsAwait(),
                {
                    params: { jobId: JOB_ID },
                    body: { timeoutMs: 1234 },
                },
                context
            )
        ).resolves.toEqual(JOB)
        expect(awaitJob).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            JOB_ID,
            { timeoutMs: 1234 }
        )

        await callProcedure(
            controller.jobsAwait(),
            { params: { jobId: JOB_ID }, body: {} },
            context
        )
        expect(awaitJob).toHaveBeenLastCalledWith(expect.anything(), JOB_ID, {
            timeoutMs: 5000,
        })

        const timeoutGateway = gatewayWith({
            awaitJob: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainDeadlineExceededError(
                        'runtime',
                        'await_timeout'
                    )
                )
            ),
        })
        const timeout = await callProcedure(
            controller.jobsAwait(),
            { params: { jobId: JOB_ID }, body: {} },
            contextFor({
                gateway: timeoutGateway,
                features: ['jobs'],
                scopes: ['jobs.read'],
            })
        ).catch((error: unknown) => error)
        expect(timeout).toMatchObject({
            code: 'DEADLINE_EXCEEDED',
            data: { statusCode: 504, reason: 'await_timeout' },
        })
    })

    it('maps schedule rowVersion conflicts to 409 and replays runNow mutations', async () => {
        const updateSchedule = vi.fn(() =>
            Effect.fail(
                new RuntimeDomainConflictError(
                    'runtime',
                    'row_version_conflict'
                )
            )
        )
        const conflict = await callProcedure(
            controller.schedulesUpdate(),
            {
                params: { scheduleId: SCHEDULE_ID },
                body: { name: 'nightly-2', rowVersion: 2 },
            },
            contextFor({
                gateway: gatewayWith({ updateSchedule }),
                features: ['schedules'],
                scopes: ['schedules.manage'],
            })
        ).catch((error: unknown) => error)
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'row_version_conflict' },
        })
        expect(updateSchedule).toHaveBeenCalledWith(
            expect.anything(),
            SCHEDULE_ID,
            { name: 'nightly-2', rowVersion: 2 }
        )

        const runNowSchedule = vi.fn(() => Effect.succeed(SCHEDULE_RUN))
        const context = contextFor({
            gateway: gatewayWith({ runNowSchedule }),
            features: ['schedules'],
            scopes: ['schedules.manage'],
            headers: { 'idempotency-key': 'schedule-run-now-1' },
        })
        await expect(
            callProcedure(
                controller.schedulesRunNow(),
                {
                    params: { scheduleId: SCHEDULE_ID },
                    body: { rowVersion: 3 },
                },
                context
            )
        ).resolves.toEqual(SCHEDULE_RUN)
        await expect(
            callProcedure(
                controller.schedulesRunNow(),
                {
                    params: { scheduleId: SCHEDULE_ID },
                    body: { rowVersion: 3 },
                },
                context
            )
        ).resolves.toEqual(SCHEDULE_RUN)
        expect(runNowSchedule).toHaveBeenCalledTimes(1)
        expect(runNowSchedule).toHaveBeenCalledWith(
            expect.anything(),
            SCHEDULE_ID,
            { rowVersion: 3 }
        )
    })

    it('publishes events with defaults and maps duplicate conflicts and oversize payloads', async () => {
        const publishEvent = vi.fn(() => Effect.succeed(EVENT_PUBLISH))
        const result = await callProcedure(
            controller.eventsPublish(),
            {
                eventId: 'evt-1',
                type: 'app.deploy.started',
            },
            contextFor({
                gateway: gatewayWith({ publishEvent }),
                features: ['events'],
                scopes: ['events.publish'],
            })
        )
        expect(result).toEqual(EVENT_PUBLISH)
        expect(publishEvent).toHaveBeenCalledWith(expect.anything(), {
            eventId: 'evt-1',
            type: 'app.deploy.started',
            category: 'custom',
            payload: {},
        })

        const conflict = await callProcedure(
            controller.eventsPublish(),
            {
                eventId: 'evt-1',
                type: 'app.deploy.started',
            },
            contextFor({
                gateway: gatewayWith({
                    publishEvent: vi.fn(() =>
                        Effect.fail(
                            new RuntimeDomainConflictError(
                                'runtime',
                                'event_id_conflict'
                            )
                        )
                    ),
                }),
                features: ['events'],
                scopes: ['events.publish'],
            })
        ).catch((error: unknown) => error)
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'event_id_conflict' },
        })

        const oversized = await callProcedure(
            controller.eventsPublish(),
            {
                eventId: 'evt-1',
                type: 'app.deploy.started',
            },
            contextFor({
                gateway: gatewayWith({
                    publishEvent: vi.fn(() =>
                        Effect.fail(
                            new RuntimeDomainPayloadTooLargeError(
                                'runtime',
                                'payload_too_large'
                            )
                        )
                    ),
                }),
                features: ['events'],
                scopes: ['events.publish'],
            })
        ).catch((error: unknown) => error)
        expect(oversized).toMatchObject({
            data: { statusCode: 413, reason: 'payload_too_large' },
        })
    })

    it('resumes process logs from Last-Event-ID with query precedence, event meta ids and cancellation', async () => {
        let closed = false
        const watchProcessLogs = vi.fn(() =>
            Effect.succeed(
                chunksOf([PROCESS_LOG_LINE], () => {
                    closed = true
                })
            )
        )
        const gateway = gatewayWith({ watchProcessLogs })
        const output = await callProcedure<
            AsyncIterable<RuntimeProcessLogLine>
        >(
            controller.processesLogs(),
            {
                params: { processId: PROCESS_ID },
                query: { tail: 10 },
            },
            contextFor({
                gateway,
                features: ['processes'],
                scopes: ['processes.read'],
                headers: { 'last-event-id': 'line-from-header' },
            })
        )
        expect(watchProcessLogs).toHaveBeenCalledWith(
            expect.anything(),
            PROCESS_ID,
            { after: 'line-from-header', tail: 10, limit: 100 }
        )
        const iterator = output[Symbol.asyncIterator]()
        const first = await iterator.next()
        expect(first.done).toBe(false)
        expect(first.value).toEqual(PROCESS_LOG_LINE)
        expect(getEventMeta(first.value as RuntimeProcessLogLine)?.id).toBe(
            PROCESS_LOG_LINE.id
        )
        await iterator.return?.()
        expect(closed).toBe(true)

        const queryGateway = gatewayWith({ watchProcessLogs })
        await callProcedure(
            controller.processesLogs(),
            {
                params: { processId: PROCESS_ID },
                query: { after: 'line-from-query', tail: 1 },
            },
            contextFor({
                gateway: queryGateway,
                features: ['processes'],
                scopes: ['processes.read'],
                headers: { 'last-event-id': 'line-from-header' },
            })
        )
        expect(watchProcessLogs).toHaveBeenLastCalledWith(
            expect.anything(),
            PROCESS_ID,
            expect.objectContaining({ after: 'line-from-query' })
        )
    })

    it('resumes lifecycle events with encoded cursors and closes the iterator on cancellation', async () => {
        let closed = false
        const watchLifecycleEvents = vi.fn(() =>
            Effect.succeed(
                chunksOf([LIFECYCLE_EVENT], () => {
                    closed = true
                })
            )
        )
        const output = await callProcedure<
            AsyncIterable<RuntimeLifecycleEvent>
        >(
            controller.eventsLifecycle(),
            {
                query: { tail: 25, category: 'lifecycle' },
            },
            contextFor({
                gateway: gatewayWith({ watchLifecycleEvents }),
                features: ['events'],
                scopes: ['events.read'],
                headers: { 'last-event-id': 'evt_from_header' },
            })
        )
        expect(watchLifecycleEvents).toHaveBeenCalledWith(expect.anything(), {
            after: 'evt_from_header',
            tail: 25,
            category: 'lifecycle',
        })
        const iterator = output[Symbol.asyncIterator]()
        const first = await iterator.next()
        expect(first.done).toBe(false)
        expect(first.value).toEqual(LIFECYCLE_EVENT)
        expect(getEventMeta(first.value as RuntimeLifecycleEvent)?.id).toBe(
            encodeRuntimeEventCursor({
                sequence: LIFECYCLE_EVENT.sequence,
                publishedAt: LIFECYCLE_EVENT.publishedAt,
            })
        )
        await iterator.return?.()
        expect(closed).toBe(true)
    })
})

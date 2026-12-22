/**
 * Deployment runtime binding persistence (G05 F4).
 *
 * Records the node-local runtime socket-door contract applied to a deployment
 * (volume, socket/token paths and modes, uid/gid) or the typed refusal/failure
 * with an optimistic revision. The repository is injectable so the logic is
 * testable without Postgres; the default repository persists through the
 * existing `RuntimeDb` Drizzle handle.
 */
import { and, eq } from 'drizzle-orm'
import { Context, Effect, Option } from 'effect'

import {
    deploymentRuntimeBindings,
    type DeploymentRuntimeBindingRow,
    type DeploymentRuntimeBindingStatus,
} from '@deployer/schema/global/runtime/deployment-runtime-binding'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import {
    DEFAULT_RUNTIME_DIR,
    DEFAULT_RUNTIME_TOKEN_PATH,
    DEFAULT_SOCKET_MODE,
    DEFAULT_TOKEN_MODE,
    DEFAULT_WORKLOAD_GID,
    DEFAULT_WORKLOAD_UID,
} from '../../../runners/base/workload-hardening'
import type { WorkloadRuntimeProvisioning } from '../../../runners/base/workload-runtime.guard'

export type DeploymentRuntimeBindingRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly deploymentId: string
    readonly serviceId: string
    readonly workloadId: string
    readonly nodeId: string
    readonly runnerType: string
    readonly socketPath: string
    readonly volumeName: string
    readonly uid: number
    readonly gid: number
    readonly socketMode: number
    readonly tokenPath: string
    readonly tokenMode: number
    readonly status: DeploymentRuntimeBindingStatus
    readonly refusalCode: string | null
    readonly refusalReason: string | null
    readonly revision: number
    readonly boundAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type DeploymentRuntimeBindingScope = {
    readonly deploymentId: string
    readonly workloadId: string
    readonly nodeId: string
}

export type RecordDeploymentRuntimeBindingInput = {
    readonly organizationId: string
    readonly projectId?: string | null
    readonly deploymentId: string
    readonly serviceId: string
    readonly workloadId: string
    readonly nodeId: string
    readonly runnerType: string
    readonly provisioning?: WorkloadRuntimeProvisioning | null
    readonly status: DeploymentRuntimeBindingStatus
    readonly refusalCode?: string | null
    readonly refusalReason?: string | null
    readonly socketPath?: string | undefined
    readonly volumeName?: string | undefined
    readonly uid?: number | undefined
    readonly gid?: number | undefined
    readonly tokenPath?: string | undefined
    readonly socketMode?: number | undefined
    readonly tokenMode?: number | undefined
}

export type PersistDeploymentRuntimeBindingInput = Omit<
    DeploymentRuntimeBindingRecord,
    'revision' | 'createdAt' | 'updatedAt'
> & {
    readonly expectedRevision: number
}

export class DeploymentRuntimeBindingError extends Error {
    constructor(
        readonly reason: string,
        readonly code: 'store' | 'conflict' | 'validation' = 'store'
    ) {
        super(reason)
        this.name = 'DeploymentRuntimeBindingError'
    }
}

export type DeploymentRuntimeBindingRepository = {
    readonly findByScope: (
        scope: DeploymentRuntimeBindingScope
    ) => Effect.Effect<
        DeploymentRuntimeBindingRecord | null,
        DeploymentRuntimeBindingError,
        RuntimeDb | RuntimeDatabasePort
    >
    readonly persist: (
        input: PersistDeploymentRuntimeBindingInput
    ) => Effect.Effect<
        DeploymentRuntimeBindingRecord,
        DeploymentRuntimeBindingError,
        RuntimeDb | RuntimeDatabasePort
    >
}

const BINDING_ID_PLACEHOLDER = '00000000-0000-0000-0000-000000000000'

/** Where the runtime door contract comes from, or the disabled defaults. */
export function bindingDoorFields(
    provisioning: WorkloadRuntimeProvisioning | null | undefined,
    overrides: {
        readonly socketPath?: string | undefined
        readonly volumeName?: string | undefined
        readonly uid?: number | undefined
        readonly gid?: number | undefined
        readonly tokenPath?: string | undefined
        readonly socketMode?: number | undefined
        readonly tokenMode?: number | undefined
    } = {}
): {
    readonly socketPath: string
    readonly volumeName: string
    readonly uid: number
    readonly gid: number
    readonly socketMode: number
    readonly tokenPath: string
    readonly tokenMode: number
} {
    const enabled = provisioning?.enabled === true ? provisioning : null
    return {
        socketPath:
            overrides.socketPath ??
            enabled?.socketPath ??
            `${DEFAULT_RUNTIME_DIR}/runtime.sock`,
        volumeName:
            overrides.volumeName ??
            enabled?.volumeName ??
            'deployer-node-runtime',
        uid: overrides.uid ?? enabled?.socketUid ?? DEFAULT_WORKLOAD_UID,
        gid: overrides.gid ?? enabled?.socketGid ?? DEFAULT_WORKLOAD_GID,
        socketMode:
            overrides.socketMode ?? enabled?.socketMode ?? DEFAULT_SOCKET_MODE,
        tokenPath:
            overrides.tokenPath ??
            enabled?.tokenPath ??
            DEFAULT_RUNTIME_TOKEN_PATH,
        tokenMode:
            overrides.tokenMode ?? enabled?.tokenMode ?? DEFAULT_TOKEN_MODE,
    }
}

function validateBindingInput(
    input: RecordDeploymentRuntimeBindingInput
): void {
    if (input.organizationId.trim() === '') {
        throw new DeploymentRuntimeBindingError(
            'deployment runtime binding requires organizationId',
            'validation'
        )
    }
    if (input.deploymentId.trim() === '' || input.serviceId.trim() === '') {
        throw new DeploymentRuntimeBindingError(
            'deployment runtime binding requires deploymentId and serviceId',
            'validation'
        )
    }
    if (input.nodeId.trim() === '' || input.workloadId.trim() === '') {
        throw new DeploymentRuntimeBindingError(
            'deployment runtime binding requires nodeId and workloadId',
            'validation'
        )
    }
    const door = bindingDoorFields(input.provisioning, input)
    if (
        !Number.isInteger(door.uid) ||
        !Number.isInteger(door.gid) ||
        door.uid <= 0 ||
        door.gid <= 0 ||
        door.uid > 2_147_483_647 ||
        door.gid > 2_147_483_647
    ) {
        throw new DeploymentRuntimeBindingError(
            `deployment runtime binding requires non-root numeric uid/gid (got ${String(door.uid)}:${String(door.gid)})`,
            'validation'
        )
    }
    if (door.socketMode !== DEFAULT_SOCKET_MODE) {
        throw new DeploymentRuntimeBindingError(
            'deployment runtime binding socket mode must be 0660',
            'validation'
        )
    }
    if (door.tokenMode !== DEFAULT_TOKEN_MODE) {
        throw new DeploymentRuntimeBindingError(
            'deployment runtime binding token mode must be 0400',
            'validation'
        )
    }
    if (input.status === 'refused' || input.status === 'failed') {
        if (
            input.refusalCode === undefined ||
            input.refusalCode === null ||
            input.refusalCode.trim() === ''
        ) {
            throw new DeploymentRuntimeBindingError(
                `deployment runtime binding status '${input.status}' requires refusalCode`,
                'validation'
            )
        }
    }
}

function rowToRecord(
    row: DeploymentRuntimeBindingRow
): DeploymentRuntimeBindingRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        deploymentId: row.deploymentId,
        serviceId: row.serviceId,
        workloadId: row.workloadId,
        nodeId: row.nodeId,
        runnerType: row.runnerType,
        socketPath: row.socketPath,
        volumeName: row.volumeName,
        uid: row.uid,
        gid: row.gid,
        socketMode: row.socketMode,
        tokenPath: row.tokenPath,
        tokenMode: row.tokenMode,
        status: row.status,
        refusalCode: row.refusalCode,
        refusalReason: row.refusalReason,
        revision: row.revision,
        boundAt: row.boundAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function storeError(
    operation: string,
    cause: unknown
): DeploymentRuntimeBindingError {
    if (cause instanceof DeploymentRuntimeBindingError) return cause
    return new DeploymentRuntimeBindingError(
        `deployment runtime binding ${operation} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        'store'
    )
}

/** Postgres-backed binding repository using the existing RuntimeDb handle. */
export class RuntimeDbDeploymentRuntimeBindingRepository implements DeploymentRuntimeBindingRepository {
    findByScope(
        scope: DeploymentRuntimeBindingScope
    ): Effect.Effect<
        DeploymentRuntimeBindingRecord | null,
        DeploymentRuntimeBindingError,
        RuntimeDb | RuntimeDatabasePort
    > {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            const rows = yield* database
                .use(async (tx) =>
                    tx
                        .select()
                        .from(deploymentRuntimeBindings)
                        .where(
                            and(
                                eq(
                                    deploymentRuntimeBindings.deploymentId,
                                    scope.deploymentId
                                ),
                                eq(
                                    deploymentRuntimeBindings.workloadId,
                                    scope.workloadId
                                ),
                                eq(
                                    deploymentRuntimeBindings.nodeId,
                                    scope.nodeId
                                )
                            )
                        )
                        .limit(1)
                )
                .pipe(Effect.mapError((cause) => storeError('lookup', cause)))
            const row = rows[0]
            return row === undefined ? null : rowToRecord(row)
        })
    }

    persist(
        input: PersistDeploymentRuntimeBindingInput
    ): Effect.Effect<
        DeploymentRuntimeBindingRecord,
        DeploymentRuntimeBindingError,
        RuntimeDb | RuntimeDatabasePort
    > {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            const now = new Date()
            const row = yield* database
                .use(async (tx) => {
                    const existing = await tx
                        .select()
                        .from(deploymentRuntimeBindings)
                        .where(
                            and(
                                eq(
                                    deploymentRuntimeBindings.deploymentId,
                                    input.deploymentId
                                ),
                                eq(
                                    deploymentRuntimeBindings.workloadId,
                                    input.workloadId
                                ),
                                eq(
                                    deploymentRuntimeBindings.nodeId,
                                    input.nodeId
                                )
                            )
                        )
                        .limit(1)
                    const current = existing[0]
                    if (current === undefined) {
                        if (input.expectedRevision !== 1) {
                            throw new DeploymentRuntimeBindingError(
                                'deployment runtime binding changed concurrently',
                                'conflict'
                            )
                        }
                        const inserted = await tx
                            .insert(deploymentRuntimeBindings)
                            .values({
                                id:
                                    input.id === BINDING_ID_PLACEHOLDER
                                        ? undefined
                                        : input.id,
                                organizationId: input.organizationId,
                                projectId: input.projectId,
                                deploymentId: input.deploymentId,
                                serviceId: input.serviceId,
                                workloadId: input.workloadId,
                                nodeId: input.nodeId,
                                runnerType: input.runnerType,
                                socketPath: input.socketPath,
                                volumeName: input.volumeName,
                                uid: input.uid,
                                gid: input.gid,
                                socketMode: input.socketMode,
                                tokenPath: input.tokenPath,
                                tokenMode: input.tokenMode,
                                status: input.status,
                                refusalCode: input.refusalCode,
                                refusalReason: input.refusalReason,
                                revision: 1,
                                boundAt: input.boundAt,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .returning()
                        return inserted[0]
                    }
                    if (current.revision !== input.expectedRevision) {
                        throw new DeploymentRuntimeBindingError(
                            `deployment runtime binding revision changed concurrently (expected ${String(input.expectedRevision)}, actual ${String(current.revision)})`,
                            'conflict'
                        )
                    }
                    const updated = await tx
                        .update(deploymentRuntimeBindings)
                        .set({
                            runnerType: input.runnerType,
                            socketPath: input.socketPath,
                            volumeName: input.volumeName,
                            uid: input.uid,
                            gid: input.gid,
                            socketMode: input.socketMode,
                            tokenPath: input.tokenPath,
                            tokenMode: input.tokenMode,
                            status: input.status,
                            refusalCode: input.refusalCode,
                            refusalReason: input.refusalReason,
                            revision: current.revision + 1,
                            boundAt: input.boundAt,
                            updatedAt: now,
                        })
                        .where(
                            and(
                                eq(deploymentRuntimeBindings.id, current.id),
                                eq(
                                    deploymentRuntimeBindings.revision,
                                    current.revision
                                )
                            )
                        )
                        .returning()
                    if (updated[0] === undefined) {
                        throw new DeploymentRuntimeBindingError(
                            'deployment runtime binding changed concurrently',
                            'conflict'
                        )
                    }
                    return updated[0]
                })
                .pipe(
                    Effect.mapError((cause) =>
                        cause instanceof DeploymentRuntimeBindingError
                            ? cause
                            : storeError('persist', cause)
                    )
                )
            if (row === undefined) {
                return yield* Effect.fail(
                    new DeploymentRuntimeBindingError(
                        'deployment runtime binding persist returned no row'
                    )
                )
            }
            return rowToRecord(row)
        })
    }
}

/** In-memory repository for specs and the optional runner recorder. */
export class InMemoryDeploymentRuntimeBindingRepository implements DeploymentRuntimeBindingRepository {
    private readonly rows = new Map<
        string,
        PersistDeploymentRuntimeBindingInput & {
            id: string
            revision: number
            createdAt: Date
            updatedAt: Date
        }
    >()

    private key(scope: DeploymentRuntimeBindingScope): string {
        return `${scope.deploymentId}:${scope.workloadId}:${scope.nodeId}`
    }

    findByScope(
        scope: DeploymentRuntimeBindingScope
    ): Effect.Effect<
        DeploymentRuntimeBindingRecord | null,
        DeploymentRuntimeBindingError,
        RuntimeDb | RuntimeDatabasePort
    > {
        const row = this.rows.get(this.key(scope))
        return Effect.succeed(
            row === undefined
                ? null
                : rowToRecord(row as DeploymentRuntimeBindingRow)
        )
    }

    persist(
        input: PersistDeploymentRuntimeBindingInput
    ): Effect.Effect<
        DeploymentRuntimeBindingRecord,
        DeploymentRuntimeBindingError,
        RuntimeDb | RuntimeDatabasePort
    > {
        const self = this
        return Effect.gen(function* () {
            const key = self.key(input)
            const existing = self.rows.get(key)
            if (existing === undefined && input.expectedRevision !== 1) {
                return yield* Effect.fail(
                    new DeploymentRuntimeBindingError(
                        'deployment runtime binding changed concurrently',
                        'conflict'
                    )
                )
            }
            if (
                existing !== undefined &&
                existing.revision !== input.expectedRevision
            ) {
                return yield* Effect.fail(
                    new DeploymentRuntimeBindingError(
                        'deployment runtime binding changed concurrently',
                        'conflict'
                    )
                )
            }
            const now = new Date()
            const next = {
                ...input,
                id: existing?.id ?? input.id,
                revision: (existing?.revision ?? 0) + 1,
                createdAt: existing?.createdAt ?? now,
                updatedAt: now,
            }
            self.rows.set(key, next)
            return rowToRecord(next as DeploymentRuntimeBindingRow)
        })
    }
}

/** Persist/update the binding with validation and optimistic revision. */
export class DeploymentRuntimeBindingService {
    constructor(
        private readonly repository: DeploymentRuntimeBindingRepository = new RuntimeDbDeploymentRuntimeBindingRepository(),
        private readonly now: () => Date = () => new Date()
    ) {}

    record(
        input: RecordDeploymentRuntimeBindingInput
    ): Effect.Effect<
        DeploymentRuntimeBindingRecord,
        DeploymentRuntimeBindingError,
        never
    > {
        const self = this
        return Effect.gen(function* () {
            try {
                validateBindingInput(input)
            } catch (cause) {
                return yield* Effect.fail(
                    cause instanceof DeploymentRuntimeBindingError
                        ? cause
                        : new DeploymentRuntimeBindingError(
                              String(cause),
                              'validation'
                          )
                )
            }
            const door = bindingDoorFields(input.provisioning, input)
            const scope: DeploymentRuntimeBindingScope = {
                deploymentId: input.deploymentId,
                workloadId: input.workloadId,
                nodeId: input.nodeId,
            }
            const existing = yield* self.repository.findByScope(scope).pipe(
                Effect.provideService(RuntimeDb, {} as never),
                Effect.provideService(RuntimeDatabasePort, {} as never),
                Effect.mapError((cause) => cause)
            )
            const expectedRevision = existing === null ? 1 : existing.revision
            const boundAt =
                input.status === 'bound'
                    ? self.now()
                    : (existing?.boundAt ?? null)
            return yield* self.repository
                .persist({
                    id: existing?.id ?? BINDING_ID_PLACEHOLDER,
                    organizationId: input.organizationId,
                    projectId: input.projectId ?? null,
                    deploymentId: input.deploymentId,
                    serviceId: input.serviceId,
                    workloadId: input.workloadId,
                    nodeId: input.nodeId,
                    runnerType: input.runnerType,
                    socketPath: door.socketPath,
                    volumeName: door.volumeName,
                    uid: door.uid,
                    gid: door.gid,
                    socketMode: door.socketMode,
                    tokenPath: door.tokenPath,
                    tokenMode: door.tokenMode,
                    status: input.status,
                    refusalCode: input.refusalCode ?? null,
                    refusalReason: input.refusalReason ?? null,
                    boundAt,
                    expectedRevision,
                })
                .pipe(
                    Effect.provideService(RuntimeDb, {} as never),
                    Effect.provideService(RuntimeDatabasePort, {} as never)
                )
        })
    }
}

/** Optional Effect writer tag a runner can record through when the app provides it. */
export type RuntimeBindingRecorderShape = {
    readonly record: (
        input: RecordDeploymentRuntimeBindingInput
    ) => Effect.Effect<DeploymentRuntimeBindingRecord, unknown, never>
}

export class RuntimeBindingRecorder extends Context.Service<
    RuntimeBindingRecorder,
    RuntimeBindingRecorderShape
>()('runtime/RuntimeBindingRecorder') {}

/**
 * Record through the optional recorder without making it a required runner
 * dependency, so existing runner specs keep working without a database.
 */
export function recordRuntimeBindingOptional(
    input: RecordDeploymentRuntimeBindingInput
): Effect.Effect<void, never, never> {
    return Effect.serviceOption(RuntimeBindingRecorder).pipe(
        Effect.flatMap((recorder) =>
            Option.isSome(recorder)
                ? recorder.value.record(input).pipe(Effect.ignore)
                : Effect.void
        ),
        Effect.catch(() => Effect.void)
    )
}

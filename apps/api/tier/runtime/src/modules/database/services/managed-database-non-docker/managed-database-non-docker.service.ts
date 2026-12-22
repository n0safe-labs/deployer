import { Context, Effect, Option } from 'effect'

import { KubernetesManagedDatabaseAdapter } from './kubernetes-managed-database.adapter'
import {
    ManagedDatabaseNotFoundError,
    ManagedDatabaseRuntimeDependencyError,
    ManagedDatabaseRuntimeIdempotencyConflictError,
    ManagedDatabaseRuntimeRefusedError,
    ManagedDatabaseRuntimeStoreError,
    ManagedDatabaseRuntimeUpstreamError,
    ManagedDatabaseRuntimeValidationError,
    type ManagedDatabaseRuntimeAdapterError,
} from './managed-database-non-docker.errors'
import {
    ManagedDatabaseNonDockerRepository,
    ManagedDatabaseNonDockerSourcePort,
    type ManagedDatabaseRuntimeOperationRecord,
    type ManagedDatabaseRuntimeResourceRecord,
} from './managed-database-non-docker.repository'
import {
    managedDatabaseRuntimeExternalName,
    managedDatabaseRuntimeRequestHash,
    normalizeRuntimeIdempotencyKey,
    validateManagedDatabaseId,
    validateOrganizationId,
    validateProvider,
    type ManagedDatabaseNonDockerDatabase,
    type ManagedDatabaseRuntimeAdapter,
    type ManagedDatabaseRuntimeApplyResult,
    type ManagedDatabaseRuntimeDeleteResult,
    type ManagedDatabaseRuntimeOperationKind,
    type ManagedDatabaseRuntimeProvider,
} from './managed-database-non-docker.rules'
import { NomadManagedDatabaseAdapter } from './nomad-managed-database.adapter'

export type ManagedDatabaseNonDockerLifecycleServiceOptions = {
    readonly now?: () => Date
    readonly kubernetesAdapter?: ManagedDatabaseRuntimeAdapter
    readonly nomadAdapter?: ManagedDatabaseRuntimeAdapter
}

export type ManagedDatabaseNonDockerOperationInput = {
    readonly organizationId: string
    readonly managedDatabaseId: string
    readonly provider: string
    readonly idempotencyKey: string
    readonly clusterId?: string | undefined
    readonly namespace?: string | undefined
}

export type ManagedDatabaseRuntimeOperationOutcome = {
    readonly operation: ManagedDatabaseRuntimeOperationRecord
    readonly resource: ManagedDatabaseRuntimeResourceRecord | null
}

export type ManagedDatabaseNonDockerLifecycleServiceShape = {
    readonly provision: (
        input: ManagedDatabaseNonDockerOperationInput
    ) => Effect.Effect<
        ManagedDatabaseRuntimeOperationOutcome,
        | ManagedDatabaseNotFoundError
        | ManagedDatabaseRuntimeIdempotencyConflictError
        | ManagedDatabaseRuntimeValidationError
        | ManagedDatabaseRuntimeStoreError,
        ManagedDatabaseNonDockerRepository
    >
    readonly update: (
        input: ManagedDatabaseNonDockerOperationInput
    ) => Effect.Effect<
        ManagedDatabaseRuntimeOperationOutcome,
        | ManagedDatabaseNotFoundError
        | ManagedDatabaseRuntimeIdempotencyConflictError
        | ManagedDatabaseRuntimeValidationError
        | ManagedDatabaseRuntimeStoreError,
        ManagedDatabaseNonDockerRepository
    >
    readonly delete: (
        input: ManagedDatabaseNonDockerOperationInput
    ) => Effect.Effect<
        ManagedDatabaseRuntimeOperationOutcome,
        | ManagedDatabaseNotFoundError
        | ManagedDatabaseRuntimeIdempotencyConflictError
        | ManagedDatabaseRuntimeValidationError
        | ManagedDatabaseRuntimeStoreError,
        ManagedDatabaseNonDockerRepository
    >
    readonly reconcile: (
        input: ManagedDatabaseNonDockerOperationInput
    ) => Effect.Effect<
        ManagedDatabaseRuntimeOperationOutcome,
        | ManagedDatabaseNotFoundError
        | ManagedDatabaseRuntimeIdempotencyConflictError
        | ManagedDatabaseRuntimeValidationError
        | ManagedDatabaseRuntimeStoreError,
        ManagedDatabaseNonDockerRepository
    >
    readonly status: (
        input: ManagedDatabaseNonDockerOperationInput
    ) => Effect.Effect<
        ManagedDatabaseRuntimeOperationOutcome,
        | ManagedDatabaseNotFoundError
        | ManagedDatabaseRuntimeIdempotencyConflictError
        | ManagedDatabaseRuntimeValidationError
        | ManagedDatabaseRuntimeStoreError,
        ManagedDatabaseNonDockerRepository
    >
    readonly getResources: (input: {
        readonly organizationId: string
        readonly managedDatabaseId?: string | undefined
    }) => Effect.Effect<
        ManagedDatabaseRuntimeResourceRecord[],
        | ManagedDatabaseRuntimeValidationError
        | ManagedDatabaseRuntimeStoreError,
        ManagedDatabaseNonDockerRepository
    >
}

type ValidatedRequest = {
    readonly organizationId: string
    readonly managedDatabaseId: string
    readonly provider: ManagedDatabaseRuntimeProvider
    readonly idempotencyKey: string
    readonly clusterId: string | undefined
    readonly namespace: string | undefined
    readonly externalName: string
    readonly requestHash: string
}

function replaceControlCharacters(value: string): string {
    let result = ''
    for (const char of value) {
        const code = char.charCodeAt(0)
        result += code < 0x20 || code === 0x7f ? ' ' : char
    }
    return result
}

function safeErrorText(error: unknown, max = 300): string {
    let text: string
    if (error instanceof Error && error.message.length > 0) {
        text = error.message
    } else if (typeof error === 'object' && error !== null) {
        const record = error as { readonly reason?: unknown }
        text =
            typeof record.reason === 'string' && record.reason.length > 0
                ? record.reason
                : 'Provider operation failed'
    } else {
        text = String(error)
    }
    const clean = replaceControlCharacters(text)
        .replace(/\s+/g, ' ')
        .trim()
    return clean.length > max ? clean.slice(0, max) : clean
}

function store<A>(
    fn: () => Promise<A>
): Effect.Effect<A, ManagedDatabaseRuntimeStoreError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: () => new ManagedDatabaseRuntimeStoreError(),
    })
}

class ManagedDatabaseNonDockerLifecycleServiceImpl implements ManagedDatabaseNonDockerLifecycleServiceShape {
    private readonly now: () => Date
    private readonly kubernetesAdapter: ManagedDatabaseRuntimeAdapter
    private readonly nomadAdapter: ManagedDatabaseRuntimeAdapter

    constructor(options: ManagedDatabaseNonDockerLifecycleServiceOptions = {}) {
        this.now = options.now ?? (() => new Date())
        this.kubernetesAdapter =
            options.kubernetesAdapter ?? new KubernetesManagedDatabaseAdapter()
        this.nomadAdapter =
            options.nomadAdapter ?? new NomadManagedDatabaseAdapter()
    }

    private adapterFor(
        provider: ManagedDatabaseRuntimeProvider
    ): ManagedDatabaseRuntimeAdapter {
        return provider === 'kubernetes'
            ? this.kubernetesAdapter
            : this.nomadAdapter
    }

    private validate(
        operation: ManagedDatabaseRuntimeOperationKind,
        input: ManagedDatabaseNonDockerOperationInput
    ): Effect.Effect<ValidatedRequest, ManagedDatabaseRuntimeValidationError> {
        return Effect.try({
            try: () => {
                const organizationId = validateOrganizationId(
                    input.organizationId
                )
                const managedDatabaseId = validateManagedDatabaseId(
                    input.managedDatabaseId
                )
                const provider = validateProvider(input.provider)
                const idempotencyKey = normalizeRuntimeIdempotencyKey(
                    input.idempotencyKey
                )
                const clusterId = input.clusterId?.trim() ?? undefined
                const namespace = input.namespace?.trim() ?? undefined
                const externalName =
                    managedDatabaseRuntimeExternalName(managedDatabaseId)
                return {
                    organizationId,
                    managedDatabaseId,
                    provider,
                    idempotencyKey,
                    clusterId,
                    namespace,
                    externalName,
                    requestHash: managedDatabaseRuntimeRequestHash({
                        operation,
                        organizationId,
                        managedDatabaseId,
                        provider,
                        clusterId,
                        namespace,
                    }),
                }
            },
            catch: (error) =>
                error instanceof ManagedDatabaseRuntimeValidationError
                    ? error
                    : new ManagedDatabaseRuntimeValidationError(
                          'invalid_request',
                          safeErrorText(error)
                      ),
        })
    }

    private persistRefusal(input: {
        readonly request: ValidatedRequest
        readonly operation: ManagedDatabaseRuntimeOperationRecord
        readonly refusalCode: string
        readonly dependency: string | null
        readonly manualPath: string | null
        readonly reason: string
        readonly metadata?: Record<string, unknown>
    }): Effect.Effect<
        ManagedDatabaseRuntimeOperationOutcome,
        ManagedDatabaseRuntimeStoreError,
        ManagedDatabaseNonDockerRepository
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* ManagedDatabaseNonDockerRepository
            const now = this.now()
            const reason = safeErrorText(input.reason)
            const operation = yield* store(() =>
                repository.finishOperation({
                    organizationId: input.request.organizationId,
                    operationId: input.operation.id,
                    status: 'refused',
                    externalName: input.request.externalName,
                    refusalCode: input.refusalCode,
                    dependency: input.dependency,
                    manualPath: input.manualPath,
                    error: reason,
                    result: {
                        refusalCode: input.refusalCode,
                        dependency: input.dependency,
                        manualPath: input.manualPath,
                        reason,
                    },
                    finishedAt: now,
                })
            )
            const resource = yield* store(() =>
                repository.upsertResource({
                    organizationId: input.request.organizationId,
                    managedDatabaseId: input.request.managedDatabaseId,
                    provider: input.request.provider,
                    status: 'refused',
                    clusterId: input.request.clusterId ?? null,
                    namespace: input.request.namespace ?? null,
                    externalName: input.request.externalName,
                    refusalCode: input.refusalCode,
                    dependency: input.dependency,
                    manualPath: input.manualPath,
                    error: reason,
                    lastOperationId: operation.id,
                    metadata: input.metadata ?? {},
                    now,
                })
            )
            return { operation, resource }
        })
    }

    private persistFailure(input: {
        readonly request: ValidatedRequest
        readonly operation: ManagedDatabaseRuntimeOperationRecord
        readonly reason: string
        readonly externalUid?: string | null
        readonly specHash?: string | null
        readonly metadata?: Record<string, unknown>
    }): Effect.Effect<
        ManagedDatabaseRuntimeOperationOutcome,
        ManagedDatabaseRuntimeStoreError,
        ManagedDatabaseNonDockerRepository
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* ManagedDatabaseNonDockerRepository
            const now = yield* Effect.sync(() => this.now())
            const reason = safeErrorText(input.reason)
            const operation = yield* store(() =>
                repository.finishOperation({
                    organizationId: input.request.organizationId,
                    operationId: input.operation.id,
                    status: 'failed',
                    externalName: input.request.externalName,
                    externalUid: input.externalUid ?? null,
                    error: reason,
                    result: { error: reason },
                    finishedAt: now,
                })
            )
            const resource = yield* store(() =>
                repository.upsertResource({
                    organizationId: input.request.organizationId,
                    managedDatabaseId: input.request.managedDatabaseId,
                    provider: input.request.provider,
                    status: 'failed',
                    clusterId: input.request.clusterId ?? null,
                    namespace: input.request.namespace ?? null,
                    externalName: input.request.externalName,
                    externalUid: input.externalUid ?? null,
                    specHash: input.specHash ?? null,
                    error: reason,
                    lastOperationId: operation.id,
                    metadata: input.metadata ?? {},
                    now,
                })
            )
            return { operation, resource }
        })
    }

    private persistApplied(input: {
        readonly request: ValidatedRequest
        readonly operation: ManagedDatabaseRuntimeOperationRecord
        readonly database: ManagedDatabaseNonDockerDatabase
        readonly result: ManagedDatabaseRuntimeApplyResult
        readonly observation: boolean
    }): Effect.Effect<
        ManagedDatabaseRuntimeOperationOutcome,
        ManagedDatabaseRuntimeStoreError,
        ManagedDatabaseNonDockerRepository
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* ManagedDatabaseNonDockerRepository
            const now = yield* Effect.sync(() => this.now())
            const result = input.result
            const failed = !input.observation && result.status === 'failed'
            const error = failed
                ? (result.error ?? 'Provider reported failed status')
                : null
            const operation = yield* store(() =>
                repository.finishOperation({
                    organizationId: input.request.organizationId,
                    operationId: input.operation.id,
                    status: failed ? 'failed' : 'succeeded',
                    externalName: result.externalName,
                    externalUid: result.externalUid,
                    error,
                    result: {
                        provider: result.provider,
                        clusterId: result.clusterId,
                        namespace: result.namespace,
                        externalName: result.externalName,
                        externalUid: result.externalUid,
                        externalGeneration: result.externalGeneration,
                        externalVolumeName: result.externalVolumeName,
                        status: result.status,
                        specHash: result.specHash,
                        error: result.error,
                    },
                    finishedAt: now,
                })
            )
            const resource = yield* store(() =>
                repository.upsertResource({
                    organizationId: input.request.organizationId,
                    managedDatabaseId: input.request.managedDatabaseId,
                    provider: input.request.provider,
                    status: result.status,
                    clusterId:
                        result.clusterId ?? input.request.clusterId ?? null,
                    namespace:
                        result.namespace ?? input.request.namespace ?? null,
                    externalName: result.externalName,
                    externalUid: result.externalUid,
                    externalGeneration: result.externalGeneration,
                    externalVolumeName: result.externalVolumeName,
                    specHash: result.specHash,
                    error: result.error,
                    lastOperationId: operation.id,
                    metadata: {
                        operation: input.operation.operation,
                        engine: input.database.engine,
                        databaseName: input.database.databaseName,
                        username: input.database.username,
                    },
                    now,
                })
            )
            return { operation, resource }
        })
    }

    private persistDeleted(input: {
        readonly request: ValidatedRequest
        readonly operation: ManagedDatabaseRuntimeOperationRecord
        readonly externalUid: string | null
        readonly previous: ManagedDatabaseRuntimeResourceRecord | null
    }): Effect.Effect<
        ManagedDatabaseRuntimeOperationOutcome,
        ManagedDatabaseRuntimeStoreError,
        ManagedDatabaseNonDockerRepository
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* ManagedDatabaseNonDockerRepository
            const now = yield* Effect.sync(() => this.now())
            const operation = yield* store(() =>
                repository.finishOperation({
                    organizationId: input.request.organizationId,
                    operationId: input.operation.id,
                    status: 'succeeded',
                    externalName: input.request.externalName,
                    externalUid: input.externalUid,
                    result: {
                        deleted: true,
                        externalUid: input.externalUid,
                    },
                    finishedAt: now,
                })
            )
            const resource = yield* store(() =>
                repository.upsertResource({
                    organizationId: input.request.organizationId,
                    managedDatabaseId: input.request.managedDatabaseId,
                    provider: input.request.provider,
                    status: 'deleted',
                    clusterId: input.request.clusterId ?? null,
                    namespace: input.request.namespace ?? null,
                    externalName: input.request.externalName,
                    externalUid: input.externalUid,
                    externalVolumeName:
                        input.previous?.externalVolumeName ?? null,
                    specHash: input.previous?.specHash ?? null,
                    lastOperationId: operation.id,
                    metadata: {
                        operation: input.operation.operation,
                        deleted: true,
                    },
                    now,
                })
            )
            return { operation, resource }
        })
    }

    private runOperation(
        operationKind: ManagedDatabaseRuntimeOperationKind,
        input: ManagedDatabaseNonDockerOperationInput
    ): Effect.Effect<
        ManagedDatabaseRuntimeOperationOutcome,
        | ManagedDatabaseNotFoundError
        | ManagedDatabaseRuntimeIdempotencyConflictError
        | ManagedDatabaseRuntimeValidationError
        | ManagedDatabaseRuntimeStoreError,
        ManagedDatabaseNonDockerRepository
    > {
        return Effect.gen({ self: this }, function* () {
            const request = yield* this.validate(operationKind, input)
            const repository = yield* ManagedDatabaseNonDockerRepository
            const now = this.now()
            const begin = yield* store(() =>
                repository.beginOperation({
                    organizationId: request.organizationId,
                    managedDatabaseId: request.managedDatabaseId,
                    provider: request.provider,
                    operation: operationKind,
                    idempotencyKey: request.idempotencyKey,
                    requestHash: request.requestHash,
                    externalName: request.externalName,
                    now,
                })
            )
            if (begin.kind === 'conflict') {
                return yield* Effect.fail(
                    new ManagedDatabaseRuntimeIdempotencyConflictError(
                        operationKind,
                        request.idempotencyKey
                    )
                )
            }
            if (begin.kind === 'replay') {
                const resource = yield* store(() =>
                    repository.getResource({
                        organizationId: request.organizationId,
                        managedDatabaseId: request.managedDatabaseId,
                        provider: request.provider,
                    })
                )
                return { operation: begin.operation, resource }
            }
            const operation = begin.operation

            const maybeSource = yield* Effect.serviceOption(
                ManagedDatabaseNonDockerSourcePort
            )
            if (Option.isNone(maybeSource)) {
                return yield* this.persistRefusal({
                    request,
                    operation,
                    refusalCode: 'managed_db_runtime_unavailable',
                    dependency: 'managed-database',
                    manualPath:
                        'Provision the managed database row and make its provider available before using the non-Docker lifecycle.',
                    reason: 'The managed database provider port is unavailable',
                })
            }
            const sourceOutcome = yield* maybeSource.value
                .resolve({
                    organizationId: request.organizationId,
                    managedDatabaseId: request.managedDatabaseId,
                })
                .pipe(
                    Effect.map((database) => ({ ok: true as const, database })),
                    Effect.catchCause(() =>
                        Effect.succeed({
                            ok: false as const,
                            reason: 'Managed database provider read failed',
                        })
                    )
                )
            if (!sourceOutcome.ok) {
                return yield* this.persistRefusal({
                    request,
                    operation,
                    refusalCode: 'managed_db_runtime_unavailable',
                    dependency: 'managed-database',
                    manualPath:
                        'Provision the managed database row and make its provider available before using the non-Docker lifecycle.',
                    reason: sourceOutcome.reason,
                })
            }
            const database = sourceOutcome.database
            if (database === null) {
                yield* store(() =>
                    repository.finishOperation({
                        organizationId: request.organizationId,
                        operationId: operation.id,
                        status: 'failed',
                        externalName: request.externalName,
                        error: 'Managed database not found',
                        result: { error: 'managed_database_not_found' },
                        finishedAt: this.now(),
                    })
                )
                return yield* Effect.fail(new ManagedDatabaseNotFoundError())
            }
            if (database.id !== request.managedDatabaseId) {
                return yield* Effect.fail(new ManagedDatabaseNotFoundError())
            }
            const resource = yield* store(() =>
                repository.upsertResource({
                    organizationId: request.organizationId,
                    managedDatabaseId: request.managedDatabaseId,
                    provider: request.provider,
                    status: 'provisioning',
                    clusterId: request.clusterId ?? null,
                    namespace: request.namespace ?? null,
                    externalName: request.externalName,
                    lastOperationId: operation.id,
                    metadata: {
                        operation: operationKind,
                        engine: database.engine,
                        databaseName: database.databaseName,
                        username: database.username,
                    },
                    now: this.now(),
                })
            )
            const adapter = this.adapterFor(request.provider)
            const adapterEffect: Effect.Effect<
                | ManagedDatabaseRuntimeApplyResult
                | ManagedDatabaseRuntimeDeleteResult,
                ManagedDatabaseRuntimeAdapterError
            > =
                operationKind === 'delete'
                    ? adapter.remove({
                          database,
                          clusterId: request.clusterId,
                          requestedNamespace: request.namespace,
                          externalUid: resource.externalUid,
                      })
                    : operationKind === 'provision'
                      ? adapter.provision({
                            database,
                            clusterId: request.clusterId,
                            requestedNamespace: request.namespace,
                        })
                      : operationKind === 'update'
                        ? adapter.update({
                              database,
                              clusterId: request.clusterId,
                              requestedNamespace: request.namespace,
                          })
                        : adapter.observe({
                              database,
                              clusterId: request.clusterId,
                              requestedNamespace: request.namespace,
                          })
            const adapterOutcome = yield* adapterEffect.pipe(
                Effect.map((value) => ({ ok: true as const, value })),
                Effect.catch((error: ManagedDatabaseRuntimeAdapterError) =>
                    Effect.succeed({ ok: false as const, error })
                ),
                Effect.catchCause(() =>
                    Effect.succeed({
                        ok: false as const,
                        error: new ManagedDatabaseRuntimeUpstreamError(
                            request.provider,
                            operationKind,
                            null,
                            'Provider operation failed'
                        ),
                    })
                )
            )
            if (!adapterOutcome.ok) {
                const error = adapterOutcome.error
                if (error instanceof ManagedDatabaseRuntimeDependencyError) {
                    return yield* this.persistRefusal({
                        request,
                        operation,
                        refusalCode: 'managed_db_runtime_unavailable',
                        dependency: error.dependency,
                        manualPath: error.manualPath,
                        reason: error.reason,
                        metadata: {
                            operation: operationKind,
                            engine: database.engine,
                        },
                    })
                }
                if (error instanceof ManagedDatabaseRuntimeRefusedError) {
                    return yield* this.persistRefusal({
                        request,
                        operation,
                        refusalCode: error.code,
                        dependency: error.dependency,
                        manualPath: error.manualPath,
                        reason: error.message,
                        metadata: {
                            operation: operationKind,
                            engine: database.engine,
                        },
                    })
                }
                return yield* this.persistFailure({
                    request,
                    operation,
                    reason:
                        error instanceof ManagedDatabaseRuntimeUpstreamError
                            ? error.reason
                            : safeErrorText(error),
                    metadata: {
                        operation: operationKind,
                        engine: database.engine,
                    },
                })
            }
            if (operationKind === 'delete') {
                const deleted = adapterOutcome.value as {
                    readonly deleted: true
                    readonly externalUid: string | null
                }
                return yield* this.persistDeleted({
                    request,
                    operation,
                    externalUid: deleted.externalUid,
                    previous: resource,
                })
            }
            const applied =
                adapterOutcome.value as ManagedDatabaseRuntimeApplyResult
            return yield* this.persistApplied({
                request,
                operation,
                database,
                result: applied,
                observation:
                    operationKind === 'reconcile' || operationKind === 'status',
            })
        })
    }

    provision(
        input: ManagedDatabaseNonDockerOperationInput
    ): ReturnType<ManagedDatabaseNonDockerLifecycleServiceShape['provision']> {
        return this.runOperation('provision', input)
    }

    update(
        input: ManagedDatabaseNonDockerOperationInput
    ): ReturnType<ManagedDatabaseNonDockerLifecycleServiceShape['update']> {
        return this.runOperation('update', input)
    }

    delete(
        input: ManagedDatabaseNonDockerOperationInput
    ): ReturnType<ManagedDatabaseNonDockerLifecycleServiceShape['delete']> {
        return this.runOperation('delete', input)
    }

    reconcile(
        input: ManagedDatabaseNonDockerOperationInput
    ): ReturnType<ManagedDatabaseNonDockerLifecycleServiceShape['reconcile']> {
        return this.runOperation('reconcile', input)
    }

    status(
        input: ManagedDatabaseNonDockerOperationInput
    ): ReturnType<ManagedDatabaseNonDockerLifecycleServiceShape['status']> {
        return this.runOperation('status', input)
    }

    getResources(input: {
        readonly organizationId: string
        readonly managedDatabaseId?: string | undefined
    }): ReturnType<
        ManagedDatabaseNonDockerLifecycleServiceShape['getResources']
    > {
        return Effect.gen(function* () {
            const organizationId = yield* Effect.try({
                try: () => validateOrganizationId(input.organizationId),
                catch: (error) =>
                    error instanceof ManagedDatabaseRuntimeValidationError
                        ? error
                        : new ManagedDatabaseRuntimeValidationError(
                              'invalid_organization_id',
                              'organizationId is required'
                          ),
            })
            let managedDatabaseId: string | undefined
            if (input.managedDatabaseId !== undefined) {
                managedDatabaseId = yield* Effect.try({
                    try: () =>
                        validateManagedDatabaseId(input.managedDatabaseId),
                    catch: (error) =>
                        error instanceof ManagedDatabaseRuntimeValidationError
                            ? error
                            : new ManagedDatabaseRuntimeValidationError(
                                  'invalid_managed_database_id',
                                  'managedDatabaseId must be a UUID'
                              ),
                })
            }
            const repository = yield* ManagedDatabaseNonDockerRepository
            return yield* store(() =>
                repository.listResources({
                    organizationId,
                    managedDatabaseId,
                })
            )
        })
    }
}

export class ManagedDatabaseNonDockerLifecycleService extends Context.Service<
    ManagedDatabaseNonDockerLifecycleService,
    ManagedDatabaseNonDockerLifecycleServiceShape
>()('runtime/ManagedDatabaseNonDockerLifecycleService') {
    static readonly live = ManagedDatabaseNonDockerLifecycleServiceImpl
}

export function liveManagedDatabaseNonDockerLifecycleService(
    options: ManagedDatabaseNonDockerLifecycleServiceOptions = {}
): ManagedDatabaseNonDockerLifecycleServiceShape {
    return new ManagedDatabaseNonDockerLifecycleServiceImpl(options)
}

import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessDenied,
    ProjectNotFound,
    ProjectAccessService,
} from '@deployer/shared/core/modules/project/services/project-access.service'
import type {
    ScheduleExecutorActionBody,
    ScheduleExecutorConfigureBody,
    ScheduleExecutorDeleteQuery,
    ScheduleExecutorMapping,
    ScheduleExecutorMappingStatus,
    ScheduleExecutorMutationResult,
    ScheduleExecutorOperation,
    ScheduleExecutorOperationAction,
    ScheduleExecutorOperationList,
    ScheduleExecutorProvider,
    ScheduleExecutorState,
    ScheduleExecutorUpdateBody,
} from '@deployer/runtime-contracts/modules/schedule-executors/schemas'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'
import {
    RuntimeConflict,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../core/runtime.errors'

import {
    ScheduleExecutorAdapters,
    type NomadExecutorConfig,
    type ScheduleExecutorAdaptersRequirements,
} from './schedule-executor.adapters'
import {
    dependencyMissing,
    executorRefused,
    idempotencyConflict,
    isScheduleExecutorDomainError,
    KUBERNETES_MANUAL_PATH,
    NOMAD_MANUAL_PATH,
    OPTIMISTIC_CONCURRENCY_REASON,
    ScheduleExecutorDependencyMissing,
    ScheduleExecutorIdempotencyConflict,
    ScheduleExecutorRefused,
    ScheduleExecutorUpstreamFailed,
    type ScheduleExecutorProvider as ErrorProvider,
} from './schedule-executor.errors'
import { ScheduleExecutorRepository } from './schedule-executor.repository'
import {
    boundKubernetesNamespace,
    boundNomadNamespace,
    buildKubernetesCronJobManifest,
    buildKubernetesTriggerJob,
    buildNomadPeriodicJobManifest,
    buildNomadTriggerJob,
    kubernetesTriggerJobName,
    nomadTriggerJobName,
    normalizeIdempotencyKey,
    ownershipLabels,
    parseKubernetesCronJobStatus,
    parseNomadJobStatus,
    redactDetail,
    requestHashOf,
    specHashOf,
    validatePlacementConfig,
    type ExecutorScope,
    type NormalizedPlacement,
    type ResolvedExternalWorkload,
} from './schedule-executor.rules'
import { ScheduleExecutorSource } from './schedule-executor.source'

import type {
    ScheduleExecutorRepositoryRequirements,
    ScheduleScopeRecord,
} from './schedule-executor.repository'
import type { KubernetesClusterConfig } from '../runners/kubernetes/kubernetes-cluster-config'

const READ_ROLES = ['owner', 'maintainer', 'deployer', 'member'] as const
const WRITE_ROLES = ['owner', 'maintainer', 'deployer'] as const

type Requirements =
    | ScheduleExecutorRepository
    | RuntimeDb
    | RuntimeDatabasePort
    | ProjectAccessService
    | ProjectAccessRepository
    | ScheduleExecutorSource
    | ScheduleExecutorAdapters
    | ScheduleExecutorAdaptersRequirements

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function scopeOf(record: ScheduleScopeRecord): ExecutorScope {
    return {
        scheduleId: record.schedule.id,
        serviceId: record.schedule.serviceId,
        organizationId: record.organizationId,
        projectId: record.projectId,
    }
}

function placementFromMapping(
    mapping: ScheduleExecutorMapping
): NormalizedPlacement {
    return {
        provider: mapping.provider,
        clusterId: mapping.clusterId,
        namespace: mapping.namespace,
        datacenter: mapping.datacenter,
        jobName: mapping.jobName,
    }
}

function failureFields(error: unknown): {
    readonly status: 'failed' | 'refused'
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly reason: string
} {
    if (error instanceof ScheduleExecutorDependencyMissing) {
        return {
            status: 'refused',
            refusalCode: 'dependency_missing',
            dependency: error.dependency,
            manualPath: error.manualPath,
            reason: error.reason,
        }
    }
    if (error instanceof ScheduleExecutorRefused) {
        return {
            status: 'refused',
            refusalCode: error.code,
            dependency: error.dependency,
            manualPath: error.manualPath,
            reason: error.reason,
        }
    }
    if (error instanceof ScheduleExecutorUpstreamFailed) {
        return {
            status: 'failed',
            refusalCode: 'upstream_failed',
            dependency: null,
            manualPath:
                error.provider === 'kubernetes'
                    ? KUBERNETES_MANUAL_PATH
                    : NOMAD_MANUAL_PATH,
            reason: error.reason,
        }
    }
    if (error instanceof ScheduleExecutorIdempotencyConflict) {
        return {
            status: 'refused',
            refusalCode: 'idempotency_conflict',
            dependency: null,
            manualPath: null,
            reason: error.reason,
        }
    }
    return {
        status: 'failed',
        refusalCode: 'operation_failed',
        dependency: null,
        manualPath: null,
        reason: messageOf(error),
    }
}

function payloadOfBody(body: Record<string, unknown>): Record<string, unknown> {
    const { idempotencyKey: _ignored, ...rest } = body
    return rest
}

function pureRule<A>(
    run: () => A
): Effect.Effect<
    A,
    ScheduleExecutorRefused | ScheduleExecutorDependencyMissing
> {
    return Effect.try({
        try: run,
        catch: (error) => {
            if (
                error instanceof ScheduleExecutorRefused ||
                error instanceof ScheduleExecutorDependencyMissing
            ) {
                return error
            }
            return executorRefused('source_unavailable', messageOf(error))
        },
    })
}

export type ScheduleExecutorServiceShape = {
    readonly status: (input: {
        readonly scheduleId: string
        readonly requesterId: string
        readonly provider?: ScheduleExecutorProvider
        readonly limit: number
    }) => Effect.Effect<ScheduleExecutorState, unknown, Requirements>
    readonly operations: (input: {
        readonly scheduleId: string
        readonly requesterId: string
        readonly provider?: ScheduleExecutorProvider
        readonly limit: number
    }) => Effect.Effect<ScheduleExecutorOperationList, unknown, Requirements>
    readonly configure: (input: {
        readonly scheduleId: string
        readonly requesterId: string
        readonly body: ScheduleExecutorConfigureBody
    }) => Effect.Effect<ScheduleExecutorMutationResult, unknown, Requirements>
    readonly update: (input: {
        readonly scheduleId: string
        readonly requesterId: string
        readonly body: ScheduleExecutorUpdateBody
    }) => Effect.Effect<ScheduleExecutorMutationResult, unknown, Requirements>
    readonly suspend: (input: {
        readonly scheduleId: string
        readonly requesterId: string
        readonly body: ScheduleExecutorActionBody
    }) => Effect.Effect<ScheduleExecutorMutationResult, unknown, Requirements>
    readonly resume: (input: {
        readonly scheduleId: string
        readonly requesterId: string
        readonly body: ScheduleExecutorActionBody
    }) => Effect.Effect<ScheduleExecutorMutationResult, unknown, Requirements>
    readonly trigger: (input: {
        readonly scheduleId: string
        readonly requesterId: string
        readonly body: ScheduleExecutorActionBody
    }) => Effect.Effect<ScheduleExecutorMutationResult, unknown, Requirements>
    readonly sync: (input: {
        readonly scheduleId: string
        readonly requesterId: string
        readonly body: ScheduleExecutorActionBody
    }) => Effect.Effect<ScheduleExecutorMutationResult, unknown, Requirements>
    readonly delete: (input: {
        readonly scheduleId: string
        readonly requesterId: string
        readonly query: ScheduleExecutorDeleteQuery
    }) => Effect.Effect<ScheduleExecutorMutationResult, unknown, Requirements>
}

/**
 * Persisted Kubernetes/Nomad schedule executor lifecycle.
 *
 * Access is derived from the stored schedule's service -> project and verified
 * through ProjectAccessService; tenant ids never come from the request. Every
 * mutation writes a durable operation row before external work, dedupes retries
 * by (schedule, operation, idempotencyKey) + request hash, and updates the
 * mapping only with conditional rowVersion writes. External failures persist
 * failed/unknown status and typed refusal metadata; no fabricated active state.
 */
export class ScheduleExecutorService extends Context.Service<
    ScheduleExecutorService,
    ScheduleExecutorServiceShape
>()('runtime/ScheduleExecutorService') {
    static readonly live = class ScheduleExecutorServiceImpl implements ScheduleExecutorServiceShape {
        private assertProject(
            projectId: string,
            requesterId: string,
            roles: readonly (typeof READ_ROLES)[number][]
        ): Effect.Effect<
            void,
            RuntimeForbidden | RuntimeNotFound | RuntimeInvalid,
            ProjectAccessService | ProjectAccessRepository
        > {
            return Effect.gen(function* () {
                const access = yield* ProjectAccessService
                yield* access
                    .assertProjectAccess(projectId, requesterId, roles)
                    .pipe(
                        Effect.mapError((error: unknown) => {
                            const tag = (error as { readonly _tag?: unknown })
                                ._tag
                            if (tag === 'ProjectAccessDenied') {
                                return new RuntimeForbidden({
                                    reason:
                                        error instanceof ProjectAccessDenied
                                            ? error.message
                                            : 'Project access denied',
                                })
                            }
                            if (tag === 'ProjectNotFound') {
                                return new RuntimeNotFound({
                                    reason: `Project '${projectId}' not found`,
                                })
                            }
                            return new RuntimeInvalid({
                                reason: `Project access check failed: ${messageOf(error)}`,
                            })
                        })
                    )
            })
        }

        private loadScope(
            scheduleId: string,
            requesterId: string,
            roles: readonly (typeof READ_ROLES)[number][]
        ): Effect.Effect<
            ScheduleScopeRecord,
            RuntimeNotFound | RuntimeForbidden | RuntimeInvalid,
            | ScheduleExecutorRepository
            | ScheduleExecutorRepositoryRequirements
            | ProjectAccessService
            | ProjectAccessRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* ScheduleExecutorRepository
                const scope = yield* repository.findScheduleScope(scheduleId)
                if (scope === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Schedule '${scheduleId}' not found`,
                        })
                    )
                }
                yield* this.assertProject(scope.projectId, requesterId, roles)
                return scope
            })
        }

        private assertMappingScope(
            scope: ScheduleScopeRecord,
            mapping: ScheduleExecutorMapping
        ): Effect.Effect<void, ScheduleExecutorRefused> {
            if (
                mapping.scheduleId !== scope.schedule.id ||
                mapping.organizationId !== scope.organizationId ||
                mapping.projectId !== scope.projectId ||
                mapping.serviceId !== scope.schedule.serviceId
            ) {
                return Effect.fail(
                    executorRefused(
                        'mapping_scope_mismatch',
                        'The persisted executor mapping does not belong to the verified schedule tenant/project/service scope',
                        {
                            manualPath:
                                'Reload the schedule in its own tenant; the mismatched mapping row is refused and left untouched.',
                        }
                    )
                )
            }
            return Effect.void
        }

        private loadMapping(
            scope: ScheduleScopeRecord,
            provider: ScheduleExecutorProvider
        ): Effect.Effect<
            ScheduleExecutorMapping,
            RuntimeInvalid | RuntimeNotFound | ScheduleExecutorRefused,
            ScheduleExecutorRepository | ScheduleExecutorRepositoryRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* ScheduleExecutorRepository
                const mapping = yield* repository.findMapping(
                    scope.organizationId,
                    scope.schedule.id,
                    provider
                )
                if (mapping === null) {
                    return yield* Effect.fail(
                        executorRefused(
                            'mapping_missing',
                            `No ${provider} executor mapping exists for schedule '${scope.schedule.id}'; configure it first`,
                            {
                                manualPath:
                                    'Call the configure operation to create the external executor mapping.',
                            }
                        )
                    )
                }
                yield* this.assertMappingScope(scope, mapping)
                return mapping
            })
        }

        private assertRowVersion(
            mapping: ScheduleExecutorMapping,
            expectedRowVersion: number
        ): Effect.Effect<void, RuntimeConflict> {
            if (mapping.rowVersion !== expectedRowVersion) {
                return Effect.fail(
                    new RuntimeConflict({
                        reason: OPTIMISTIC_CONCURRENCY_REASON,
                    })
                )
            }
            return Effect.void
        }

        /**
         * Look up an existing ledger row for this (schedule, operation, key).
         * Same key + same fingerprint returns the stored outcome without an
         * external call; same key + different fingerprint is a typed conflict.
         */
        private checkIdempotency(input: {
            readonly scope: ScheduleScopeRecord
            readonly operation: ScheduleExecutorOperationAction
            readonly provider: ScheduleExecutorProvider
            readonly idempotencyKey: string
            readonly requestHash: string
        }): Effect.Effect<
            | { readonly replay: ScheduleExecutorOperation }
            | { readonly replay: null },
            RuntimeInvalid | ScheduleExecutorIdempotencyConflict,
            ScheduleExecutorRepository | ScheduleExecutorRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const repository = yield* ScheduleExecutorRepository
                const existing = yield* repository.findOperation(
                    input.scope.organizationId,
                    input.scope.schedule.id,
                    input.operation,
                    input.idempotencyKey
                )
                if (existing === null) return { replay: null }
                if (existing.requestHash !== input.requestHash) {
                    return yield* Effect.fail(
                        idempotencyConflict({
                            operation: input.operation,
                            idempotencyKey: input.idempotencyKey,
                        })
                    )
                }
                return { replay: existing }
            })
        }

        private beginOperation(input: {
            readonly scope: ScheduleScopeRecord
            readonly operation: ScheduleExecutorOperationAction
            readonly provider: ScheduleExecutorProvider
            readonly idempotencyKey: string
            readonly requestHash: string
            readonly actorId: string
        }): Effect.Effect<
            ScheduleExecutorOperation,
            RuntimeConflict | RuntimeInvalid,
            ScheduleExecutorRepository | ScheduleExecutorRepositoryRequirements
        > {
            const repository = Effect.gen(function* () {
                const repo = yield* ScheduleExecutorRepository
                return yield* repo.insertOperation({
                    id: randomUUID(),
                    scheduleId: input.scope.schedule.id,
                    organizationId: input.scope.organizationId,
                    projectId: input.scope.projectId,
                    serviceId: input.scope.schedule.serviceId,
                    provider: input.provider,
                    operation: input.operation,
                    idempotencyKey: input.idempotencyKey,
                    requestHash: input.requestHash,
                    status: 'running',
                    externalUid: null,
                    externalName: null,
                    error: null,
                    refusalCode: null,
                    dependency: null,
                    manualPath: null,
                    detail: null,
                    actorId: input.actorId,
                })
            })
            return repository
        }

        private finishOperation(
            scope: ScheduleScopeRecord,
            op: ScheduleExecutorOperation,
            patch: {
                readonly externalUid?: string | null
                readonly externalName?: string | null
                readonly error?: string | null
                readonly detail?: Record<string, unknown> | null
            }
        ): Effect.Effect<
            ScheduleExecutorOperation,
            RuntimeInvalid,
            ScheduleExecutorRepository | ScheduleExecutorRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const repository = yield* ScheduleExecutorRepository
                const now = new Date().toISOString()
                const updated = yield* repository.updateOperation(
                    scope.organizationId,
                    op.id,
                    {
                        status: 'succeeded',
                        externalUid: patch.externalUid ?? null,
                        externalName: patch.externalName ?? null,
                        error: patch.error ?? null,
                        refusalCode: null,
                        dependency: null,
                        manualPath: null,
                        detail: redactDetail(patch.detail ?? null),
                        finishedAt: now,
                    }
                )
                return (
                    updated ?? {
                        ...op,
                        status: 'succeeded' as const,
                        externalUid: patch.externalUid ?? null,
                        externalName: patch.externalName ?? null,
                        error: patch.error ?? null,
                        refusalCode: null,
                        dependency: null,
                        manualPath: null,
                        detail: redactDetail(patch.detail ?? null),
                        finishedAt: now,
                        updatedAt: now,
                    }
                )
            })
        }

        private failOperation(input: {
            readonly scope: ScheduleScopeRecord
            readonly op: ScheduleExecutorOperation
            readonly mapping: ScheduleExecutorMapping | null
            readonly error: unknown
            readonly syncFailure?: boolean
            readonly provider: ScheduleExecutorProvider
        }): Effect.Effect<
            ScheduleExecutorOperation,
            RuntimeInvalid,
            ScheduleExecutorRepository | ScheduleExecutorRepositoryRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* ScheduleExecutorRepository
                const fields = failureFields(input.error)
                const now = new Date().toISOString()
                if (input.mapping !== null) {
                    const mappingStatus: ScheduleExecutorMappingStatus =
                        input.syncFailure === true ? 'unknown' : 'failed'
                    yield* repository
                        .updateMapping(
                            input.scope.organizationId,
                            input.scope.schedule.id,
                            input.mapping.provider,
                            input.mapping.rowVersion,
                            {
                                status: mappingStatus,
                                lastError: fields.reason.slice(0, 2000),
                                refusalCode: fields.refusalCode,
                                dependency:
                                    fields.dependency ??
                                    (input.syncFailure === true
                                        ? input.provider === 'kubernetes'
                                            ? 'kubernetes-api'
                                            : 'nomad-api'
                                        : null),
                                ...(input.syncFailure === true
                                    ? { lastSyncedAt: now }
                                    : {}),
                            }
                        )
                        .pipe(Effect.ignore)
                }
                const detail = redactDetail({
                    provider: input.provider,
                    operation: input.op.operation,
                    refusalCode: fields.refusalCode,
                    dependency: fields.dependency,
                    manualPath: fields.manualPath,
                    mappingStatus:
                        input.syncFailure === true ? 'unknown' : 'failed',
                })
                const updated = yield* repository.updateOperation(
                    input.scope.organizationId,
                    input.op.id,
                    {
                        status: fields.status,
                        error: fields.reason.slice(0, 2000),
                        refusalCode: fields.refusalCode,
                        dependency: fields.dependency,
                        manualPath: fields.manualPath,
                        detail,
                        finishedAt: now,
                    }
                )
                return (
                    updated ?? {
                        ...input.op,
                        status: fields.status,
                        error: fields.reason.slice(0, 2000),
                        refusalCode: fields.refusalCode,
                        dependency: fields.dependency,
                        manualPath: fields.manualPath,
                        detail,
                        finishedAt: now,
                        updatedAt: now,
                    }
                )
            })
        }

        private replayResult(
            scope: ScheduleScopeRecord,
            provider: ScheduleExecutorProvider,
            operation: ScheduleExecutorOperation
        ): Effect.Effect<
            ScheduleExecutorMutationResult,
            RuntimeInvalid,
            ScheduleExecutorRepository | ScheduleExecutorRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const repository = yield* ScheduleExecutorRepository
                const mapping = yield* repository.findMapping(
                    scope.organizationId,
                    scope.schedule.id,
                    provider
                )
                return { mapping, operation }
            })
        }

        private assertExternalNameOwnership(
            scope: ScheduleScopeRecord,
            placement: NormalizedPlacement,
            currentMappingId: string | null
        ): Effect.Effect<
            void,
            RuntimeInvalid | ScheduleExecutorRefused,
            ScheduleExecutorRepository | ScheduleExecutorRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const repository = yield* ScheduleExecutorRepository
                const existing = yield* repository.findMappingByExternalName(
                    placement.provider,
                    placement.clusterId,
                    placement.namespace,
                    placement.jobName
                )
                if (existing !== null && existing.id !== currentMappingId) {
                    return yield* Effect.fail(
                        executorRefused(
                            'ownership_conflict',
                            `External ${placement.provider} resource '${placement.namespace}/${placement.jobName}' is already owned by another schedule`,
                            {
                                manualPath:
                                    'Choose a different jobName or delete the other schedule executor mapping first.',
                            }
                        )
                    )
                }
            })
        }

        private resolvePlacementAndWorkload(input: {
            readonly adapters: ScheduleExecutorAdaptersShapeLike
            readonly source: ScheduleExecutorSourceShapeLike
            readonly scope: ScheduleScopeRecord
            readonly schedule: ScheduleScopeRecord['schedule']
            readonly config: {
                readonly provider: ScheduleExecutorProvider
                readonly clusterId?: string | undefined
                readonly namespace?: string | undefined
                readonly datacenter?: string | undefined
                readonly jobName?: string | undefined
            }
        }): Effect.Effect<
            {
                readonly placement: NormalizedPlacement
                readonly workload: ResolvedExternalWorkload
                readonly manifest: Record<string, unknown>
                readonly specHash: string
                readonly kubernetesConfig: KubernetesClusterConfig | null
                readonly nomadConfig: NomadExecutorConfig | null
            },
            ScheduleExecutorRefused | ScheduleExecutorDependencyMissing,
            ScheduleExecutorAdaptersRequirements
        > {
            return Effect.gen(function* () {
                const placement = yield* pureRule(() =>
                    validatePlacementConfig({
                        schedule: input.schedule,
                        config: input.config,
                    })
                )
                const workload = yield* input.source.resolve(input.schedule)
                const scope = scopeOf(input.scope)
                if (placement.provider === 'kubernetes') {
                    const resolved = yield* input.adapters.resolveKubernetes(
                        placement.clusterId
                    )
                    const namespace = yield* pureRule(() =>
                        boundKubernetesNamespace(
                            resolved.namespace,
                            placement.namespace
                        )
                    )
                    const bounded = { ...placement, namespace }
                    const manifest = yield* pureRule(() =>
                        buildKubernetesCronJobManifest({
                            scope,
                            schedule: input.schedule,
                            placement: bounded,
                            workload,
                        })
                    )
                    return {
                        placement: bounded,
                        workload,
                        manifest,
                        specHash: specHashOf(manifest),
                        kubernetesConfig: resolved,
                        nomadConfig: null,
                    }
                }
                const resolved = yield* input.adapters.resolveNomad()
                const namespace = yield* pureRule(() =>
                    boundNomadNamespace(resolved.namespace, placement.namespace)
                )
                const bounded = { ...placement, namespace }
                const manifest = yield* pureRule(() =>
                    buildNomadPeriodicJobManifest({
                        scope,
                        schedule: input.schedule,
                        placement: bounded,
                        workload,
                    })
                )
                return {
                    placement: bounded,
                    workload,
                    manifest,
                    specHash: specHashOf(manifest),
                    kubernetesConfig: null,
                    nomadConfig: resolved,
                }
            })
        }

        private resolveConfigForMapping(
            adapters: ScheduleExecutorAdaptersShapeLike,
            mapping: ScheduleExecutorMapping
        ): Effect.Effect<
            | {
                  readonly provider: 'kubernetes'
                  readonly kubernetes: KubernetesClusterConfig
              }
            | {
                  readonly provider: 'nomad'
                  readonly nomad: NomadExecutorConfig
              },
            ScheduleExecutorDependencyMissing,
            ScheduleExecutorAdaptersRequirements
        > {
            return Effect.gen(function* () {
                if (mapping.provider === 'kubernetes') {
                    const config = yield* adapters.resolveKubernetes(
                        mapping.clusterId
                    )
                    return {
                        provider: 'kubernetes' as const,
                        kubernetes: config,
                    }
                }
                const config = yield* adapters.resolveNomad()
                return { provider: 'nomad' as const, nomad: config }
            })
        }

        status(
            input: Parameters<ScheduleExecutorServiceShape['status']>[0]
        ): ReturnType<ScheduleExecutorServiceShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.loadScope(
                    input.scheduleId,
                    input.requesterId,
                    READ_ROLES
                )
                const repository = yield* ScheduleExecutorRepository
                const mappings = yield* repository.listMappings(
                    scope.organizationId,
                    scope.schedule.id,
                    input.provider
                )
                for (const mapping of mappings) {
                    yield* this.assertMappingScope(scope, mapping)
                }
                const operations = yield* repository.listOperations(
                    scope.organizationId,
                    scope.schedule.id,
                    {
                        ...(input.provider === undefined
                            ? {}
                            : { provider: input.provider }),
                        limit: input.limit,
                    }
                )
                return {
                    scheduleId: scope.schedule.id,
                    mappings,
                    operations,
                    generatedAt: new Date().toISOString(),
                }
            })
        }

        operations(
            input: Parameters<ScheduleExecutorServiceShape['operations']>[0]
        ): ReturnType<ScheduleExecutorServiceShape['operations']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.loadScope(
                    input.scheduleId,
                    input.requesterId,
                    READ_ROLES
                )
                const repository = yield* ScheduleExecutorRepository
                const data = yield* repository.listOperations(
                    scope.organizationId,
                    scope.schedule.id,
                    {
                        ...(input.provider === undefined
                            ? {}
                            : { provider: input.provider }),
                        limit: input.limit,
                    }
                )
                return { scheduleId: scope.schedule.id, data }
            })
        }

        configure(
            input: Parameters<ScheduleExecutorServiceShape['configure']>[0]
        ): ReturnType<ScheduleExecutorServiceShape['configure']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.loadScope(
                    input.scheduleId,
                    input.requesterId,
                    WRITE_ROLES
                )
                const repository = yield* ScheduleExecutorRepository
                const adapters = yield* ScheduleExecutorAdapters
                const source = yield* ScheduleExecutorSource
                const body = input.body
                const idempotencyKey = yield* pureRule(() =>
                    normalizeIdempotencyKey(body.idempotencyKey)
                )
                const requestHash = requestHashOf({
                    operation: 'create',
                    scheduleId: scope.schedule.id,
                    provider: body.provider,
                    payload: payloadOfBody(
                        body as unknown as Record<string, unknown>
                    ),
                })
                const dedupe = yield* this.checkIdempotency({
                    scope,
                    operation: 'create',
                    provider: body.provider,
                    idempotencyKey,
                    requestHash,
                })
                if (dedupe.replay !== null) {
                    return yield* this.replayResult(
                        scope,
                        body.provider,
                        dedupe.replay
                    )
                }
                const existing = yield* repository.findMapping(
                    scope.organizationId,
                    scope.schedule.id,
                    body.provider
                )
                if (existing !== null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `A ${body.provider} executor mapping already exists for schedule '${scope.schedule.id}'; update it instead`,
                        })
                    )
                }
                const op = yield* this.beginOperation({
                    scope,
                    operation: 'create',
                    provider: body.provider,
                    idempotencyKey,
                    requestHash,
                    actorId: input.requesterId,
                })
                let currentMapping: ScheduleExecutorMapping | null = null
                return yield* Effect.gen({ self: this }, function* () {
                    const resolved = yield* this.resolvePlacementAndWorkload({
                        adapters,
                        source,
                        scope,
                        schedule: scope.schedule,
                        config: body,
                    })
                    yield* this.assertExternalNameOwnership(
                        scope,
                        resolved.placement,
                        null
                    )
                    if (
                        resolved.placement.provider === 'kubernetes' &&
                        resolved.kubernetesConfig !== null
                    ) {
                        const pending = yield* repository.insertMapping({
                            id: randomUUID(),
                            scheduleId: scope.schedule.id,
                            organizationId: scope.organizationId,
                            projectId: scope.projectId,
                            serviceId: scope.schedule.serviceId,
                            provider: 'kubernetes',
                            clusterId: resolved.placement.clusterId,
                            namespace: resolved.placement.namespace,
                            externalUid: null,
                            externalName: null,
                            jobName: resolved.placement.jobName,
                            datacenter: '',
                            status: 'pending',
                            specHash: resolved.specHash,
                            lastSyncedAt: null,
                            lastError: null,
                            refusalCode: null,
                            dependency: null,
                            idempotencyKey,
                        })
                        currentMapping = pending
                        const applied = yield* adapters.applyKubernetesCronJob(
                            resolved.kubernetesConfig,
                            resolved.placement.namespace,
                            resolved.placement.jobName,
                            resolved.manifest
                        )
                        const updated = yield* repository.updateMapping(
                            scope.organizationId,
                            scope.schedule.id,
                            'kubernetes',
                            pending.rowVersion,
                            {
                                status: 'provisioned',
                                externalUid: applied.uid,
                                externalName:
                                    applied.name ?? resolved.placement.jobName,
                                lastSyncedAt: new Date().toISOString(),
                                lastError: null,
                                refusalCode: null,
                                dependency: null,
                                idempotencyKey,
                            }
                        )
                        if (updated === null) {
                            return yield* Effect.fail(
                                new RuntimeConflict({
                                    reason: OPTIMISTIC_CONCURRENCY_REASON,
                                })
                            )
                        }
                        currentMapping = updated
                        const finished = yield* this.finishOperation(
                            scope,
                            op,
                            {
                                externalUid: applied.uid,
                                externalName:
                                    applied.name ?? resolved.placement.jobName,
                                detail: {
                                    provider: 'kubernetes',
                                    operation: 'create',
                                    clusterId: resolved.placement.clusterId,
                                    namespace: resolved.placement.namespace,
                                    jobName: resolved.placement.jobName,
                                    specHash: resolved.specHash,
                                    externalUid: applied.uid,
                                    externalName:
                                        applied.name ??
                                        resolved.placement.jobName,
                                    status: 'provisioned',
                                },
                            }
                        )
                        return { mapping: updated, operation: finished }
                    }
                    if (resolved.nomadConfig === null) {
                        return yield* Effect.fail(
                            executorRefused(
                                'source_unavailable',
                                'Nomad executor resolution produced no provider config'
                            )
                        )
                    }
                    const pending = yield* repository.insertMapping({
                        id: randomUUID(),
                        scheduleId: scope.schedule.id,
                        organizationId: scope.organizationId,
                        projectId: scope.projectId,
                        serviceId: scope.schedule.serviceId,
                        provider: 'nomad',
                        clusterId: '',
                        namespace: resolved.placement.namespace,
                        externalUid: null,
                        externalName: null,
                        jobName: resolved.placement.jobName,
                        datacenter: resolved.placement.datacenter,
                        status: 'pending',
                        specHash: resolved.specHash,
                        lastSyncedAt: null,
                        lastError: null,
                        refusalCode: null,
                        dependency: null,
                        idempotencyKey,
                    })
                    currentMapping = pending
                    yield* adapters.submitNomadJob(
                        resolved.nomadConfig,
                        resolved.manifest
                    )
                    const updated = yield* repository.updateMapping(
                        scope.organizationId,
                        scope.schedule.id,
                        'nomad',
                        pending.rowVersion,
                        {
                            status: 'provisioned',
                            externalUid: null,
                            externalName: resolved.placement.jobName,
                            lastSyncedAt: new Date().toISOString(),
                            lastError: null,
                            refusalCode: null,
                            dependency: null,
                            idempotencyKey,
                        }
                    )
                    if (updated === null) {
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason: OPTIMISTIC_CONCURRENCY_REASON,
                            })
                        )
                    }
                    currentMapping = updated
                    const finished = yield* this.finishOperation(scope, op, {
                        externalUid: null,
                        externalName: resolved.placement.jobName,
                        detail: {
                            provider: 'nomad',
                            operation: 'create',
                            namespace: resolved.placement.namespace,
                            datacenter: resolved.placement.datacenter,
                            jobName: resolved.placement.jobName,
                            specHash: resolved.specHash,
                            externalName: resolved.placement.jobName,
                            status: 'provisioned',
                        },
                    })
                    return { mapping: updated, operation: finished }
                }).pipe(
                    Effect.catch((error) =>
                        Effect.gen({ self: this }, function* () {
                            yield* this.failOperation({
                                scope,
                                op,
                                mapping: currentMapping,
                                error,
                                provider: body.provider,
                            })
                            return yield* Effect.fail(error)
                        })
                    )
                )
            }) as never
        }

        private updateOrFail(
            scope: ScheduleScopeRecord,
            mapping: ScheduleExecutorMapping,
            op: ScheduleExecutorOperation,
            patch: {
                readonly clusterId?: string
                readonly namespace?: string
                readonly datacenter?: string
                readonly jobName?: string
                readonly externalUid?: string | null
                readonly externalName?: string | null
                readonly status: ScheduleExecutorMappingStatus
                readonly specHash?: string
                readonly lastSyncedAt?: string | null
                readonly lastError?: string | null
                readonly refusalCode?: string | null
                readonly dependency?: string | null
                readonly idempotencyKey?: string | null
            }
        ): Effect.Effect<
            ScheduleExecutorMapping,
            RuntimeConflict | RuntimeInvalid,
            ScheduleExecutorRepository | ScheduleExecutorRepositoryRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* ScheduleExecutorRepository
                const updated = yield* repository.updateMapping(
                    scope.organizationId,
                    scope.schedule.id,
                    mapping.provider,
                    mapping.rowVersion,
                    patch
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: OPTIMISTIC_CONCURRENCY_REASON,
                        })
                    )
                }
                return updated
            })
        }

        update(
            input: Parameters<ScheduleExecutorServiceShape['update']>[0]
        ): ReturnType<ScheduleExecutorServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.loadScope(
                    input.scheduleId,
                    input.requesterId,
                    WRITE_ROLES
                )
                const adapters = yield* ScheduleExecutorAdapters
                const source = yield* ScheduleExecutorSource
                const body = input.body
                const idempotencyKey = yield* pureRule(() =>
                    normalizeIdempotencyKey(body.idempotencyKey)
                )
                const requestHash = requestHashOf({
                    operation: 'update',
                    scheduleId: scope.schedule.id,
                    provider: body.provider,
                    payload: payloadOfBody(
                        body as unknown as Record<string, unknown>
                    ),
                })
                const dedupe = yield* this.checkIdempotency({
                    scope,
                    operation: 'update',
                    provider: body.provider,
                    idempotencyKey,
                    requestHash,
                })
                if (dedupe.replay !== null) {
                    return yield* this.replayResult(
                        scope,
                        body.provider,
                        dedupe.replay
                    )
                }
                const mapping = yield* this.loadMapping(scope, body.provider)
                yield* this.assertRowVersion(mapping, body.expectedRowVersion)
                const op = yield* this.beginOperation({
                    scope,
                    operation: 'update',
                    provider: body.provider,
                    idempotencyKey,
                    requestHash,
                    actorId: input.requesterId,
                })
                let current: ScheduleExecutorMapping | null = mapping
                return yield* Effect.gen({ self: this }, function* () {
                    const merged = {
                        provider: body.provider,
                        clusterId:
                            body.clusterId ??
                            (mapping.clusterId === ''
                                ? undefined
                                : mapping.clusterId),
                        namespace: body.namespace ?? mapping.namespace,
                        datacenter: body.datacenter ?? mapping.datacenter,
                        jobName: body.jobName ?? mapping.jobName,
                    }
                    const resolved = yield* this.resolvePlacementAndWorkload({
                        adapters,
                        source,
                        scope,
                        schedule: scope.schedule,
                        config: merged,
                    })
                    yield* this.assertExternalNameOwnership(
                        scope,
                        resolved.placement,
                        mapping.id
                    )
                    if (
                        resolved.placement.provider === 'kubernetes' &&
                        resolved.kubernetesConfig !== null
                    ) {
                        const applied = yield* adapters.applyKubernetesCronJob(
                            resolved.kubernetesConfig,
                            resolved.placement.namespace,
                            resolved.placement.jobName,
                            resolved.manifest
                        )
                        const updated = yield* this.updateOrFail(
                            scope,
                            mapping,
                            op,
                            {
                                clusterId: resolved.placement.clusterId,
                                namespace: resolved.placement.namespace,
                                datacenter: '',
                                jobName: resolved.placement.jobName,
                                status: 'provisioned',
                                specHash: resolved.specHash,
                                externalUid: applied.uid,
                                externalName:
                                    applied.name ?? resolved.placement.jobName,
                                lastSyncedAt: new Date().toISOString(),
                                lastError: null,
                                refusalCode: null,
                                dependency: null,
                                idempotencyKey,
                            }
                        )
                        current = updated
                        const finished = yield* this.finishOperation(
                            scope,
                            op,
                            {
                                externalUid: applied.uid,
                                externalName:
                                    applied.name ?? resolved.placement.jobName,
                                detail: {
                                    provider: 'kubernetes',
                                    operation: 'update',
                                    clusterId: resolved.placement.clusterId,
                                    namespace: resolved.placement.namespace,
                                    jobName: resolved.placement.jobName,
                                    specHash: resolved.specHash,
                                    status: 'provisioned',
                                },
                            }
                        )
                        return { mapping: updated, operation: finished }
                    }
                    if (resolved.nomadConfig === null) {
                        return yield* Effect.fail(
                            executorRefused(
                                'source_unavailable',
                                'Nomad executor resolution produced no provider config'
                            )
                        )
                    }
                    yield* adapters.submitNomadJob(
                        resolved.nomadConfig,
                        resolved.manifest
                    )
                    const updated = yield* this.updateOrFail(
                        scope,
                        mapping,
                        op,
                        {
                            clusterId: '',
                            namespace: resolved.placement.namespace,
                            datacenter: resolved.placement.datacenter,
                            jobName: resolved.placement.jobName,
                            status: 'provisioned',
                            specHash: resolved.specHash,
                            externalUid: null,
                            externalName: resolved.placement.jobName,
                            lastSyncedAt: new Date().toISOString(),
                            lastError: null,
                            refusalCode: null,
                            dependency: null,
                            idempotencyKey,
                        }
                    )
                    current = updated
                    const finished = yield* this.finishOperation(scope, op, {
                        externalUid: null,
                        externalName: resolved.placement.jobName,
                        detail: {
                            provider: 'nomad',
                            operation: 'update',
                            namespace: resolved.placement.namespace,
                            datacenter: resolved.placement.datacenter,
                            jobName: resolved.placement.jobName,
                            specHash: resolved.specHash,
                            status: 'provisioned',
                        },
                    })
                    return { mapping: updated, operation: finished }
                }).pipe(
                    Effect.catch((error) =>
                        Effect.gen({ self: this }, function* () {
                            yield* this.failOperation({
                                scope,
                                op,
                                mapping: current,
                                error,
                                provider: body.provider,
                            })
                            return yield* Effect.fail(error)
                        })
                    )
                )
            }) as never
        }

        private simpleAction(
            action: 'suspend' | 'resume' | 'trigger' | 'sync' | 'delete',
            input: {
                readonly scheduleId: string
                readonly requesterId: string
                readonly body: ScheduleExecutorActionBody
            }
        ): ReturnType<
            | ScheduleExecutorServiceShape['suspend']
            | ScheduleExecutorServiceShape['resume']
            | ScheduleExecutorServiceShape['trigger']
            | ScheduleExecutorServiceShape['sync']
        > {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.loadScope(
                    input.scheduleId,
                    input.requesterId,
                    WRITE_ROLES
                )
                const adapters = yield* ScheduleExecutorAdapters
                const source = yield* ScheduleExecutorSource
                const body = input.body
                const idempotencyKey = yield* pureRule(() =>
                    normalizeIdempotencyKey(body.idempotencyKey)
                )
                const requestHash = requestHashOf({
                    operation: action,
                    scheduleId: scope.schedule.id,
                    provider: body.provider,
                    payload: payloadOfBody(
                        body as unknown as Record<string, unknown>
                    ),
                })
                const dedupe = yield* this.checkIdempotency({
                    scope,
                    operation: action,
                    provider: body.provider,
                    idempotencyKey,
                    requestHash,
                })
                if (dedupe.replay !== null) {
                    return yield* this.replayResult(
                        scope,
                        body.provider,
                        dedupe.replay
                    )
                }
                const mapping = yield* this.loadMapping(scope, body.provider)
                yield* this.assertRowVersion(mapping, body.expectedRowVersion)
                const op = yield* this.beginOperation({
                    scope,
                    operation: action,
                    provider: body.provider,
                    idempotencyKey,
                    requestHash,
                    actorId: input.requesterId,
                })
                let current: ScheduleExecutorMapping = mapping
                return yield* Effect.gen({ self: this }, function* () {
                    const resolvedConfig = yield* this.resolveConfigForMapping(
                        adapters,
                        mapping
                    )
                    const placement = placementFromMapping(mapping)
                    const labels = ownershipLabels(scopeOf(scope))

                    if (action === 'suspend') {
                        if (resolvedConfig.provider === 'kubernetes') {
                            if (
                                mapping.externalName === null ||
                                mapping.externalName === ''
                            ) {
                                return yield* Effect.fail(
                                    executorRefused(
                                        'source_unavailable',
                                        'The Kubernetes mapping has no external CronJob name to suspend'
                                    )
                                )
                            }
                            yield* adapters.setKubernetesSuspend(
                                resolvedConfig.kubernetes,
                                mapping.namespace,
                                mapping.externalName,
                                true
                            )
                        } else {
                            yield* adapters.stopNomadJob(
                                resolvedConfig.nomad,
                                mapping.jobName,
                                false
                            )
                        }
                        const updated = yield* this.updateOrFail(
                            scope,
                            mapping,
                            op,
                            {
                                status: 'suspended',
                                lastSyncedAt: new Date().toISOString(),
                                lastError: null,
                                refusalCode: null,
                                dependency: null,
                                idempotencyKey,
                            }
                        )
                        current = updated
                        const finished = yield* this.finishOperation(
                            scope,
                            op,
                            {
                                externalUid: mapping.externalUid,
                                externalName:
                                    mapping.externalName ?? mapping.jobName,
                                detail: {
                                    provider: mapping.provider,
                                    operation: 'suspend',
                                    namespace: mapping.namespace,
                                    jobName: mapping.jobName,
                                    suspended: true,
                                },
                            }
                        )
                        return { mapping: updated, operation: finished }
                    }

                    if (action === 'resume') {
                        if (resolvedConfig.provider === 'kubernetes') {
                            if (
                                mapping.externalName === null ||
                                mapping.externalName === ''
                            ) {
                                return yield* Effect.fail(
                                    executorRefused(
                                        'source_unavailable',
                                        'The Kubernetes mapping has no external CronJob name to resume'
                                    )
                                )
                            }
                            yield* adapters.setKubernetesSuspend(
                                resolvedConfig.kubernetes,
                                mapping.namespace,
                                mapping.externalName,
                                false
                            )
                        } else {
                            const workload = yield* source.resolve(
                                scope.schedule
                            )
                            const manifest = yield* pureRule(() =>
                                buildNomadPeriodicJobManifest({
                                    scope: scopeOf(scope),
                                    schedule: scope.schedule,
                                    placement,
                                    workload,
                                })
                            )
                            yield* adapters.submitNomadJob(
                                resolvedConfig.nomad,
                                manifest
                            )
                            const specHash = specHashOf(manifest)
                            const updated = yield* this.updateOrFail(
                                scope,
                                mapping,
                                op,
                                {
                                    status: 'provisioned',
                                    specHash,
                                    lastSyncedAt: new Date().toISOString(),
                                    lastError: null,
                                    refusalCode: null,
                                    dependency: null,
                                    idempotencyKey,
                                }
                            )
                            current = updated
                            const finished = yield* this.finishOperation(
                                scope,
                                op,
                                {
                                    externalUid: null,
                                    externalName: mapping.jobName,
                                    detail: {
                                        provider: 'nomad',
                                        operation: 'resume',
                                        namespace: mapping.namespace,
                                        jobName: mapping.jobName,
                                        specHash,
                                        stop: false,
                                    },
                                }
                            )
                            return { mapping: updated, operation: finished }
                        }
                        const updated = yield* this.updateOrFail(
                            scope,
                            mapping,
                            op,
                            {
                                status: 'provisioned',
                                lastSyncedAt: new Date().toISOString(),
                                lastError: null,
                                refusalCode: null,
                                dependency: null,
                                idempotencyKey,
                            }
                        )
                        current = updated
                        const finished = yield* this.finishOperation(
                            scope,
                            op,
                            {
                                externalUid: mapping.externalUid,
                                externalName:
                                    mapping.externalName ?? mapping.jobName,
                                detail: {
                                    provider: 'kubernetes',
                                    operation: 'resume',
                                    namespace: mapping.namespace,
                                    jobName: mapping.jobName,
                                    suspend: false,
                                    status: 'provisioned',
                                },
                            }
                        )
                        return { mapping: updated, operation: finished }
                    }

                    if (action === 'trigger') {
                        if (mapping.status === 'deleted') {
                            return yield* Effect.fail(
                                executorRefused(
                                    'mapping_missing',
                                    'The external executor mapping is deleted; configure it again before triggering'
                                )
                            )
                        }
                        if (resolvedConfig.provider === 'kubernetes') {
                            const cronJobName =
                                mapping.externalName ?? mapping.jobName
                            const cronJob =
                                yield* adapters.getKubernetesCronJob(
                                    resolvedConfig.kubernetes,
                                    mapping.namespace,
                                    cronJobName
                                )
                            if (cronJob === null) {
                                return yield* Effect.fail(
                                    executorRefused(
                                        'source_unavailable',
                                        `Kubernetes CronJob '${mapping.namespace}/${cronJobName}' was not found; sync or update the mapping before triggering`,
                                        {
                                            manualPath: KUBERNETES_MANUAL_PATH,
                                        }
                                    )
                                )
                            }
                            const jobName = kubernetesTriggerJobName({
                                cronJobName,
                                scheduleId: scope.schedule.id,
                                idempotencyKey,
                            })
                            const manifest = yield* pureRule(() =>
                                buildKubernetesTriggerJob({
                                    cronJob,
                                    name: jobName,
                                    namespace: mapping.namespace,
                                    labels,
                                })
                            )
                            const created = yield* adapters.createKubernetesJob(
                                resolvedConfig.kubernetes,
                                mapping.namespace,
                                manifest
                            )
                            const meta = created.body.metadata as
                                Record<string, unknown> | undefined
                            const uid =
                                typeof meta?.uid === 'string' ? meta.uid : null
                            const externalName =
                                typeof meta?.name === 'string'
                                    ? meta.name
                                    : jobName
                            const finished = yield* this.finishOperation(
                                scope,
                                op,
                                {
                                    externalUid: uid,
                                    externalName,
                                    detail: {
                                        provider: 'kubernetes',
                                        operation: 'trigger',
                                        namespace: mapping.namespace,
                                        jobName: externalName,
                                        created: created.created,
                                        owner: cronJobName,
                                    },
                                }
                            )
                            return { mapping, operation: finished }
                        }
                        const periodicJob = yield* adapters.getNomadJob(
                            resolvedConfig.nomad,
                            mapping.jobName
                        )
                        if (periodicJob === null) {
                            return yield* Effect.fail(
                                executorRefused(
                                    'source_unavailable',
                                    `Nomad periodic job '${mapping.jobName}' was not found; sync or update the mapping before triggering`,
                                    { manualPath: NOMAD_MANUAL_PATH }
                                )
                            )
                        }
                        const triggerName = nomadTriggerJobName({
                            jobName: mapping.jobName,
                            scheduleId: scope.schedule.id,
                            idempotencyKey,
                        })
                        const existingTrigger = yield* adapters.getNomadJob(
                            resolvedConfig.nomad,
                            triggerName
                        )
                        let createdNow = false
                        if (existingTrigger === null) {
                            const triggerJob = yield* pureRule(() =>
                                buildNomadTriggerJob({
                                    periodicJob,
                                    name: triggerName,
                                    labels,
                                })
                            )
                            yield* adapters.submitNomadJob(
                                resolvedConfig.nomad,
                                triggerJob
                            )
                            createdNow = true
                        }
                        const finished = yield* this.finishOperation(
                            scope,
                            op,
                            {
                                externalUid: null,
                                externalName: triggerName,
                                detail: {
                                    provider: 'nomad',
                                    operation: 'trigger',
                                    namespace: mapping.namespace,
                                    jobName: triggerName,
                                    created: createdNow,
                                    owner: mapping.jobName,
                                },
                            }
                        )
                        return { mapping, operation: finished }
                    }

                    if (action === 'sync') {
                        if (resolvedConfig.provider === 'kubernetes') {
                            const cronJobName =
                                mapping.externalName ?? mapping.jobName
                            const cronJob =
                                yield* adapters.getKubernetesCronJob(
                                    resolvedConfig.kubernetes,
                                    mapping.namespace,
                                    cronJobName
                                )
                            const jobs =
                                cronJob === null
                                    ? []
                                    : yield* adapters.listKubernetesJobs(
                                          resolvedConfig.kubernetes,
                                          mapping.namespace,
                                          `deployer.schedule_id=${scope.schedule.id},deployer.managed=true`
                                      )
                            const parsed = parseKubernetesCronJobStatus(
                                cronJob,
                                jobs
                            )
                            const updated = yield* this.updateOrFail(
                                scope,
                                mapping,
                                op,
                                {
                                    status: parsed.status,
                                    externalUid:
                                        parsed.status === 'deleted'
                                            ? null
                                            : (parsed.externalUid ??
                                              mapping.externalUid),
                                    externalName:
                                        parsed.status === 'deleted'
                                            ? null
                                            : (parsed.externalName ??
                                              mapping.externalName),
                                    lastSyncedAt: new Date().toISOString(),
                                    lastError: parsed.lastError,
                                    refusalCode:
                                        parsed.status === 'failed'
                                            ? 'external_resource_failed'
                                            : null,
                                    dependency: null,
                                    idempotencyKey,
                                }
                            )
                            current = updated
                            const finished = yield* this.finishOperation(
                                scope,
                                op,
                                {
                                    externalUid: updated.externalUid,
                                    externalName: updated.externalName,
                                    error: updated.lastError,
                                    detail: {
                                        provider: 'kubernetes',
                                        operation: 'sync',
                                        status: parsed.status,
                                        ...parsed.detail,
                                    },
                                }
                            )
                            return { mapping: updated, operation: finished }
                        }
                        const job = yield* adapters.getNomadJob(
                            resolvedConfig.nomad,
                            mapping.jobName
                        )
                        const allocations =
                            job === null
                                ? []
                                : yield* adapters.listNomadAllocations(
                                      resolvedConfig.nomad,
                                      mapping.jobName
                                  )
                        const deployment =
                            job === null
                                ? null
                                : yield* adapters.getNomadDeployment(
                                      resolvedConfig.nomad,
                                      mapping.jobName
                                  )
                        const parsed = parseNomadJobStatus({
                            job,
                            allocations,
                            deployment,
                        })
                        const updated = yield* this.updateOrFail(
                            scope,
                            mapping,
                            op,
                            {
                                status: parsed.status,
                                externalUid: null,
                                externalName:
                                    parsed.status === 'deleted'
                                        ? null
                                        : (parsed.externalName ??
                                          mapping.externalName),
                                lastSyncedAt: new Date().toISOString(),
                                lastError: parsed.lastError,
                                refusalCode:
                                    parsed.status === 'failed'
                                        ? 'external_resource_failed'
                                        : null,
                                dependency: null,
                                idempotencyKey,
                            }
                        )
                        current = updated
                        const finished = yield* this.finishOperation(
                            scope,
                            op,
                            {
                                externalUid: null,
                                externalName: updated.externalName,
                                error: updated.lastError,
                                detail: {
                                    provider: 'nomad',
                                    operation: 'sync',
                                    status: parsed.status,
                                    ...parsed.detail,
                                },
                            }
                        )
                        return { mapping: updated, operation: finished }
                    }

                    // delete
                    if (resolvedConfig.provider === 'kubernetes') {
                        yield* adapters.deleteKubernetesCronJob(
                            resolvedConfig.kubernetes,
                            mapping.namespace,
                            mapping.externalName ?? mapping.jobName
                        )
                    } else {
                        yield* adapters.stopNomadJob(
                            resolvedConfig.nomad,
                            mapping.jobName,
                            true
                        )
                    }
                    const updated = yield* this.updateOrFail(
                        scope,
                        mapping,
                        op,
                        {
                            status: 'deleted',
                            externalUid: null,
                            externalName: null,
                            lastSyncedAt: new Date().toISOString(),
                            lastError: null,
                            refusalCode: null,
                            dependency: null,
                            idempotencyKey,
                        }
                    )
                    current = updated
                    const finished = yield* this.finishOperation(scope, op, {
                        externalUid: null,
                        externalName: null,
                        detail: {
                            provider: mapping.provider,
                            operation: 'delete',
                            namespace: mapping.namespace,
                            jobName: mapping.jobName,
                            deleted: true,
                        },
                    })
                    return { mapping: updated, operation: finished }
                }).pipe(
                    Effect.catch((error) =>
                        Effect.gen({ self: this }, function* () {
                            yield* this.failOperation({
                                scope,
                                op,
                                mapping: current,
                                error,
                                provider: body.provider,
                                syncFailure: action === 'sync',
                            })
                            return yield* Effect.fail(error)
                        })
                    )
                )
            }) as never
        }

        suspend(
            input: Parameters<ScheduleExecutorServiceShape['suspend']>[0]
        ): ReturnType<ScheduleExecutorServiceShape['suspend']> {
            return this.simpleAction('suspend', input)
        }

        resume(
            input: Parameters<ScheduleExecutorServiceShape['resume']>[0]
        ): ReturnType<ScheduleExecutorServiceShape['resume']> {
            return this.simpleAction('resume', input)
        }

        trigger(
            input: Parameters<ScheduleExecutorServiceShape['trigger']>[0]
        ): ReturnType<ScheduleExecutorServiceShape['trigger']> {
            return this.simpleAction('trigger', input)
        }

        sync(
            input: Parameters<ScheduleExecutorServiceShape['sync']>[0]
        ): ReturnType<ScheduleExecutorServiceShape['sync']> {
            return this.simpleAction('sync', input)
        }

        delete(
            input: Parameters<ScheduleExecutorServiceShape['delete']>[0]
        ): ReturnType<ScheduleExecutorServiceShape['delete']> {
            return Effect.gen({ self: this }, function* () {
                const scope = yield* this.loadScope(
                    input.scheduleId,
                    input.requesterId,
                    WRITE_ROLES
                )
                const adapters = yield* ScheduleExecutorAdapters
                const query = input.query
                const idempotencyKey = yield* pureRule(() =>
                    normalizeIdempotencyKey(query.idempotencyKey)
                )
                const requestHash = requestHashOf({
                    operation: 'delete',
                    scheduleId: scope.schedule.id,
                    provider: query.provider,
                    payload: {
                        provider: query.provider,
                        expectedRowVersion: query.expectedRowVersion,
                    },
                })
                const dedupe = yield* this.checkIdempotency({
                    scope,
                    operation: 'delete',
                    provider: query.provider,
                    idempotencyKey,
                    requestHash,
                })
                if (dedupe.replay !== null) {
                    return yield* this.replayResult(
                        scope,
                        query.provider,
                        dedupe.replay
                    )
                }
                const mapping = yield* this.loadMapping(scope, query.provider)
                yield* this.assertRowVersion(mapping, query.expectedRowVersion)
                const op = yield* this.beginOperation({
                    scope,
                    operation: 'delete',
                    provider: query.provider,
                    idempotencyKey,
                    requestHash,
                    actorId: input.requesterId,
                })
                let current: ScheduleExecutorMapping | null = mapping
                return yield* Effect.gen({ self: this }, function* () {
                    const resolvedConfig = yield* this.resolveConfigForMapping(
                        adapters,
                        mapping
                    )
                    if (resolvedConfig.provider === 'kubernetes') {
                        yield* adapters.deleteKubernetesCronJob(
                            resolvedConfig.kubernetes,
                            mapping.namespace,
                            mapping.externalName ?? mapping.jobName
                        )
                    } else {
                        yield* adapters.stopNomadJob(
                            resolvedConfig.nomad,
                            mapping.jobName,
                            true
                        )
                    }
                    const updated = yield* this.updateOrFail(
                        scope,
                        mapping,
                        op,
                        {
                            status: 'deleted',
                            externalUid: null,
                            externalName: null,
                            lastSyncedAt: new Date().toISOString(),
                            lastError: null,
                            refusalCode: null,
                            dependency: null,
                            idempotencyKey,
                        }
                    )
                    current = updated
                    const finished = yield* this.finishOperation(scope, op, {
                        externalUid: null,
                        externalName: null,
                        detail: {
                            provider: mapping.provider,
                            operation: 'delete',
                            namespace: mapping.namespace,
                            jobName: mapping.jobName,
                            deleted: true,
                        },
                    })
                    return { mapping: updated, operation: finished }
                }).pipe(
                    Effect.catch((error) =>
                        Effect.gen({ self: this }, function* () {
                            yield* this.failOperation({
                                scope,
                                op,
                                mapping: current,
                                error,
                                provider: query.provider,
                            })
                            return yield* Effect.fail(error)
                        })
                    )
                )
            }) as never
        }
    }
}

// Local structural aliases keep the service implementation independent from
// the Context wrapper import cycle while preserving exact shape compatibility.
type ScheduleExecutorAdaptersShapeLike = {
    readonly resolveKubernetes: (
        clusterId: string
    ) => Effect.Effect<
        KubernetesClusterConfig,
        ScheduleExecutorDependencyMissing,
        ScheduleExecutorAdaptersRequirements
    >
    readonly resolveNomad: () => Effect.Effect<
        NomadExecutorConfig,
        ScheduleExecutorDependencyMissing,
        ScheduleExecutorAdaptersRequirements
    >
    readonly applyKubernetesCronJob: (
        config: KubernetesClusterConfig,
        namespace: string,
        name: string,
        manifest: Record<string, unknown>
    ) => Effect.Effect<
        {
            readonly uid: string | null
            readonly name: string
            readonly resourceVersion: string | null
            readonly body: Record<string, unknown> | null
        },
        ScheduleExecutorUpstreamFailed
    >
    readonly getKubernetesCronJob: (
        config: KubernetesClusterConfig,
        namespace: string,
        name: string
    ) => Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    >
    readonly setKubernetesSuspend: (
        config: KubernetesClusterConfig,
        namespace: string,
        name: string,
        suspend: boolean
    ) => Effect.Effect<Record<string, unknown>, ScheduleExecutorUpstreamFailed>
    readonly deleteKubernetesCronJob: (
        config: KubernetesClusterConfig,
        namespace: string,
        name: string
    ) => Effect.Effect<void, ScheduleExecutorUpstreamFailed>
    readonly createKubernetesJob: (
        config: KubernetesClusterConfig,
        namespace: string,
        manifest: Record<string, unknown>
    ) => Effect.Effect<
        { readonly created: boolean; readonly body: Record<string, unknown> },
        ScheduleExecutorUpstreamFailed
    >
    readonly listKubernetesJobs: (
        config: KubernetesClusterConfig,
        namespace: string,
        labelSelector: string
    ) => Effect.Effect<
        Record<string, unknown>[],
        ScheduleExecutorUpstreamFailed
    >
    readonly submitNomadJob: (
        config: NomadExecutorConfig,
        job: Record<string, unknown>
    ) => Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    >
    readonly getNomadJob: (
        config: NomadExecutorConfig,
        jobId: string
    ) => Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    >
    readonly stopNomadJob: (
        config: NomadExecutorConfig,
        jobId: string,
        purge?: boolean
    ) => Effect.Effect<void, ScheduleExecutorUpstreamFailed>
    readonly listNomadAllocations: (
        config: NomadExecutorConfig,
        jobId: string
    ) => Effect.Effect<
        Record<string, unknown>[],
        ScheduleExecutorUpstreamFailed
    >
    readonly getNomadDeployment: (
        config: NomadExecutorConfig,
        jobId: string
    ) => Effect.Effect<
        Record<string, unknown> | null,
        ScheduleExecutorUpstreamFailed
    >
}

type ScheduleExecutorSourceShapeLike = {
    readonly resolve: (
        schedule: ScheduleScopeRecord['schedule']
    ) => Effect.Effect<
        ResolvedExternalWorkload,
        ScheduleExecutorRefused | ScheduleExecutorDependencyMissing
    >
}

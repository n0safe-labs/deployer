import { createHash, randomUUID } from 'node:crypto'

import { Context, Effect, Result } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import type { ProjectRole } from '@deployer/auth'
import {
    ProjectAccessRepository,
    type ProjectAccessQueryFailed,
} from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import type {
    ProjectAccessDenied,
    ProjectNotFound,
} from '@deployer/shared/core/modules/project/services/project-access.service'
import type {
    ComposeStack,
    ComposeStackActionBody,
    ComposeStackAdoptBody,
    ComposeStackCreateBody,
    ComposeStackGitSyncBody,
    ComposeStackLiveService,
    ComposeStackLogs,
    ComposeStackLogsQuery,
    ComposeStackMutationResult,
    ComposeStackOperation,
    ComposeStackOperationList,
    ComposeStackOperationListQuery,
    ComposeStackServiceResult,
    ComposeStackStatus,
    ComposeStackStatusResult,
    ComposeStackUpdateBody,
} from '@deployer/runtime-contracts/modules/docker/stacks/schemas'

import {
    RuntimeConflict,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { ComposeStackRuntimePort } from './compose-stack.adapter'
import {
    COMPOSE_GIT_SYNC_MANUAL_PATH,
    composeRuntimeUnavailable,
    ComposeStackGitSyncUnsupported,
    ComposeStackIdempotencyConflict,
    ComposeStackOwnershipConflict,
    ComposeStackPartialFailure,
    type ComposeRuntimeUnavailable,
} from './compose-stack.errors'
import {
    activeOperationReason,
    boundLogLines,
    composeHashOf,
    expectedHashConflict,
    nextStatusAfterOutcome,
    redactComposeLogLine,
    splitServiceOutcomes,
    staleRowVersionReason,
    statusWhileActionRuns,
    transitionFor,
} from './compose-stack.rules'
import { ComposeStackStore } from './compose-stack.store'

import type {
    ComposeStackPatch,
    ComposeStackStoreRequirements,
    ComposeStackStoreShape,
} from './compose-stack.store'

import type {
    ComposeStackList,
    ComposeStackListQuery,
} from '@deployer/runtime-contracts/modules/docker/stacks/schemas'

const READ_ROLES: readonly ProjectRole[] = [
    'owner',
    'maintainer',
    'deployer',
    'member',
]
const WRITE_ROLES: readonly ProjectRole[] = ['owner', 'maintainer', 'deployer']

type CurrentActorService = {
    readonly id: string
    readonly role?: string | null
}

function actorLabelOf(actor: CurrentActorService): string {
    const label = (actor as { readonly label?: unknown }).label
    return typeof label === 'string' && label.trim() !== ''
        ? label.trim()
        : actor.id
}

function nowIso(): string {
    return new Date().toISOString()
}

function stableValue(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stableValue)
    if (value !== null && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value as Record<string, unknown>)
                .filter(([, entry]) => entry !== undefined)
                .sort(([left], [right]) => left.localeCompare(right))
                .map(([key, entry]) => [key, stableValue(entry)])
        )
    }
    return value
}

function requestFingerprintOf(
    action: string,
    stackId: string | null,
    input: unknown
): string {
    return createHash('sha256')
        .update(JSON.stringify(stableValue({ action, stackId, input })))
        .digest('hex')
}

function normalizeIdempotencyKey(
    raw: string | null | undefined
): string | null {
    if (raw === undefined || raw === null) return null
    const trimmed = raw.trim()
    if (trimmed === '') return null
    if (trimmed.length > 200) return null
    return trimmed
}

type Requirements =
    | ComposeStackStore
    | ComposeStackRuntimePort
    | CurrentActor
    | ProjectAccessService
    | ProjectAccessRepository
    | ComposeStackStoreRequirements

export type ComposeStackServiceShape = {
    readonly list: (
        query: ComposeStackListQuery
    ) => Effect.Effect<ComposeStackList, unknown, Requirements>
    readonly get: (
        stackId: string
    ) => Effect.Effect<ComposeStack, unknown, Requirements>
    readonly create: (
        input: ComposeStackCreateBody,
        idempotencyKey?: string | null
    ) => Effect.Effect<ComposeStackMutationResult, unknown, Requirements>
    readonly adopt: (
        input: ComposeStackAdoptBody,
        idempotencyKey?: string | null
    ) => Effect.Effect<ComposeStackMutationResult, unknown, Requirements>
    readonly update: (
        stackId: string,
        input: ComposeStackUpdateBody,
        idempotencyKey?: string | null
    ) => Effect.Effect<ComposeStackMutationResult, unknown, Requirements>
    readonly up: (
        stackId: string,
        input: ComposeStackActionBody,
        idempotencyKey?: string | null
    ) => Effect.Effect<ComposeStackMutationResult, unknown, Requirements>
    readonly down: (
        stackId: string,
        input: ComposeStackActionBody,
        idempotencyKey?: string | null
    ) => Effect.Effect<ComposeStackMutationResult, unknown, Requirements>
    readonly redeploy: (
        stackId: string,
        input: ComposeStackActionBody,
        idempotencyKey?: string | null
    ) => Effect.Effect<ComposeStackMutationResult, unknown, Requirements>
    readonly status: (
        stackId: string
    ) => Effect.Effect<ComposeStackStatusResult, unknown, Requirements>
    readonly logs: (
        stackId: string,
        query: ComposeStackLogsQuery
    ) => Effect.Effect<ComposeStackLogs, unknown, Requirements>
    readonly operations: (
        stackId: string,
        query: ComposeStackOperationListQuery
    ) => Effect.Effect<ComposeStackOperationList, unknown, Requirements>
    readonly gitSync: (
        stackId: string,
        input: ComposeStackGitSyncBody,
        idempotencyKey?: string | null
    ) => Effect.Effect<ComposeStackMutationResult, unknown, Requirements>
}

/**
 * Persisted compose stack lifecycle manager.
 *
 * All rows are tenant-scoped to the active request organization, the project
 * membership is proven through ProjectAccessService, every mutation writes an
 * operation row before acting, and the runtime adapter result is the only
 * source of live service facts. No fallback marks a stack running.
 */
export class ComposeStackService extends Context.Service<
    ComposeStackService,
    ComposeStackServiceShape
>()('runtime/ComposeStackService') {
    static readonly live = class ComposeStackServiceImpl implements ComposeStackServiceShape {
        private assertProject(
            projectId: string,
            actorId: string,
            roles: readonly ProjectRole[]
        ): Effect.Effect<
            void,
            RuntimeForbidden | RuntimeNotFound | RuntimeInvalid,
            ProjectAccessService | ProjectAccessRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const access = yield* ProjectAccessService
                yield* access
                    .assertProjectAccess(projectId, actorId, roles)
                    .pipe(
                        Effect.mapError(
                            (
                                error:
                                    | ProjectAccessDenied
                                    | ProjectNotFound
                                    | ProjectAccessQueryFailed
                            ) => {
                                if (error._tag === 'ProjectAccessDenied') {
                                    return new RuntimeForbidden({
                                        reason: error.message,
                                    })
                                }
                                if (error._tag === 'ProjectNotFound') {
                                    return new RuntimeNotFound({
                                        reason: `Project ${projectId} not found`,
                                    })
                                }
                                return new RuntimeInvalid({
                                    reason: `Project access check failed: ${error.message}`,
                                })
                            }
                        )
                    )
            })
        }

        private loadStack(
            store: ComposeStackStoreShape,
            organizationId: string,
            stackId: string
        ): Effect.Effect<
            ComposeStack,
            RuntimeNotFound | RuntimeInvalid,
            ComposeStackStoreRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const stack = yield* store.get(organizationId, stackId)
                if (stack === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Compose stack ${stackId} not found`,
                        })
                    )
                }
                return stack
            })
        }

        list(
            query: ComposeStackListQuery
        ): Effect.Effect<ComposeStackList, unknown, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const actor = (yield* CurrentActor) as CurrentActorService
                const store = yield* ComposeStackStore
                if (query.projectId !== undefined) {
                    yield* this.assertProject(
                        query.projectId,
                        actor.id,
                        READ_ROLES
                    )
                }
                return yield* store.list(currentOrganizationIdSafe(), query)
            })
        }

        get(
            stackId: string
        ): Effect.Effect<ComposeStack, unknown, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const actor = (yield* CurrentActor) as CurrentActorService
                const store = yield* ComposeStackStore
                const stack = yield* this.loadStack(
                    store,
                    currentOrganizationIdSafe(),
                    stackId
                )
                yield* this.assertProject(stack.projectId, actor.id, READ_ROLES)
                return stack
            })
        }

        create(
            input: ComposeStackCreateBody,
            idempotencyKey?: string | null
        ): Effect.Effect<ComposeStackMutationResult, unknown, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const actor = (yield* CurrentActor) as CurrentActorService
                const organizationId = currentOrganizationIdSafe()
                const store = yield* ComposeStackStore
                const key = normalizeIdempotencyKey(idempotencyKey)
                const fingerprint = requestFingerprintOf('create', null, input)
                yield* this.assertProject(
                    input.projectId,
                    actor.id,
                    WRITE_ROLES
                )
                const hashConflict = expectedHashConflict(
                    input.composeContent,
                    input.expectedComposeHash
                )
                if (hashConflict !== null) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({ reason: hashConflict })
                    )
                }
                const existing = yield* store.findByName(
                    organizationId,
                    input.projectId,
                    input.environment,
                    input.name
                )
                if (existing !== null) {
                    if (key !== null) {
                        const replay = yield* store.findOperationByKey(
                            organizationId,
                            existing.id,
                            key
                        )
                        if (replay !== null) {
                            if (replay.action !== 'create') {
                                return yield* Effect.fail(
                                    new ComposeStackIdempotencyConflict({
                                        code: 'compose_stack_idempotency_conflict',
                                        action: 'create',
                                        existingAction: replay.action,
                                        reason: `Idempotency key was already used for ${replay.action}, not create`,
                                    })
                                )
                            }
                            const previous =
                                yield* store.getOperationFingerprint(
                                    organizationId,
                                    replay.id
                                )
                            if (previous !== null && previous !== fingerprint) {
                                return yield* Effect.fail(
                                    new ComposeStackIdempotencyConflict({
                                        code: 'compose_stack_idempotency_conflict',
                                        action: 'create',
                                        existingAction: replay.action,
                                        reason: 'Idempotency key was already used with a different request body',
                                    })
                                )
                            }
                            return { stack: existing, operation: replay }
                        }
                    }
                    return yield* Effect.fail(
                        new ComposeStackOwnershipConflict({
                            code: 'compose_stack_ownership_conflict',
                            resource: `stack name '${input.name}'`,
                            owner: existing.id,
                            reason: `Compose stack '${input.name}' already exists in this project/environment`,
                        })
                    )
                }
                const stackId = randomUUID()
                const operationId = randomUUID()
                const composeHash = composeHashOf(input.composeContent)
                const label = actorLabelOf(actor)
                const inserted = yield* store.insertStack({
                    id: stackId,
                    organizationId,
                    projectId: input.projectId,
                    environment: input.environment,
                    name: input.name,
                    origin: 'managed',
                    composePath: input.composePath,
                    composeContent: input.composeContent,
                    composeHash,
                    deployedHash: null,
                    profiles: input.profiles,
                    envRefs: input.envRefs,
                    sourceKind: input.source?.provider ? 'git' : 'paste',
                    sourceProvider: input.source?.provider ?? null,
                    sourceConnectionId: input.source?.connectionId ?? null,
                    sourceRepository: input.source?.repository ?? null,
                    sourceBranch: input.source?.branch ?? null,
                    sourcePath: input.source?.path ?? null,
                    sourceCommit: input.source?.commit ?? null,
                    status: 'stopped',
                    lastOperationId: operationId,
                    lastError: null,
                    createdBy: label,
                    updatedBy: label,
                })
                const finishedAt = nowIso()
                const operation = yield* store.insertOperation({
                    id: operationId,
                    stackId,
                    organizationId,
                    action: 'create',
                    status: 'succeeded',
                    idempotencyKey: key,
                    requestFingerprint: fingerprint,
                    actorId: actor.id,
                    actorLabel: label,
                    serviceResults: {},
                    finishedAt,
                })
                const updated = yield* store.updateStack(
                    organizationId,
                    stackId,
                    inserted.rowVersion,
                    { lastOperationId: operationId, updatedBy: label }
                )
                return {
                    stack: updated ?? inserted,
                    operation,
                }
            })
        }

        adopt(
            input: ComposeStackAdoptBody,
            idempotencyKey?: string | null
        ): Effect.Effect<ComposeStackMutationResult, unknown, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const actor = (yield* CurrentActor) as CurrentActorService
                const organizationId = currentOrganizationIdSafe()
                const store = yield* ComposeStackStore
                const adapter = yield* ComposeStackRuntimePort
                const key = normalizeIdempotencyKey(idempotencyKey)
                const fingerprint = requestFingerprintOf('adopt', null, input)
                yield* this.assertProject(
                    input.projectId,
                    actor.id,
                    WRITE_ROLES
                )
                const hashConflict = expectedHashConflict(
                    input.composeContent,
                    input.expectedComposeHash
                )
                if (hashConflict !== null) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({ reason: hashConflict })
                    )
                }
                const existing = yield* store.findByName(
                    organizationId,
                    input.projectId,
                    input.environment,
                    input.name
                )
                if (existing !== null) {
                    if (key !== null) {
                        const replay = yield* store.findOperationByKey(
                            organizationId,
                            existing.id,
                            key
                        )
                        if (replay !== null) {
                            if (replay.action !== 'adopt') {
                                return yield* Effect.fail(
                                    new ComposeStackIdempotencyConflict({
                                        code: 'compose_stack_idempotency_conflict',
                                        action: 'adopt',
                                        existingAction: replay.action,
                                        reason: `Idempotency key was already used for ${replay.action}, not adopt`,
                                    })
                                )
                            }
                            const previous =
                                yield* store.getOperationFingerprint(
                                    organizationId,
                                    replay.id
                                )
                            if (previous !== null && previous !== fingerprint) {
                                return yield* Effect.fail(
                                    new ComposeStackIdempotencyConflict({
                                        code: 'compose_stack_idempotency_conflict',
                                        action: 'adopt',
                                        existingAction: replay.action,
                                        reason: 'Idempotency key was already used with a different request body',
                                    })
                                )
                            }
                            return { stack: existing, operation: replay }
                        }
                    }
                    return yield* Effect.fail(
                        new ComposeStackOwnershipConflict({
                            code: 'compose_stack_ownership_conflict',
                            resource: `stack name '${input.name}'`,
                            owner: existing.id,
                            reason: `Compose stack '${input.name}' already exists in this project/environment`,
                        })
                    )
                }
                const stackId = randomUUID()
                const operationId = randomUUID()
                const label = actorLabelOf(actor)
                const composeHash = composeHashOf(input.composeContent)
                const now = nowIso()
                const candidate: ComposeStack = {
                    id: stackId,
                    projectId: input.projectId,
                    environment: input.environment,
                    name: input.name,
                    origin: 'adopted',
                    composePath: input.composePath,
                    composeContent: input.composeContent,
                    composeHash,
                    deployedHash: null,
                    profiles: [...input.profiles],
                    envRefs: [...input.envRefs],
                    sourceKind: 'adopted',
                    sourceProvider: input.source?.provider ?? null,
                    sourceConnectionId: input.source?.connectionId ?? null,
                    sourceRepository: input.source?.repository ?? null,
                    sourceBranch: input.source?.branch ?? null,
                    sourcePath: input.source?.path ?? null,
                    sourceCommit: input.source?.commit ?? null,
                    status: 'stopped',
                    lastOperationId: null,
                    lastError: null,
                    rowVersion: 1,
                    createdBy: label,
                    updatedBy: label,
                    createdAt: now,
                    updatedAt: now,
                }
                const inspection = yield* adapter.preflightAdopt(candidate)
                if (inspection.ownedResourceCount === 0) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `No existing compose resources were found to adopt for '${input.name}'`,
                        })
                    )
                }
                const initialStatus = adoptedStatus(inspection.services)
                const serviceResults: Record<
                    string,
                    ComposeStackServiceResult
                > = {}
                for (const service of inspection.services) {
                    serviceResults[service.service] = {
                        status:
                            service.status === 'running'
                                ? 'succeeded'
                                : service.status === 'stopped'
                                  ? 'skipped'
                                  : 'failed',
                        containerId: service.containerId,
                        serviceId: service.serviceId,
                        error:
                            service.status === 'running' ||
                            service.status === 'stopped'
                                ? null
                                : (service.detail ??
                                  `service status ${service.status}`),
                        updatedAt: now,
                    }
                }
                const inserted = yield* store.insertStack({
                    id: stackId,
                    organizationId,
                    projectId: input.projectId,
                    environment: input.environment,
                    name: input.name,
                    origin: 'adopted',
                    composePath: input.composePath,
                    composeContent: input.composeContent,
                    composeHash,
                    deployedHash: null,
                    profiles: input.profiles,
                    envRefs: input.envRefs,
                    sourceKind: 'adopted',
                    sourceProvider: input.source?.provider ?? null,
                    sourceConnectionId: input.source?.connectionId ?? null,
                    sourceRepository: input.source?.repository ?? null,
                    sourceBranch: input.source?.branch ?? null,
                    sourcePath: input.source?.path ?? null,
                    sourceCommit: input.source?.commit ?? null,
                    status: initialStatus,
                    lastOperationId: operationId,
                    lastError: null,
                    createdBy: label,
                    updatedBy: label,
                })
                const operation = yield* store.insertOperation({
                    id: operationId,
                    stackId,
                    organizationId,
                    action: 'adopt',
                    status: 'succeeded',
                    idempotencyKey: key,
                    requestFingerprint: fingerprint,
                    actorId: actor.id,
                    actorLabel: label,
                    serviceResults,
                    finishedAt: now,
                })
                const updated = yield* store.updateStack(
                    organizationId,
                    stackId,
                    inserted.rowVersion,
                    { lastOperationId: operationId, updatedBy: label }
                )
                return { stack: updated ?? inserted, operation }
            })
        }

        update(
            stackId: string,
            input: ComposeStackUpdateBody,
            idempotencyKey?: string | null
        ): Effect.Effect<ComposeStackMutationResult, unknown, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const actor = (yield* CurrentActor) as CurrentActorService
                const organizationId = currentOrganizationIdSafe()
                const store = yield* ComposeStackStore
                const key = normalizeIdempotencyKey(idempotencyKey)
                const stack = yield* this.loadStack(
                    store,
                    organizationId,
                    stackId
                )
                yield* this.assertProject(
                    stack.projectId,
                    actor.id,
                    WRITE_ROLES
                )
                const updateFingerprint = requestFingerprintOf(
                    'update',
                    stackId,
                    input
                )
                if (key !== null) {
                    const replay = yield* store.findOperationByKey(
                        organizationId,
                        stackId,
                        key
                    )
                    if (replay !== null) {
                        if (replay.action !== 'update') {
                            return yield* Effect.fail(
                                new ComposeStackIdempotencyConflict({
                                    code: 'compose_stack_idempotency_conflict',
                                    action: 'update',
                                    existingAction: replay.action,
                                    reason: `Idempotency key was already used for ${replay.action}, not update`,
                                })
                            )
                        }
                        const previous = yield* store.getOperationFingerprint(
                            organizationId,
                            replay.id
                        )
                        if (
                            previous !== null &&
                            previous !== updateFingerprint
                        ) {
                            return yield* Effect.fail(
                                new ComposeStackIdempotencyConflict({
                                    code: 'compose_stack_idempotency_conflict',
                                    action: 'update',
                                    existingAction: replay.action,
                                    reason: 'Idempotency key was already used with a different request body',
                                })
                            )
                        }
                        return { stack, operation: replay }
                    }
                }
                const active = yield* store.findActiveOperation(
                    organizationId,
                    stackId
                )
                if (active !== null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: activeOperationReason('update'),
                        })
                    )
                }
                const stale = staleRowVersionReason(
                    input.expectedRowVersion,
                    stack.rowVersion
                )
                if (stale !== null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({ reason: stale })
                    )
                }
                const transition = transitionFor(stack.status, 'update')
                if (!transition.ok) {
                    return yield* Effect.fail(
                        new RuntimeConflict({ reason: transition.reason })
                    )
                }
                const nextContent = input.composeContent ?? stack.composeContent
                const hashConflict = expectedHashConflict(
                    nextContent,
                    input.expectedComposeHash
                )
                if (hashConflict !== null) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({ reason: hashConflict })
                    )
                }
                if (input.name !== undefined && input.name !== stack.name) {
                    const collision = yield* store.findByName(
                        organizationId,
                        stack.projectId,
                        stack.environment,
                        input.name
                    )
                    if (collision !== null && collision.id !== stack.id) {
                        return yield* Effect.fail(
                            new ComposeStackOwnershipConflict({
                                code: 'compose_stack_ownership_conflict',
                                resource: `stack name '${input.name}'`,
                                owner: collision.id,
                                reason: `Compose stack '${input.name}' already exists in this project/environment`,
                            })
                        )
                    }
                }
                const label = actorLabelOf(actor)
                const operationId = randomUUID()
                const startedAt = nowIso()
                const operation = yield* store.insertOperation({
                    id: operationId,
                    stackId,
                    organizationId,
                    action: 'update',
                    status: 'running',
                    idempotencyKey: key,
                    requestFingerprint: updateFingerprint,
                    actorId: actor.id,
                    actorLabel: label,
                    startedAt,
                })
                const patch: ComposeStackPatch = {
                    ...(input.name === undefined ? {} : { name: input.name }),
                    ...(input.composePath === undefined
                        ? {}
                        : { composePath: input.composePath }),
                    ...(input.composeContent === undefined
                        ? {}
                        : {
                              composeContent: input.composeContent,
                              composeHash: composeHashOf(input.composeContent),
                          }),
                    ...(input.profiles === undefined
                        ? {}
                        : { profiles: input.profiles }),
                    ...(input.envRefs === undefined
                        ? {}
                        : { envRefs: input.envRefs }),
                    ...(input.source === undefined
                        ? {}
                        : {
                              sourceProvider: input.source.provider ?? null,
                              sourceConnectionId:
                                  input.source.connectionId ?? null,
                              sourceRepository: input.source.repository ?? null,
                              sourceBranch: input.source.branch ?? null,
                              sourcePath: input.source.path ?? null,
                              sourceCommit: input.source.commit ?? null,
                          }),
                    lastOperationId: operationId,
                    lastError: null,
                    updatedBy: label,
                }
                const updated = yield* store.updateStack(
                    organizationId,
                    stackId,
                    input.expectedRowVersion,
                    patch
                )
                if (updated === null) {
                    const finishedAt = nowIso()
                    const staleReason = `Stale row version: expected ${String(input.expectedRowVersion)}`
                    yield* store.updateOperation(organizationId, operationId, {
                        status: 'failed',
                        errorCode: 'stale_row_version',
                        errorMessage: staleReason,
                        finishedAt,
                    })
                    return yield* Effect.fail(
                        new RuntimeConflict({ reason: staleReason })
                    )
                }
                const finalOperation =
                    (yield* store.updateOperation(organizationId, operationId, {
                        status: 'succeeded',
                        finishedAt: nowIso(),
                    })) ?? operation
                return { stack: updated, operation: finalOperation }
            })
        }

        private replayOrConflict(
            store: ComposeStackStoreShape,
            organizationId: string,
            stack: ComposeStack,
            action: ComposeStackOperation['action'],
            key: string | null,
            fingerprint: string
        ): Effect.Effect<
            ComposeStackMutationResult | null,
            ComposeStackIdempotencyConflict | RuntimeInvalid,
            ComposeStackStoreRequirements
        > {
            if (key === null) return Effect.succeed(null)
            return Effect.gen({ self: this }, function* () {
                const replay = yield* store.findOperationByKey(
                    organizationId,
                    stack.id,
                    key
                )
                if (replay === null) return null
                if (replay.action !== action) {
                    return yield* Effect.fail(
                        new ComposeStackIdempotencyConflict({
                            code: 'compose_stack_idempotency_conflict',
                            action,
                            existingAction: replay.action,
                            reason: `Idempotency key was already used for ${replay.action}, not ${action}`,
                        })
                    )
                }
                const previous = yield* store.getOperationFingerprint(
                    organizationId,
                    replay.id
                )
                if (previous !== null && previous !== fingerprint) {
                    return yield* Effect.fail(
                        new ComposeStackIdempotencyConflict({
                            code: 'compose_stack_idempotency_conflict',
                            action,
                            existingAction: replay.action,
                            reason: 'Idempotency key was already used with a different request body',
                        })
                    )
                }
                return { stack, operation: replay }
            })
        }

        private insertRunningOperation(
            store: ComposeStackStoreShape,
            organizationId: string,
            stack: ComposeStack,
            action: ComposeStackOperation['action'],
            key: string | null,
            fingerprint: string,
            actor: CurrentActorService
        ): Effect.Effect<
            ComposeStackOperation | ComposeStackMutationResult,
            ComposeStackIdempotencyConflict | RuntimeConflict | RuntimeInvalid,
            ComposeStackStoreRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const label = actorLabelOf(actor)
                const operation = yield* store
                    .insertOperation({
                        id: randomUUID(),
                        stackId: stack.id,
                        organizationId,
                        action,
                        status: 'running',
                        idempotencyKey: key,
                        requestFingerprint: fingerprint,
                        actorId: actor.id,
                        actorLabel: label,
                    })
                    .pipe(
                        Effect.catch(
                            (error: RuntimeConflict | RuntimeInvalid) =>
                                Effect.gen({ self: this }, function* () {
                                    const replay = yield* this.replayOrConflict(
                                        store,
                                        organizationId,
                                        stack,
                                        action,
                                        key,
                                        fingerprint
                                    )
                                    if (replay !== null) {
                                        return yield* Effect.succeed<
                                            | ComposeStackOperation
                                            | ComposeStackMutationResult
                                        >(replay)
                                    }
                                    const active =
                                        yield* store.findActiveOperation(
                                            organizationId,
                                            stack.id
                                        )
                                    if (active !== null) {
                                        return yield* Effect.fail(
                                            new RuntimeConflict({
                                                reason: activeOperationReason(
                                                    action
                                                ),
                                            })
                                        )
                                    }
                                    return yield* Effect.fail(error)
                                })
                        )
                    )
                return operation
            })
        }

        private runLifecycle(
            action: 'up' | 'down' | 'redeploy',
            stackId: string,
            input: ComposeStackActionBody,
            idempotencyKey?: string | null
        ): Effect.Effect<ComposeStackMutationResult, unknown, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const actor = (yield* CurrentActor) as CurrentActorService
                const organizationId = currentOrganizationIdSafe()
                const store = yield* ComposeStackStore
                const adapter = yield* ComposeStackRuntimePort
                const key = normalizeIdempotencyKey(idempotencyKey)
                const stack = yield* this.loadStack(
                    store,
                    organizationId,
                    stackId
                )
                yield* this.assertProject(
                    stack.projectId,
                    actor.id,
                    WRITE_ROLES
                )
                const fingerprint = requestFingerprintOf(action, stackId, input)
                const replay = yield* this.replayOrConflict(
                    store,
                    organizationId,
                    stack,
                    action,
                    key,
                    fingerprint
                )
                if (replay !== null) return replay
                const active = yield* store.findActiveOperation(
                    organizationId,
                    stackId
                )
                if (active !== null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: activeOperationReason(action),
                        })
                    )
                }
                const stale = staleRowVersionReason(
                    input.expectedRowVersion,
                    stack.rowVersion
                )
                if (stale !== null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({ reason: stale })
                    )
                }
                const transition = transitionFor(stack.status, action)
                if (!transition.ok) {
                    return yield* Effect.fail(
                        new RuntimeConflict({ reason: transition.reason })
                    )
                }
                const inserted = yield* this.insertRunningOperation(
                    store,
                    organizationId,
                    stack,
                    action,
                    key,
                    fingerprint,
                    actor
                )
                if ('stack' in inserted) return inserted
                const operation = inserted
                const label = actorLabelOf(actor)
                const transient = statusWhileActionRuns(action)
                const startedStack =
                    (yield* store.updateStack(
                        organizationId,
                        stackId,
                        stack.rowVersion,
                        {
                            ...(transient === null
                                ? {}
                                : { status: transient }),
                            lastOperationId: operation.id,
                            lastError: null,
                            updatedBy: label,
                        }
                    )) ?? stack
                if (startedStack.rowVersion === stack.rowVersion) {
                    const finishedAt = nowIso()
                    yield* store.updateOperation(organizationId, operation.id, {
                        status: 'failed',
                        errorCode: 'stale_row_version',
                        errorMessage:
                            'Stack row version changed before the action started',
                        finishedAt,
                    })
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'Stack row version changed before the action started',
                        })
                    )
                }
                const outcome = yield* (
                    action === 'up'
                        ? adapter.up(startedStack)
                        : action === 'down'
                          ? adapter.down(startedStack)
                          : adapter.redeploy(startedStack)
                ).pipe(Effect.result)
                if (Result.isFailure(outcome)) {
                    const error:
                        | ComposeRuntimeUnavailable
                        | ComposeStackOwnershipConflict = outcome.failure
                    const finishedAt = nowIso()
                    yield* store.updateOperation(organizationId, operation.id, {
                        status: 'refused',
                        errorCode: error.code,
                        errorMessage: error.reason,
                        finishedAt,
                    })
                    const restored =
                        (yield* store.updateStack(
                            organizationId,
                            stackId,
                            startedStack.rowVersion,
                            {
                                status: stack.status,
                                lastError: error.reason,
                                lastOperationId: operation.id,
                                updatedBy: label,
                            }
                        )) ?? startedStack
                    if (error._tag === 'ComposeStackOwnershipConflict') {
                        return yield* Effect.fail(error)
                    }
                    return yield* Effect.fail(
                        composeRuntimeUnavailable({
                            dependency: error.dependency,
                            reason: error.reason,
                            manualPath: error.manualPath,
                        })
                    )
                }
                const result = outcome.success
                const operationStatus =
                    result.status === 'succeeded'
                        ? 'succeeded'
                        : result.status === 'partial'
                          ? 'partial'
                          : 'failed'
                const stackStatus: ComposeStackStatus = nextStatusAfterOutcome(
                    action,
                    result.status,
                    stack.status
                )
                const deployedHash =
                    result.status === 'succeeded' &&
                    (action === 'up' || action === 'redeploy')
                        ? startedStack.composeHash
                        : startedStack.deployedHash
                const finishedAt = nowIso()
                const finalStack =
                    (yield* store.updateStack(
                        organizationId,
                        stackId,
                        startedStack.rowVersion,
                        {
                            status: stackStatus,
                            deployedHash,
                            lastOperationId: operation.id,
                            lastError: result.reason,
                            updatedBy: label,
                        }
                    )) ?? startedStack
                const finalOperation =
                    (yield* store.updateOperation(
                        organizationId,
                        operation.id,
                        {
                            status: operationStatus,
                            serviceResults: result.services,
                            errorCode:
                                operationStatus === 'succeeded'
                                    ? null
                                    : operationStatus === 'partial'
                                      ? 'compose_stack_partial_failure'
                                      : 'compose_stack_operation_failed',
                            errorMessage: result.reason,
                            logExcerpt: result.logExcerpt,
                            finishedAt,
                        }
                    )) ?? operation
                if (operationStatus === 'succeeded') {
                    return { stack: finalStack, operation: finalOperation }
                }
                const split = splitServiceOutcomes(result.services)
                const failures =
                    split.failed.length > 0
                        ? split.failed
                        : [
                              {
                                  service: 'stack',
                                  error: result.reason ?? 'operation failed',
                              },
                          ]
                return yield* Effect.fail(
                    new ComposeStackPartialFailure({
                        code: 'compose_stack_partial_failure',
                        stackId,
                        operationId: operation.id,
                        succeeded: split.succeeded,
                        failed: failures,
                        reason:
                            result.reason ??
                            (operationStatus === 'partial'
                                ? 'Compose stack operation partially failed'
                                : 'Compose stack operation failed'),
                    })
                )
            })
        }

        up(
            stackId: string,
            input: ComposeStackActionBody,
            idempotencyKey?: string | null
        ): Effect.Effect<ComposeStackMutationResult, unknown, Requirements> {
            return this.runLifecycle('up', stackId, input, idempotencyKey)
        }

        down(
            stackId: string,
            input: ComposeStackActionBody,
            idempotencyKey?: string | null
        ): Effect.Effect<ComposeStackMutationResult, unknown, Requirements> {
            return this.runLifecycle('down', stackId, input, idempotencyKey)
        }

        redeploy(
            stackId: string,
            input: ComposeStackActionBody,
            idempotencyKey?: string | null
        ): Effect.Effect<ComposeStackMutationResult, unknown, Requirements> {
            return this.runLifecycle('redeploy', stackId, input, idempotencyKey)
        }

        status(
            stackId: string
        ): Effect.Effect<ComposeStackStatusResult, unknown, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const actor = (yield* CurrentActor) as CurrentActorService
                const organizationId = currentOrganizationIdSafe()
                const store = yield* ComposeStackStore
                const adapter = yield* ComposeStackRuntimePort
                const stack = yield* this.loadStack(
                    store,
                    organizationId,
                    stackId
                )
                yield* this.assertProject(stack.projectId, actor.id, READ_ROLES)
                const inspection = yield* adapter.status(stack)
                return {
                    stack,
                    services: [
                        ...inspection.services,
                    ] as ComposeStackLiveService[],
                    generatedAt: nowIso(),
                }
            })
        }

        logs(
            stackId: string,
            query: ComposeStackLogsQuery
        ): Effect.Effect<ComposeStackLogs, unknown, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const actor = (yield* CurrentActor) as CurrentActorService
                const organizationId = currentOrganizationIdSafe()
                const store = yield* ComposeStackStore
                const adapter = yield* ComposeStackRuntimePort
                const stack = yield* this.loadStack(
                    store,
                    organizationId,
                    stackId
                )
                yield* this.assertProject(stack.projectId, actor.id, READ_ROLES)
                const operation =
                    query.operationId === undefined
                        ? null
                        : yield* store
                              .getOperation(organizationId, query.operationId)
                              .pipe(
                                  Effect.flatMap((found) =>
                                      found === null ||
                                      found.stackId !== stackId
                                          ? Effect.fail(
                                                new RuntimeNotFound({
                                                    reason: `Compose stack operation ${query.operationId} not found`,
                                                })
                                            )
                                          : Effect.succeed(found)
                                  )
                              )
                const live = yield* adapter.logs(stack, {
                    tail: query.tail,
                    service: query.service,
                })
                const entries: {
                    service: string | null
                    line: string
                    timestamp: string | null
                }[] = [...live.lines]
                if (
                    operation !== null &&
                    operation.logExcerpt !== null &&
                    operation.logExcerpt.trim() !== ''
                ) {
                    for (const line of operation.logExcerpt.split('\n')) {
                        if (line.trim() === '') continue
                        entries.push({
                            service: null,
                            line: redactComposeLogLine(line),
                            timestamp: operation.finishedAt,
                        })
                    }
                }
                const bounded = boundLogLines(
                    entries.map((entry) => entry.line),
                    query.tail
                )
                const kept = entries.slice(-bounded.lines.length)
                return {
                    stackId,
                    operationId: query.operationId ?? null,
                    lines: kept.map((entry, index) => ({
                        ...entry,
                        line: bounded.lines[index] ?? entry.line,
                    })),
                    truncated:
                        live.truncated || entries.length > bounded.lines.length,
                    generatedAt: nowIso(),
                }
            })
        }

        operations(
            stackId: string,
            query: ComposeStackOperationListQuery
        ): Effect.Effect<ComposeStackOperationList, unknown, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const actor = (yield* CurrentActor) as CurrentActorService
                const organizationId = currentOrganizationIdSafe()
                const store = yield* ComposeStackStore
                const stack = yield* this.loadStack(
                    store,
                    organizationId,
                    stackId
                )
                yield* this.assertProject(stack.projectId, actor.id, READ_ROLES)
                const items = yield* store.listOperations(
                    organizationId,
                    stackId,
                    query.limit
                )
                return { items, limit: query.limit }
            })
        }

        gitSync(
            stackId: string,
            input: ComposeStackGitSyncBody,
            idempotencyKey?: string | null
        ): Effect.Effect<ComposeStackMutationResult, unknown, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const actor = (yield* CurrentActor) as CurrentActorService
                const organizationId = currentOrganizationIdSafe()
                const store = yield* ComposeStackStore
                const key = normalizeIdempotencyKey(idempotencyKey)
                const stack = yield* this.loadStack(
                    store,
                    organizationId,
                    stackId
                )
                yield* this.assertProject(
                    stack.projectId,
                    actor.id,
                    WRITE_ROLES
                )
                const fingerprint = requestFingerprintOf(
                    'git_sync',
                    stackId,
                    input
                )
                const replay = yield* this.replayOrConflict(
                    store,
                    organizationId,
                    stack,
                    'git_sync',
                    key,
                    fingerprint
                )
                if (replay !== null) return replay
                const active = yield* store.findActiveOperation(
                    organizationId,
                    stackId
                )
                if (active !== null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: activeOperationReason('git_sync'),
                        })
                    )
                }
                const stale = staleRowVersionReason(
                    input.expectedRowVersion,
                    stack.rowVersion
                )
                if (stale !== null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({ reason: stale })
                    )
                }
                const transition = transitionFor(stack.status, 'git_sync')
                if (!transition.ok) {
                    return yield* Effect.fail(
                        new RuntimeConflict({ reason: transition.reason })
                    )
                }
                const provider = stack.sourceProvider
                const reason =
                    stack.sourceKind !== 'git' || provider === null
                        ? 'This stack has no git source provider; paste the compose file or configure a git source.'
                        : `Git sync provider '${provider}' is not available for compose stacks in this runtime; update the file manually.`
                const label = actorLabelOf(actor)
                const operationId = randomUUID()
                const finishedAt = nowIso()
                const operation = yield* store.insertOperation({
                    id: operationId,
                    stackId,
                    organizationId,
                    action: 'git_sync',
                    status: 'refused',
                    idempotencyKey: key,
                    requestFingerprint: fingerprint,
                    actorId: actor.id,
                    actorLabel: label,
                    errorCode: 'compose_stack_git_sync_unsupported',
                    errorMessage: reason,
                    finishedAt,
                })
                yield* store.updateStack(
                    organizationId,
                    stackId,
                    stack.rowVersion,
                    {
                        lastOperationId: operation.id,
                        lastError: reason,
                        updatedBy: label,
                    }
                )
                return yield* Effect.fail(
                    new ComposeStackGitSyncUnsupported({
                        code: 'compose_stack_git_sync_unsupported',
                        provider,
                        manualPath: COMPOSE_GIT_SYNC_MANUAL_PATH,
                        reason: `${reason} ${COMPOSE_GIT_SYNC_MANUAL_PATH}`,
                    })
                )
            })
        }
    }
}

function currentOrganizationIdSafe(): string {
    return currentOrganizationId()
}

function adoptedStatus(
    services: readonly ComposeStackLiveService[]
): ComposeStackStatus {
    if (services.length === 0) return 'stopped'
    const running = services.filter(
        (service) => service.status === 'running'
    ).length
    const failed = services.filter(
        (service) =>
            service.status === 'failed' || service.status === 'degraded'
    ).length
    if (running === services.length) return 'running'
    if (running > 0) return 'degraded'
    if (failed === services.length) return 'failed'
    return 'stopped'
}

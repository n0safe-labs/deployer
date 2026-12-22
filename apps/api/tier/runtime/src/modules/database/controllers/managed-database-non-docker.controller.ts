import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import { standardErrorOptions } from '@deployer/orpc-utils'
import {
    MANAGED_DATABASE_RUNTIME_DEPENDENCY_MISSING_CODE,
    MANAGED_DATABASE_RUNTIME_IDEMPOTENCY_CONFLICT_CODE,
    MANAGED_DATABASE_RUNTIME_REFUSED_CODE,
    MANAGED_DATABASE_RUNTIME_STORE_UNAVAILABLE_CODE,
    managedDatabaseNonDockerDeleteContract,
    managedDatabaseNonDockerProvisionContract,
    managedDatabaseNonDockerReconcileContract,
    managedDatabaseNonDockerResourcesContract,
    managedDatabaseNonDockerStatusContract,
    managedDatabaseNonDockerUpdateContract,
    type ManagedDatabaseRuntimeOperationOutcome,
} from '@deployer/runtime-contracts/modules/database/non-docker-lifecycle'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    ManagedDatabaseNotFoundError,
    ManagedDatabaseRuntimeIdempotencyConflictError,
    ManagedDatabaseRuntimeStoreError,
    ManagedDatabaseRuntimeValidationError,
} from '../services/managed-database-non-docker/managed-database-non-docker.errors'
import { ManagedDatabaseNonDockerSourcePort } from '../services/managed-database-non-docker/managed-database-non-docker.repository'
import { ManagedDatabaseNonDockerLifecycleService } from '../services/managed-database-non-docker/managed-database-non-docker.service'

const READ_ROLES = ['owner', 'maintainer', 'deployer', 'member'] as const
const MANAGE_ROLES = ['owner', 'maintainer'] as const
const PLATFORM_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

type AuthContext = {
    readonly auth: {
        readonly user: { readonly id: string; readonly role?: unknown } | null
    }
}

function callerId(context: AuthContext): string {
    if (context.auth.user === null) {
        throw new ORPCError('UNAUTHORIZED', {
            message: 'Authentication required',
        })
    }
    return context.auth.user.id
}

function isPlatformOperator(context: AuthContext): boolean {
    const role = context.auth.user?.role
    return (
        typeof role === 'string' &&
        (PLATFORM_OPERATOR_ROLES as readonly string[]).includes(role)
    )
}

/** One header across fetch/Express/plain-object spec contexts. */
function headerOf(context: unknown, name: string): string | null {
    if (context === null || typeof context !== 'object') return null
    const request: unknown = Reflect.get(context, 'request')
    const headers: unknown =
        request !== null && typeof request === 'object'
            ? Reflect.get(request, 'headers')
            : Reflect.get(context, 'headers')
    if (headers === null || headers === undefined) return null
    if (typeof (headers as { get?: unknown }).get === 'function') {
        const value = (headers as { get(name: string): string | null }).get(
            name
        )
        return typeof value === 'string' && value.length > 0 ? value : null
    }
    if (typeof headers !== 'object') return null
    const record = headers as Record<string, unknown>
    const matchingKey = Object.keys(record).find(
        (key) => key.toLowerCase() === name.toLowerCase()
    )
    const value = matchingKey === undefined ? undefined : record[matchingKey]
    if (Array.isArray(value)) {
        const first = value.find(
            (entry): entry is string =>
                typeof entry === 'string' && entry.length > 0
        )
        return first ?? null
    }
    return typeof value === 'string' && value.length > 0 ? value : null
}

function resolveIdempotencyKey(
    inputKey: string | undefined,
    context: unknown
): Effect.Effect<string, ORPCError<string, unknown>> {
    const key = inputKey ?? headerOf(context, 'idempotency-key')
    if (key === null || key === undefined || key.length === 0) {
        return Effect.fail(
            new ORPCError(
                'BAD_REQUEST',
                standardErrorOptions(
                    'validation',
                    'idempotencyKey is required in the body or Idempotency-Key header'
                )
            )
        )
    }
    return Effect.succeed(key)
}

function notFound(): ORPCError<string, unknown> {
    return new ORPCError(
        'NOT_FOUND',
        standardErrorOptions(
            'not_found',
            'Managed database was not found in this organization'
        )
    )
}

function forbidden(message: string): ORPCError<string, unknown> {
    return new ORPCError(
        'FORBIDDEN',
        standardErrorOptions('forbidden', message)
    )
}

/**
 * Resolve the managed database inside the active request tenant and prove the
 * caller's project role. The organization comes from the authenticated request
 * tenant context, never from the caller's payload.
 */
function authorizeDatabase(input: {
    readonly managedDatabaseId: string
    readonly context: AuthContext
    readonly roles: readonly ('owner' | 'maintainer' | 'deployer' | 'member')[]
}) {
    return Effect.gen(function* () {
        const userId = callerId(input.context)
        const organizationId = currentOrganizationId()
        const source = yield* ManagedDatabaseNonDockerSourcePort
        const database = yield* source
            .resolve({
                organizationId,
                managedDatabaseId: input.managedDatabaseId,
            })
            .pipe(
                Effect.mapError((error) =>
                    error instanceof ORPCError
                        ? error
                        : new ORPCError(
                              'FAILED_DEPENDENCY',
                              standardErrorOptions(
                                  'dependency_missing',
                                  'Managed database could not be resolved'
                              )
                          )
                )
            )
        if (
            database === null ||
            database.organizationId !== organizationId ||
            database.id !== input.managedDatabaseId
        ) {
            return yield* Effect.fail(notFound())
        }
        const access = yield* ProjectAccessService
        yield* access.assertProjectAccess(database.projectId, userId, [
            ...input.roles,
        ])
        return { organizationId, database }
    })
}

function toOrpcError(error: unknown): unknown {
    if (error instanceof ManagedDatabaseNotFoundError) {
        return new ORPCError(
            'NOT_FOUND',
            standardErrorOptions('not_found', error.message)
        )
    }
    if (error instanceof ManagedDatabaseRuntimeValidationError) {
        return new ORPCError(
            'BAD_REQUEST',
            standardErrorOptions('validation', error.message)
        )
    }
    if (error instanceof ManagedDatabaseRuntimeIdempotencyConflictError) {
        return new ORPCError(
            MANAGED_DATABASE_RUNTIME_IDEMPOTENCY_CONFLICT_CODE,
            {
                message: error.message,
                data: {
                    code: 'idempotency_conflict',
                    message: error.message,
                    reason: error.message,
                    operation: error.operation,
                    idempotencyKey: error.idempotencyKey,
                },
            }
        )
    }
    if (error instanceof ManagedDatabaseRuntimeStoreError) {
        return new ORPCError(MANAGED_DATABASE_RUNTIME_STORE_UNAVAILABLE_CODE, {
            message: error.message,
            data: {
                code: 'store_unavailable',
                message: error.message,
                reason: error.message,
            },
        })
    }
    return new ORPCError('INTERNAL_SERVER_ERROR', {
        message: 'Managed database runtime operation failed',
    })
}

function mapFailures<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error) =>
            error instanceof ORPCError ? error : toOrpcError(error)
        )
    )
}

/** Persisted refusals reach the operator as declared typed refusals. */
function acceptOutcome(
    outcome: ManagedDatabaseRuntimeOperationOutcome
): Effect.Effect<
    ManagedDatabaseRuntimeOperationOutcome,
    ORPCError<string, unknown>
> {
    const operation = outcome.operation
    if (operation.status !== 'refused') return Effect.succeed(outcome)
    const reason =
        operation.error ?? 'Managed database runtime operation was refused'
    if (operation.refusalCode === 'managed_db_runtime_unavailable') {
        return Effect.fail(
            new ORPCError(MANAGED_DATABASE_RUNTIME_DEPENDENCY_MISSING_CODE, {
                message: reason,
                data: {
                    code: 'dependency_missing',
                    message: reason,
                    reason,
                    dependency: operation.dependency ?? 'managed-database',
                    manualPath:
                        operation.manualPath ??
                        'Configure the runtime provider dependency and retry.',
                },
            })
        )
    }
    return Effect.fail(
        new ORPCError(MANAGED_DATABASE_RUNTIME_REFUSED_CODE, {
            message: reason,
            data: {
                code: operation.refusalCode ?? 'refused',
                message: reason,
                reason,
                dependency: operation.dependency,
                manualPath: operation.manualPath,
            },
        })
    )
}

type OperationKind = 'provision' | 'update' | 'delete' | 'reconcile' | 'status'

function runLifecycle(input: {
    readonly kind: OperationKind
    readonly managedDatabaseId: string
    readonly provider: string
    readonly clusterId?: string | undefined
    readonly namespace?: string | undefined
    readonly idempotencyKey: string
    readonly context: AuthContext
    readonly roles: readonly ('owner' | 'maintainer' | 'deployer' | 'member')[]
}) {
    return Effect.gen(function* () {
        const { organizationId } = yield* authorizeDatabase({
            managedDatabaseId: input.managedDatabaseId,
            context: input.context,
            roles: input.roles,
        })
        const lifecycle = yield* ManagedDatabaseNonDockerLifecycleService
        const request = {
            organizationId,
            managedDatabaseId: input.managedDatabaseId,
            provider: input.provider,
            idempotencyKey: input.idempotencyKey,
            ...(input.clusterId === undefined
                ? {}
                : { clusterId: input.clusterId }),
            ...(input.namespace === undefined
                ? {}
                : { namespace: input.namespace }),
        }
        const effect =
            input.kind === 'provision'
                ? lifecycle.provision(request)
                : input.kind === 'update'
                  ? lifecycle.update(request)
                  : input.kind === 'delete'
                    ? lifecycle.delete(request)
                    : input.kind === 'reconcile'
                      ? lifecycle.reconcile(request)
                      : lifecycle.status(request)
        const outcome = yield* mapFailures(effect)
        return yield* acceptOutcome(outcome)
    })
}

const ACCESS_REASON =
    'the non-Docker managed database handler resolves the database inside the active request tenant and asserts the caller project role before reading or changing runtime resources'

/**
 * Operator surface for the non-Docker (Kubernetes/Nomad) managed database
 * lifecycle. Project membership/management is proved beside the data through
 * ProjectAccessService, and the organization is read from the active request
 * tenant context — caller-supplied tenant ids are rejected by strict schemas.
 */
@Controller()
export class ManagedDatabaseNonDockerController {
    @Implement(managedDatabaseNonDockerProvisionContract)
    provision() {
        return procedure(managedDatabaseNonDockerProvisionContract)
            .use(requireAuth())
            .use(accessDeferred(ACCESS_REASON))
            .effect(function* ({ input, context }) {
                const idempotencyKey = yield* resolveIdempotencyKey(
                    input.body.idempotencyKey,
                    context
                )
                return yield* runLifecycle({
                    kind: 'provision',
                    managedDatabaseId: input.params.id,
                    provider: input.body.provider,
                    clusterId: input.body.clusterId,
                    namespace: input.body.namespace,
                    idempotencyKey,
                    context,
                    roles: MANAGE_ROLES,
                })
            })
    }

    @Implement(managedDatabaseNonDockerUpdateContract)
    update() {
        return procedure(managedDatabaseNonDockerUpdateContract)
            .use(requireAuth())
            .use(accessDeferred(ACCESS_REASON))
            .effect(function* ({ input, context }) {
                const idempotencyKey = yield* resolveIdempotencyKey(
                    input.body.idempotencyKey,
                    context
                )
                return yield* runLifecycle({
                    kind: 'update',
                    managedDatabaseId: input.params.id,
                    provider: input.body.provider,
                    clusterId: input.body.clusterId,
                    namespace: input.body.namespace,
                    idempotencyKey,
                    context,
                    roles: MANAGE_ROLES,
                })
            })
    }

    @Implement(managedDatabaseNonDockerDeleteContract)
    nonDockerDelete() {
        return procedure(managedDatabaseNonDockerDeleteContract)
            .use(requireAuth())
            .use(accessDeferred(ACCESS_REASON))
            .effect(function* ({ input, context }) {
                const idempotencyKey = yield* resolveIdempotencyKey(
                    input.body.idempotencyKey,
                    context
                )
                return yield* runLifecycle({
                    kind: 'delete',
                    managedDatabaseId: input.params.id,
                    provider: input.body.provider,
                    clusterId: input.body.clusterId,
                    namespace: input.body.namespace,
                    idempotencyKey,
                    context,
                    roles: MANAGE_ROLES,
                })
            })
    }

    @Implement(managedDatabaseNonDockerReconcileContract)
    reconcile() {
        return procedure(managedDatabaseNonDockerReconcileContract)
            .use(requireAuth())
            .use(accessDeferred(ACCESS_REASON))
            .effect(function* ({ input, context }) {
                const idempotencyKey = yield* resolveIdempotencyKey(
                    input.body.idempotencyKey,
                    context
                )
                return yield* runLifecycle({
                    kind: 'reconcile',
                    managedDatabaseId: input.params.id,
                    provider: input.body.provider,
                    clusterId: input.body.clusterId,
                    namespace: input.body.namespace,
                    idempotencyKey,
                    context,
                    roles: MANAGE_ROLES,
                })
            })
    }

    @Implement(managedDatabaseNonDockerStatusContract)
    status() {
        return procedure(managedDatabaseNonDockerStatusContract)
            .use(requireAuth())
            .use(accessDeferred(ACCESS_REASON))
            .effect(function* ({ input, context }) {
                const idempotencyKey = yield* resolveIdempotencyKey(
                    input.query.idempotencyKey,
                    context
                )
                return yield* runLifecycle({
                    kind: 'status',
                    managedDatabaseId: input.params.id,
                    provider: input.query.provider,
                    clusterId: input.query.clusterId,
                    namespace: input.query.namespace,
                    idempotencyKey,
                    context,
                    roles: READ_ROLES,
                })
            })
    }

    @Implement(managedDatabaseNonDockerResourcesContract)
    nonDockerResources() {
        return procedure(managedDatabaseNonDockerResourcesContract)
            .use(requireAuth())
            .use(accessDeferred(ACCESS_REASON))
            .effect(function* ({ input, context }) {
                const organizationId = currentOrganizationId()
                if (input.query.managedDatabaseId === undefined) {
                    if (!isPlatformOperator(context)) {
                        return yield* Effect.fail(
                            forbidden(
                                'Name a database, or ask an operator: this list is not tenant-wide'
                            )
                        )
                    }
                } else {
                    yield* authorizeDatabase({
                        managedDatabaseId: input.query.managedDatabaseId,
                        context,
                        roles: READ_ROLES,
                    })
                }
                const lifecycle =
                    yield* ManagedDatabaseNonDockerLifecycleService
                const resources = yield* mapFailures(
                    lifecycle.getResources({
                        organizationId,
                        ...(input.query.managedDatabaseId === undefined
                            ? {}
                            : {
                                  managedDatabaseId:
                                      input.query.managedDatabaseId,
                              }),
                    })
                )
                return { data: resources }
            })
    }
}

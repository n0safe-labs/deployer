import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import { composeStacksContract } from '@deployer/runtime-contracts/modules/docker/stacks/contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import {
    ComposeStackGitSyncUnsupported,
    ComposeStackIdempotencyConflict,
    ComposeStackOwnershipConflict,
    ComposeStackPartialFailure,
    isComposeStackDomainError,
    type ComposeRuntimeUnavailable,
} from './compose-stack.errors'
import { ComposeStackService } from './compose-stack.service'

const READ_REASON =
    'the compose stack service proves project membership on the target stack before returning it'
const WRITE_REASON =
    'the compose stack service proves owner/maintainer/deployer project access before mutating a stack'

function toOrpcError(
    error:
        | ComposeRuntimeUnavailable
        | ComposeStackPartialFailure
        | ComposeStackOwnershipConflict
        | ComposeStackGitSyncUnsupported
        | ComposeStackIdempotencyConflict
): ORPCError<string, unknown> {
    switch (error._tag) {
        case 'ComposeRuntimeUnavailable':
            return new ORPCError('COMPOSE_RUNTIME_UNAVAILABLE', {
                message: error.reason,
                data: {
                    code: error.code,
                    message: error.reason,
                    dependency: error.dependency,
                    manualPath: error.manualPath,
                },
            })
        case 'ComposeStackPartialFailure':
            return new ORPCError('COMPOSE_STACK_PARTIAL_FAILURE', {
                message: error.reason,
                data: {
                    code: error.code,
                    message: error.reason,
                    stackId: error.stackId,
                    operationId: error.operationId,
                    succeeded: [...error.succeeded],
                    failed: error.failed.map((entry) => ({ ...entry })),
                    reason: error.reason,
                },
            })
        case 'ComposeStackOwnershipConflict':
            return new ORPCError('COMPOSE_STACK_OWNERSHIP_CONFLICT', {
                message: error.reason,
                data: {
                    code: error.code,
                    message: error.reason,
                    resource: error.resource,
                    owner: error.owner,
                },
            })
        case 'ComposeStackGitSyncUnsupported':
            return new ORPCError('COMPOSE_STACK_GIT_SYNC_UNSUPPORTED', {
                message: error.reason,
                data: {
                    code: error.code,
                    message: error.reason,
                    provider: error.provider,
                    manualPath: error.manualPath,
                },
            })
        case 'ComposeStackIdempotencyConflict':
            return new ORPCError('COMPOSE_STACK_IDEMPOTENCY_CONFLICT', {
                message: error.reason,
                data: {
                    code: error.code,
                    message: error.reason,
                    action: error.action,
                    existingAction: error.existingAction,
                },
            })
    }
}

/** Translate the feature's custom refusals to their declared ORPC errors; let standard domain errors map by kind. */
function mapComposeStackFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error) =>
            isComposeStackDomainError(error) ? toOrpcError(error) : error
        )
    )
}

/** One header across fetch/Express/plain-object spec contexts. */
function idempotencyKeyOf(
    context: unknown,
    inputHeaders?: { readonly 'idempotency-key'?: string | undefined }
): string | null {
    const fromInput = inputHeaders?.['idempotency-key']
    if (typeof fromInput === 'string' && fromInput.trim() !== '') {
        return fromInput
    }
    const request =
        context !== null && typeof context === 'object'
            ? (context as { request?: { headers?: unknown } }).request
            : undefined
    const headers = request?.headers
    if (headers instanceof Headers) return headers.get('idempotency-key')
    if (headers === null || typeof headers !== 'object') return null
    const record = headers as Record<string, unknown>
    const value =
        record['idempotency-key'] ??
        record['Idempotency-Key'] ??
        record.idempotencyKey
    if (typeof value === 'string') return value === '' ? null : value
    if (Array.isArray(value)) {
        const first = value.find(
            (entry): entry is string =>
                typeof entry === 'string' && entry !== ''
        )
        return first ?? null
    }
    return null
}

@Controller()
export class ComposeStackController {
    @Implement(composeStacksContract.list)
    list() {
        return procedure(composeStacksContract.list)
            .use(requireAuth())
            .use(accessDeferred(READ_REASON))
            .effect(function* ({ input }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(stacks.list(input.query))
            })
    }

    @Implement(composeStacksContract.get)
    get() {
        return procedure(composeStacksContract.get)
            .use(requireAuth())
            .use(accessDeferred(READ_REASON))
            .effect(function* ({ input }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(
                    stacks.get(input.params.stackId)
                )
            })
    }

    @Implement(composeStacksContract.create)
    create() {
        return procedure(composeStacksContract.create)
            .use(requireAuth())
            .use(accessDeferred(WRITE_REASON))
            .effect(function* ({ input, context }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(
                    stacks.create(
                        input.body,
                        idempotencyKeyOf(context, input.headers)
                    )
                )
            })
    }

    @Implement(composeStacksContract.adopt)
    adopt() {
        return procedure(composeStacksContract.adopt)
            .use(requireAuth())
            .use(accessDeferred(WRITE_REASON))
            .effect(function* ({ input, context }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(
                    stacks.adopt(
                        input.body,
                        idempotencyKeyOf(context, input.headers)
                    )
                )
            })
    }

    @Implement(composeStacksContract.update)
    update() {
        return procedure(composeStacksContract.update)
            .use(requireAuth())
            .use(accessDeferred(WRITE_REASON))
            .effect(function* ({ input, context }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(
                    stacks.update(
                        input.params.stackId,
                        input.body,
                        idempotencyKeyOf(context, input.headers)
                    )
                )
            })
    }

    @Implement(composeStacksContract.up)
    up() {
        return procedure(composeStacksContract.up)
            .use(requireAuth())
            .use(accessDeferred(WRITE_REASON))
            .effect(function* ({ input, context }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(
                    stacks.up(
                        input.params.stackId,
                        input.body,
                        idempotencyKeyOf(context, input.headers)
                    )
                )
            })
    }

    @Implement(composeStacksContract.down)
    down() {
        return procedure(composeStacksContract.down)
            .use(requireAuth())
            .use(accessDeferred(WRITE_REASON))
            .effect(function* ({ input, context }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(
                    stacks.down(
                        input.params.stackId,
                        input.body,
                        idempotencyKeyOf(context, input.headers)
                    )
                )
            })
    }

    @Implement(composeStacksContract.redeploy)
    redeploy() {
        return procedure(composeStacksContract.redeploy)
            .use(requireAuth())
            .use(accessDeferred(WRITE_REASON))
            .effect(function* ({ input, context }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(
                    stacks.redeploy(
                        input.params.stackId,
                        input.body,
                        idempotencyKeyOf(context, input.headers)
                    )
                )
            })
    }

    @Implement(composeStacksContract.status)
    status() {
        return procedure(composeStacksContract.status)
            .use(requireAuth())
            .use(accessDeferred(READ_REASON))
            .effect(function* ({ input }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(
                    stacks.status(input.params.stackId)
                )
            })
    }

    @Implement(composeStacksContract.logs)
    logs() {
        return procedure(composeStacksContract.logs)
            .use(requireAuth())
            .use(accessDeferred(READ_REASON))
            .effect(function* ({ input }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(
                    stacks.logs(input.params.stackId, input.query)
                )
            })
    }

    @Implement(composeStacksContract.operations)
    operations() {
        return procedure(composeStacksContract.operations)
            .use(requireAuth())
            .use(accessDeferred(READ_REASON))
            .effect(function* ({ input }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(
                    stacks.operations(input.params.stackId, input.query)
                )
            })
    }

    @Implement(composeStacksContract.gitSync)
    gitSync() {
        return procedure(composeStacksContract.gitSync)
            .use(requireAuth())
            .use(accessDeferred(WRITE_REASON))
            .effect(function* ({ input, context }) {
                const stacks = yield* ComposeStackService
                return yield* mapComposeStackFailure(
                    stacks.gitSync(
                        input.params.stackId,
                        input.body,
                        idempotencyKeyOf(context, input.headers)
                    )
                )
            })
    }
}

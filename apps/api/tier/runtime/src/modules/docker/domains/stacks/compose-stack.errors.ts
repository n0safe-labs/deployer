import { domainError } from '@n0safe-labs/effect-core'

/** The compose engine/runner dependency is not reachable in this process. */
export class ComposeRuntimeUnavailable extends domainError(
    'ComposeRuntimeUnavailable',
    'dependency_missing'
)<{
    readonly code: 'compose_runtime_unavailable'
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** Durable op written before a partial/all-service failure; rows describe what ran. */
export class ComposeStackPartialFailure extends domainError(
    'ComposeStackPartialFailure',
    'bad_gateway'
)<{
    readonly code: 'compose_stack_partial_failure'
    readonly stackId: string
    readonly operationId: string
    readonly succeeded: readonly string[]
    readonly failed: readonly {
        readonly service: string
        readonly error: string
    }[]
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** A resource name/label is already owned by another stack or deployment. */
export class ComposeStackOwnershipConflict extends domainError(
    'ComposeStackOwnershipConflict',
    'conflict'
)<{
    readonly code: 'compose_stack_ownership_conflict'
    readonly resource: string
    readonly owner: string
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The configured source provider cannot sync a compose file; paste is the manual path. */
export class ComposeStackGitSyncUnsupported extends domainError(
    'ComposeStackGitSyncUnsupported',
    'validation'
)<{
    readonly code: 'compose_stack_git_sync_unsupported'
    readonly provider: string | null
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** Same stack + idempotency key used for a different action. */
export class ComposeStackIdempotencyConflict extends domainError(
    'ComposeStackIdempotencyConflict',
    'conflict'
)<{
    readonly code: 'compose_stack_idempotency_conflict'
    readonly action: string
    readonly existingAction: string
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export type ComposeStackDomainError =
    | ComposeRuntimeUnavailable
    | ComposeStackPartialFailure
    | ComposeStackOwnershipConflict
    | ComposeStackGitSyncUnsupported
    | ComposeStackIdempotencyConflict

export function isComposeStackDomainError(
    error: unknown
): error is ComposeStackDomainError {
    if (typeof error !== 'object' || error === null) return false
    const tag = (error as { _tag?: unknown })._tag
    return (
        tag === 'ComposeRuntimeUnavailable' ||
        tag === 'ComposeStackPartialFailure' ||
        tag === 'ComposeStackOwnershipConflict' ||
        tag === 'ComposeStackGitSyncUnsupported' ||
        tag === 'ComposeStackIdempotencyConflict'
    )
}

export const COMPOSE_RUNTIME_MANUAL_PATH =
    'Install/start the Docker engine and wire the compose runtime runner, or run `docker compose -f <composePath> up -d` manually on the node.'
export const COMPOSE_GIT_SYNC_MANUAL_PATH =
    'Manual path: paste the updated compose file from the git checkout in the stack page (or edit it by hand) and run redeploy.'

export function composeRuntimeUnavailable(input: {
    readonly dependency: string
    readonly reason: string
    readonly manualPath?: string
}): ComposeRuntimeUnavailable {
    return new ComposeRuntimeUnavailable({
        code: 'compose_runtime_unavailable',
        dependency: input.dependency,
        manualPath: input.manualPath ?? COMPOSE_RUNTIME_MANUAL_PATH,
        reason: input.reason,
    })
}

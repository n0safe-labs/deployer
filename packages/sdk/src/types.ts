import type {
    ReleaseDetail as ContractReleaseDetail,
    ReleaseLogs,
    ReleaseStarted as ContractReleaseStarted,
    ReleaseTriggerResult as ContractReleaseTriggerResult,
    ServiceObservabilityLogLine,
    ServiceObservabilityMetricSample,
} from '@deployer/bff-contracts'
import type { BffContract } from '@deployer/bff-contracts'

import type { ContractRouterClient } from '@orpc/contract'

/**
 * The contract-derived client surface.
 *
 * This is the whole point of the SDK: every namespace and procedure below comes
 * from `bffContract`, so a contract change is a compile error here rather than a
 * hand-maintained duplicate that silently drifts.
 */
export type DeployerApi = ContractRouterClient<BffContract>

/** A procedure: an oRPC client is callable and returns a promise-like result. */
export type Procedure = (...args: never[]) => PromiseLike<unknown>

/** The resolved (non-streaming) output of a procedure. */
export type ProcedureOutput<TProcedure> = TProcedure extends (
    ...args: never[]
) => PromiseLike<infer TResult>
    ? TResult
    : never

/**
 * One line of a release's live log.
 *
 * `ReleaseLogs` is the contract's own type for the paginated read; its `lines`
 * element is the exact row the SSE stream emits. Deriving it this way means the
 * SDK never re-declares a log-line field.
 */
export type ReleaseLogLine = ReleaseLogs['lines'][number]

/** One line of a service's live container log. */
export type ServiceLogLine = ServiceObservabilityLogLine

/** One live container metric sample. */
export type ServiceMetricSample = ServiceObservabilityMetricSample

/** One release's screen-shaped detail row. */
export type ReleaseDetail = ContractReleaseDetail

/** The release lifecycle states the contract declares. */
export type ReleaseStatus = ReleaseDetail['status']

/** The answer `releases.trigger` returns: the new release's id and first status. */
export type ReleaseTriggerResult = ContractReleaseTriggerResult

/** The answer retry/rollback/promote/restart return: the new release's id. */
export type ReleaseStarted = ContractReleaseStarted

/** Anything that identifies a release a long-running caller may wait on. */
export type ReleaseHandle =
    | string
    | Pick<ReleaseTriggerResult, 'releaseId'>
    | Pick<ReleaseStarted, 'id'>

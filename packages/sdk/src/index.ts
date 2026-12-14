/**
 * `@deployer/sdk` — the typed client for the public Deployer BFF contract.
 *
 * ```ts
 * import { DeployerClient } from '@deployer/sdk'
 *
 * const deployer = new DeployerClient({
 *   baseUrl: 'https://deployer.example.com',
 *   token: process.env.DEPLOYER_TOKEN!,
 * })
 *
 * const { items } = await deployer.projects.list({ query: { limit: 20 } })
 * ```
 *
 * Every namespace below comes from `bffContract`; the SDK adds only the
 * transport (auth, base URL, deadline, error normalization) and the helpers
 * for pagination, long-running releases and resumable SSE streams.
 */

export {
    DeployerClient,
    createDeployerClient,
    DEFAULT_TIMEOUT_MS,
    type DeployerClientOptions,
} from './client/client'
export {
    DeployerAbortError,
    DeployerError,
    DeployerHttpError,
    DeployerInvalidResponseError,
    DeployerNetworkError,
    DeployerStreamError,
    DeployerTimeoutError,
    isDeployerError,
    type DeployerErrorBody,
    type DeployerErrorKind,
} from './transport/errors'
export {
    API_KEY_PREFIX,
    normalizeBaseUrl,
    type FetchLike,
} from './transport/http'
export {
    paginateCursor,
    paginateOffset,
    iterateCursor,
    iterateOffset,
    collectCursor,
    collectOffset,
    type CursorPaginationOptions,
    type OffsetPaginationOptions,
    type PageLike,
    type PaginationHelpers,
} from './pagination/pagination'
export {
    DEFAULT_SETTLED_RELEASE_STATUSES,
    releaseIdOf,
    waitFor,
    waitForRelease,
    type ReadRelease,
    type WaitForOptions,
    type WaitForReleaseOptions,
} from './transport/wait'
export {
    createDeployerStreams,
    type DeployerStreams,
    type ReleaseLogsStreamOptions,
    type ServiceLogsStreamOptions,
    type ServiceMetricsStreamOptions,
    type StreamCommonOptions,
    type StreamEvent,
} from './streams'
export { parseSse, type SseEvent } from './transport/sse'
export type {
    DeployerApi,
    Procedure,
    ProcedureOutput,
    ReleaseDetail,
    ReleaseHandle,
    ReleaseLogLine,
    ReleaseStarted,
    ReleaseStatus,
    ReleaseTriggerResult,
    ServiceLogLine,
    ServiceMetricSample,
} from './types/types'

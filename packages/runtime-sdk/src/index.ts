// Public surface of `@deployer/runtime-sdk`.
//
// The SDK is a typed client for the Runtime API served by the local node
// agent. It is not the BFF client (`@deployer/sdk`) and it does not speak a
// second protocol: it uses oRPC's `OpenAPILink` over a Unix socket.
export {
    RuntimeClient,
    type RuntimeContractClient,
    type RuntimeDiscoveryApi,
    type RuntimeDiscoveryListInput,
    type RuntimeDiscoveryListOutput,
    type RuntimeDiscoveryResolveInput,
    type RuntimeDiscoveryResolveOutput,
    type RuntimeInfo,
    type RuntimeLogStreamInput,
    type RuntimeLogStreamQuery,
    type RuntimeLogsApi,
    type RuntimeLogsQueryInput,
    type RuntimeLogsQueryOutput,
    type RuntimeMetaApi,
    type RuntimeWhoami,
} from './client'
export * from './errors'
export * from './options'
export * from './helpers/pagination'
export * from './helpers/idempotency'
export * from './helpers/deadline'
export * from './helpers/retry'
export {
    SseParser,
    parseSse,
    type SseMessage,
    type SseParserOptions,
} from './transport/sse'
export {
    unixSocketFetch,
    type UnixSocketFetch,
    type UnixSocketFetchOptions,
} from './transport/unix-fetch'
export type { RuntimeLogLine } from '@deployer/runtime-app-contracts'
export type { FetchLike } from './fetch'

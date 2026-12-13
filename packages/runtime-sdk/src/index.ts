// Public surface of `@deployer/runtime-sdk`.
//
// The SDK is a typed client for the Runtime API served by the local node
// agent. It is not the BFF client (`@deployer/sdk`) and it does not speak a
// second protocol: it uses oRPC's `OpenAPILink` over a Unix socket.
export {
    RuntimeClient,
    type RuntimeContractClient,
    type RuntimeInfo,
    type RuntimeWhoami,
} from './client'
export * from './errors'
export * from './options'
export {
    unixSocketFetch,
    type UnixSocketFetch,
    type UnixSocketFetchOptions,
} from './transport/unix-fetch'
export type { FetchLike } from './fetch'

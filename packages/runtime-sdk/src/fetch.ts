/**
 * The one `fetch` shape the SDK needs.
 *
 * The shape itself is the shared `FetchLikeCall` from
 * `@deployer/orpc-utils/client`; this alias keeps the SDK's public name (and
 * its exact narrow `(url, init)` signature) unchanged. It remains type-only:
 * `options.ts` and the Unix-socket transport both refer to `FetchLike`, and a
 * runtime import in either direction would make that a cycle. oRPC calls a
 * custom fetch as `(url, init, options, path)`; a function declared with two
 * parameters is assignable to that, so the extra arguments are simply ignored.
 */
import type { FetchLikeCall } from '@deployer/orpc-utils/client/fetch-with-timeout'

export type FetchLike = FetchLikeCall

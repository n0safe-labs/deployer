import { Context, type Effect } from 'effect'

import type { UnixAuthError } from './auth.errors'
import type { IncomingHttpHeaders } from 'node:http'

/**
 * Everything a provider may read from one request: the parsed bearer token, the
 * raw headers, and the request's abort signal.
 */
export type UnixAuthInput = {
    /** `undefined` when no well-formed `Authorization: Bearer` header arrived. */
    readonly token: string | undefined
    readonly headers: IncomingHttpHeaders
    readonly signal: AbortSignal
}

/**
 * The caller a provider vouched for.
 *
 * The transport trusts these fields: a provider that cannot verify one must
 * reject rather than guess.
 */
export type WorkloadPrincipal = {
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    readonly organizationId?: string
    readonly environmentId?: string
    readonly node: string
    readonly scopes: readonly string[]
    /** Epoch milliseconds. The transport does not enforce it; the provider does. */
    readonly expiresAt: number
}

/** What yielding the `UnixAuthProvider` tag hands a caller. */
export type UnixAuthProviderShape = {
    readonly verify: (
        input: UnixAuthInput
    ) => Effect.Effect<WorkloadPrincipal, UnixAuthError>
}

/**
 * The service that verifies one request's bearer token.
 *
 * This tag only declares the auth service; apps provide implementations. An
 * app can yield this tag inside its `verify` method and provide its
 * implementation via a `Layer`. There is no default implementation and no
 * allow-all fallback in this package: a transport wired without a real
 * verifier refuses every request at boot or at the bridge, never silently
 * accepts one.
 *
 * Fail a request's verification with a `UnixAuthError` (401/403); anything
 * else is treated as an internal failure (500) and never echoed to the
 * caller. `token` is `undefined` when the request carried no well-formed
 * `Authorization: Bearer` header; a provider may still reject on headers
 * alone (mutual identity, `x-workload-id`, ...).
 */
export class UnixAuthProvider extends Context.Service<
    UnixAuthProvider,
    UnixAuthProviderShape
>()('unix/AuthProvider') {}

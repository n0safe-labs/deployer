import type { Effect } from 'effect'

import type { WorkloadPrincipal } from '../auth/unix-auth.provider'

/**
 * What the optional policy/authorizer port sees after auth and context, before
 * rate limiting, auditing and the handler. It carries only the verified
 * principal and route metadata — never headers, token, body or query.
 */
export type UnixPolicyInput = {
    readonly workload: WorkloadPrincipal
    readonly method: string
    readonly pathname: string
    readonly procedure: string
    readonly mutation: boolean
    readonly requestId: string
}

export type UnixPolicyAllowed = {
    readonly allowed: true
    /** Action label recorded in the audit entry; defaults to the procedure label. */
    readonly action?: string
    /** Required scope recorded in the audit entry when the policy names one. */
    readonly scope?: string | null
    /** Marks the request for the stream quota class instead of concurrency. */
    readonly stream?: boolean
}

export type UnixPolicyDenied = {
    readonly allowed: false
    /**
     * `shadow` logs the denial and lets the request continue (log-only rollout);
     * `enforce` (the default) answers 403 `FORBIDDEN` and never calls the
     * handler.
     */
    readonly mode?: 'enforce' | 'shadow'
    readonly action?: string
    readonly scope?: string | null
    readonly stream?: boolean
}

export type UnixPolicyDecision = UnixPolicyAllowed | UnixPolicyDenied

/** Optional app-door authorization port. Omitted, existing behaviour is unchanged. */
export type UnixPolicyShape = {
    readonly authorize: (
        input: UnixPolicyInput
    ) => Effect.Effect<UnixPolicyDecision>
}

import {
    effectMiddleware,
    Forbidden,
    Unauthenticated,
} from '@deployer/nest-effect'

import { PurposeSecrets } from '../node-state/purpose-secrets'

import { WorkloadTokenVerifier } from './workload-token-verifier'

import type { WorkloadPrincipal, WorkloadScope } from './workload-principal'

const BEARER_PATTERN = /^Bearer +(\S+)$/i

const readAuthorization = (headers: unknown): string | null => {
    if (headers instanceof Headers) return headers.get('authorization')
    if (headers === null || typeof headers !== 'object') return null
    for (const [name, value] of Object.entries(headers)) {
        if (name.toLowerCase() !== 'authorization') continue
        if (typeof value === 'string') return value
        if (Array.isArray(value)) {
            const first = value.find(
                (item): item is string => typeof item === 'string'
            )
            return first ?? null
        }
        return null
    }
    return null
}

const readBearerToken = (context: unknown): string | null => {
    if (context === null || typeof context !== 'object') return null
    const request: unknown = Reflect.get(context, 'request')
    const requestHeaders: unknown =
        request !== null && typeof request === 'object'
            ? Reflect.get(request, 'headers')
            : undefined
    const headers: unknown =
        requestHeaders !== undefined
            ? requestHeaders
            : Reflect.get(context, 'headers')
    const authorization = readAuthorization(headers)
    if (authorization === null) return null
    return BEARER_PATTERN.exec(authorization.trim())?.[1] ?? null
}

/**
 * Require a verified workload bearer token carrying `scope`. Fails closed with
 * `Unauthenticated` for a missing/malformed/invalid token, `Forbidden` when a
 * valid token lacks the scope, and `WorkloadSecretUnavailable` when no workload
 * verification secret is configured. On success narrows `context.workload`.
 */
export function requireWorkloadScope(scope: WorkloadScope) {
    return effectMiddleware<
        PurposeSecrets,
        { readonly workload: WorkloadPrincipal }
    >(function* ({ context, next }) {
        const token = readBearerToken(context)
        if (token === null) {
            return yield* new Unauthenticated({
                reason: 'A valid workload bearer token is required.',
            })
        }
        const verifier = new WorkloadTokenVerifier.live()
        const principal = yield* verifier.verify(token)
        if (!principal.scopes.includes(scope)) {
            return yield* new Forbidden({
                reason: `Workload token is missing required scope: ${scope}`,
            })
        }
        return yield* next({ context: { workload: principal } })
    })
}

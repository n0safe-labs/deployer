/**
 * Platform ORPC middlewares.
 *
 * - `requireAppInstance(appInstances)` — verifies the X-App-Instance-Token
 *   header against the app_instances store and narrows the context with the
 *   instance identity. An Effect that asks the
 *   `AppInstanceService` (a service, so it is a requirement of the procedure, not a constructor argument): it is the ONLY place
 *   that resolves the token, so after it runs `context.appInstance` is guaranteed non-null — handlers never check for absence.
 *
 * The generic sliding-window `rateLimit(options)` middleware lives in `@deployer/rate-limit`.
 */

import {
    effectMiddleware,
    Forbidden,
    Unauthenticated,
} from '@deployer/nest-effect'
import { readHeader, type RequestContext } from '@deployer/rate-limit'
import type { AppInstanceTokenClaims } from '@deployer/schema/global/platform/app-instance'
import {
    APP_INSTANCE_HEARTBEAT_SCOPE,
    AppInstanceService,
} from '@deployer/shared/core/modules/platform-ingress/services/app-instance.service'

/** Context extension produced by `requireAppInstance()`. */
export type AppInstanceContext = {
    appInstance: {
        id: string
        label: string
        kind: 'managed' | 'external'
        status: 'active' | 'stale' | 'revoked'
        expiresAt: Date
        tokenGeneration: number
        claims: AppInstanceTokenClaims
    }
}

export type RequireAppInstanceOptions = {
    /** The claim scope the procedure requires; defaults to `app-instance:heartbeat`. */
    readonly requiredScope?: string
    /** Allow a stale instance through so the heartbeat route can reactivate it. */
    readonly allowStale?: boolean
    readonly now?: Date
}

/**
 * Verifies the X-App-Instance-Token header against the app-instance store with detailed typed reasons and narrows the
 * context with the instance identity, expiry, generation and claims. A missing, unknown, revoked/expired/stale token
 * is 401 Unauthenticated; malformed claims or a missing required scope is 403 Forbidden. After this middleware runs,
 * `context.appInstance` is guaranteed present, so handlers never null-check it.
 */
export function requireAppInstance(options: RequireAppInstanceOptions = {}) {
    const requiredScope = options.requiredScope ?? APP_INSTANCE_HEARTBEAT_SCOPE
    return effectMiddleware<
        AppInstanceService,
        AppInstanceContext,
        unknown,
        RequestContext
    >(function* ({ context, next }) {
        const rawToken = readHeader(context.request, 'x-app-instance-token')

        // The two failures mean different things (a client that forgot the header versus a token that no longer resolves),
        // and a single message makes the first indistinguishable from a revoked instance in a log or an e2e run.
        if (rawToken === null || rawToken.length === 0) {
            return yield* new Unauthenticated({
                reason: 'Missing X-App-Instance-Token header',
            })
        }
        const appInstances = yield* AppInstanceService
        const result = yield* appInstances.verifyToken(rawToken, {
            requiredScope,
            ...(options.allowStale === undefined
                ? {}
                : { allowStale: options.allowStale }),
            ...(options.now === undefined ? {} : { now: options.now }),
        })
        if (!result.ok) {
            if (
                result.reason === 'invalid_claims' ||
                result.reason === 'scope_missing'
            ) {
                return yield* new Forbidden({
                    reason: `X-App-Instance-Token ${result.reason}`,
                })
            }
            return yield* new Unauthenticated({
                reason: `Invalid X-App-Instance-Token: ${result.reason}`,
            })
        }
        const instance = result.instance
        return yield* next({
            context: {
                appInstance: {
                    id: instance.id,
                    label: instance.label,
                    kind: instance.kind,
                    status: instance.status,
                    expiresAt: instance.expiresAt,
                    tokenGeneration: instance.tokenGeneration,
                    claims: result.claims,
                },
            },
        })
    })
}

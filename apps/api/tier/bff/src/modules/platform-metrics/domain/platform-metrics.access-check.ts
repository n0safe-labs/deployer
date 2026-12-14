import { Effect } from 'effect'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import type { AccessPolicy } from '@deployer/nest-effect'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'

import { PlatformAnalytics } from './platform-metrics.access'

export type PlatformMetricsAccess = 'ok' | 'unauthenticated' | 'forbidden'

/**
 * The `/metrics` gate: a real session or API key, and `analytics:read`.
 *
 * ── WHY A SESSION/KEY AND NOT THE INGRESS TOKEN ─────────────────────────────
 * The snapshot fans out to the services as the caller (`serviceAuthHeaders`).
 * The derived ingress token identifies Traefik, not a person or a key: a scrape
 * presenting only that token has no actor, so every service leg would be
 * anonymous. A machine scrape therefore uses an API key, the platform's
 * existing token convention for machines; a person may use a session cookie.
 * Both resolve through the same `SessionResolver` and the same capability gate
 * the oRPC procedures use.
 *
 * The refusal is a decision, not an error: the controller maps `unauthenticated`
 * to 401 and `forbidden` to 403, so a scraper records an auth failure instead of
 * a gap.
 */
export function authorizePlatformMetrics(
    headers: Headers
): Effect.Effect<PlatformMetricsAccess, never, SessionResolver | AccessPolicy> {
    return Effect.gen(function* () {
        const sessions = yield* SessionResolver
        const session = yield* sessions
            .resolve(headers)
            .pipe(Effect.catchCause(() => Effect.succeed(null)))
        if (session === null) return 'unauthenticated' as const

        const actor = Actor.user(
            session.user.id,
            session.user.role ?? 'user',
            session.session.id
        )
        return yield* PlatformAnalytics.require('read').pipe(
            Effect.provideService(CurrentActor, actor),
            Effect.as('ok' as const),
            Effect.catchTag('AccessDenied', () =>
                Effect.succeed('forbidden' as const)
            ),
            Effect.catchTag('ScopeNotFound', () =>
                Effect.succeed('forbidden' as const)
            )
        )
    })
}

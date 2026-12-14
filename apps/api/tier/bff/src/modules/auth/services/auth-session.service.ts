import { Context, Effect } from 'effect'

import type {
    AuthSession,
    AuthSessionCredential,
} from '@deployer/bff-contracts'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { viewerOf } from '../../access/access.mapper'

const iso = (value: string | Date): string => new Date(value).toISOString()

const isoOrNull = (value: string | Date | null | undefined): string | null =>
    value === null || value === undefined ? null : iso(value)

/**
 * The caller's own session, composed from what the identity service already
 * knows: the session row, the role catalogue and the current step-up state.
 *
 * Nothing is invented. A failed step-up or catalogue read degrades its block
 * (capabilities empty, AAL 1) instead of failing `whoami` — a person who cannot
 * read the role catalogue still deserves to see which account they are.
 */
class AuthSessionServiceImpl {
    session(session: UserSession, credential: AuthSessionCredential) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort

            const [roles, effective, stepUp] = yield* Effect.all(
                [
                    identity.effect.role
                        .list({ query: {} })
                        .pipe(Effect.catch(() => Effect.succeed(null))),
                    identity.effect.role
                        .effective({
                            query: {
                                subjectId: session.user.id,
                                scope: 'global',
                            },
                        })
                        .pipe(Effect.catch(() => Effect.succeed(null))),
                    identity.effect.stepUp
                        .status({})
                        .pipe(Effect.catch(() => Effect.succeed(null))),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const viewer = viewerOf(
                session.user.id,
                session.user.role ?? null,
                roles?.data ?? null
            )
            const method = stepUp?.method ?? null
            const aal = method === 'passkey' ? 3 : method === 'totp' ? 2 : 1

            const answer: AuthSession = {
                user: {
                    id: session.user.id,
                    name: session.user.name,
                    email: session.user.email,
                    role: session.user.role ?? null,
                },
                session: {
                    id: session.session.id,
                    createdAt: iso(session.session.createdAt),
                    expiresAt: iso(session.session.expiresAt),
                    ipAddress: session.session.ipAddress ?? null,
                    userAgent: session.session.userAgent ?? null,
                    impersonatedBy:
                        (
                            session.session as {
                                impersonatedBy?: string | null
                            }
                        ).impersonatedBy ?? null,
                },
                credential,
                assurance: {
                    aal,
                    stepUp: stepUp?.steppedUp ?? false,
                    critical: stepUp?.critical ?? false,
                    verifiedAt: isoOrNull(stepUp?.verifiedAt),
                },
                capabilities: effective?.permissions ?? viewer.capabilities,
            }
            return answer
        })
    }
}

export type AuthSessionServiceShape = AuthSessionServiceImpl

export class AuthSessionService extends Context.Service<
    AuthSessionService,
    AuthSessionServiceShape
>()('bff/AuthSessionService') {
    static readonly live = AuthSessionServiceImpl
}

/**
 * PlatformController — ORPC implementation of the platform surface.
 *
 * Public:   registerAppInstance (credential-gated, rate-limited via middleware),
 *           heartbeatAppInstance (token verified via requireAppInstance
 *           middleware; header typed through detailed input).
 * Admin:    list/revoke instances (requireAuth).
 *
 * The HTML management console lives in PlatformConsoleController.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import {
    heartbeatAppInstanceContract,
    listAppInstancesContract,
    registerAppInstanceContract,
    revokeAppInstanceContract,
    rotateAppInstanceContract,
} from '@deployer/fleet-contracts'
import { accessPublic, accessRequired, procedure } from '@deployer/nest-effect'
import { standardErrorOptions } from '@deployer/orpc-utils'
import { rateLimit, readHeader } from '@deployer/rate-limit'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'
import {
    AppInstanceService,
    STALE_AFTER_MS,
} from '@deployer/shared/core/modules/platform-ingress/services/app-instance.service'

import { Settings } from '@/core/access/fleet.resources'

import { requireAppInstance } from '../orpc/middlewares'

/** Registration rate limit: sliding window per source IP. */
const REGISTER_RATE_LIMIT = { windowMs: 60 * 60 * 1000, max: 5 } as const

@Controller()
export class PlatformController {
    @Implement(registerAppInstanceContract)
    register() {
        return procedure(registerAppInstanceContract)
            .use(
                accessPublic(
                    'a web instance has no session yet: it proves an existing account with email + password and is rate-limited before a token is minted'
                )
            )
            .use(
                rateLimit({
                    ...REGISTER_RATE_LIMIT,
                    message: 'Too many registration attempts — try again later',
                })
            )
            .effect(function* ({ input, errors }) {
                const appInstances = yield* AppInstanceService
                const authCore = yield* AuthCoreService
                // Verify the account exists on THIS API — the anti-abuse boundary:
                // only legitimate account holders can introduce web instances.
                yield* Effect.tryPromise(() =>
                    authCore.api.signInEmail({
                        body: { email: input.email, password: input.password },
                    })
                ).pipe(
                    Effect.catch((error) =>
                        // Log the underlying cause (request-id correlated) — never swallow infrastructure failures as
                        // "bad credentials".
                        Effect.logError(
                            `credential verification failed: ${error.cause instanceof Error ? error.cause.message : String(error.cause)}`
                        ).pipe(
                            Effect.andThen(
                                Effect.fail(
                                    errors.UNAUTHORIZED(
                                        standardErrorOptions(
                                            'unauthorized',
                                            'Invalid account credentials'
                                        )
                                    )
                                )
                            )
                        )
                    )
                )

                const minted = yield* appInstances.create({
                    label: input.instanceLabel,
                    kind: 'external',
                })

                return {
                    status: 201 as const,
                    body: {
                        instanceId: minted.instanceId,
                        appToken: minted.appToken,
                        heartbeatIntervalMs: Math.floor(STALE_AFTER_MS / 3),
                        expiresAt: minted.expiresAt,
                    },
                }
            })
    }
    @Implement(heartbeatAppInstanceContract)
    heartbeat() {
        // `requireAppInstance` resolves the token, claims and expiry and narrows
        // the context: after it, `context.appInstance` is guaranteed present.
        return procedure(heartbeatAppInstanceContract)
            .use(requireAppInstance({ allowStale: true }))
            .use(
                accessPublic(
                    'an app instance authenticates with its X-App-Instance-Token, never a user session'
                )
            )
            .effect(function* ({ context, errors }) {
                const rawToken = readHeader(
                    context.request,
                    'x-app-instance-token'
                )
                if (rawToken === null || rawToken.length === 0) {
                    return yield* Effect.fail(
                        errors.UNAUTHORIZED(
                            standardErrorOptions(
                                'unauthorized',
                                'Missing X-App-Instance-Token header'
                            )
                        )
                    )
                }
                const appInstances = yield* AppInstanceService
                // Persist the heartbeat FIRST: this bumps lastSeenAt and reactivates a stale
                // instance. A null means the token was revoked/expired/deleted in the race.
                const lastSeenAt = yield* appInstances.heartbeat(rawToken)
                if (lastSeenAt === null) {
                    return yield* Effect.fail(
                        errors.UNAUTHORIZED(
                            standardErrorOptions(
                                'unauthorized',
                                'Invalid X-App-Instance-Token'
                            )
                        )
                    )
                }
                const expiresAt = context.appInstance.expiresAt
                const renewUntil = new Date(
                    Math.min(
                        lastSeenAt.getTime() + STALE_AFTER_MS,
                        expiresAt.getTime()
                    )
                )
                return {
                    status: 201,
                    body: { renewUntil, expiresAt },
                }
            })
    }

    @Implement(listAppInstancesContract)
    list() {
        return procedure(listAppInstancesContract)
            .use(requireAuth())
            .use(accessRequired(Settings.can('read')))
            .effect(function* () {
                const appInstances = yield* AppInstanceService
                yield* appInstances.sweepStale()
                const instances = yield* appInstances.list()
                return {
                    instances: instances.map((row) => ({
                        id: row.id,
                        label: row.label,
                        kind: row.kind,
                        status: row.status,
                        lastSeenAt: row.lastSeenAt,
                        createdAt: row.createdAt,
                        expiresAt: row.expiresAt,
                        revokedAt: row.revokedAt,
                        tokenGeneration: row.tokenGeneration,
                        claims: row.claims,
                    })),
                }
            })
    }

    @Implement(revokeAppInstanceContract)
    revoke() {
        return procedure(revokeAppInstanceContract)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input }) {
                const appInstances = yield* AppInstanceService
                // Delete verbs envelope the input: body + default params.
                return {
                    revoked: yield* appInstances.revoke(input.body.instanceId),
                }
            })
    }

    @Implement(rotateAppInstanceContract)
    rotate() {
        return procedure(rotateAppInstanceContract)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input, errors }) {
                const appInstances = yield* AppInstanceService
                const rotated = yield* appInstances.rotate(input.instanceId)
                if (rotated === null) {
                    return yield* Effect.fail(
                        errors.NOT_FOUND(
                            standardErrorOptions(
                                'not_found',
                                'App instance not found'
                            )
                        )
                    )
                }
                return {
                    status: 201 as const,
                    body: {
                        instanceId: rotated.instanceId,
                        appToken: rotated.appToken,
                        expiresAt: rotated.expiresAt,
                        tokenGeneration: rotated.tokenGeneration,
                    },
                }
            })
    }
}

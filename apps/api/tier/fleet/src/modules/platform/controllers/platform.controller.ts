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
} from '@deployer/fleet-contracts'
import { identityInternalContract } from '@deployer/identity-contracts'
import { accessPublic, accessRequired, procedure } from '@deployer/nest-effect'
import { standardErrorOptions } from '@deployer/orpc-utils'
import { rateLimit } from '@deployer/rate-limit'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import {
    AppInstanceService,
    STALE_AFTER_MS,
} from '@deployer/shared/core/modules/platform-ingress/services/app-instance.service'
import { ServiceClients } from '@deployer/shared/server'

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
                const clients = yield* ServiceClients

                // Verify the account on identity — the anti-abuse boundary: only
                // legitimate account holders can introduce web instances. The
                // claim is minted per call and proves a peer asked; identity
                // still verifies the credential itself.
                const verified = yield* Effect.gen(function* () {
                    const token = yield* identityInternalToken({
                        source: 'svc-fleet',
                    })
                    return yield* clients
                        .systemActorEffectFor(
                            'identity',
                            identityInternalContract,
                            token
                        )
                        .verifyCredential({
                            email: input.email,
                            password: input.password,
                        })
                }).pipe(
                    Effect.catch((error) =>
                        // Log the underlying cause (request-id correlated) — never swallow infrastructure failures as
                        // "bad credentials". The password is never logged.
                        Effect.logError(
                            `credential verification failed: ${error instanceof Error ? error.message : String(error)}`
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

                // Unknown email, wrong password and rate limited are ONE answer:
                // the caller cannot tell them apart (nor learn the account id).
                if (!verified.valid) {
                    return yield* Effect.fail(
                        errors.UNAUTHORIZED(
                            standardErrorOptions(
                                'unauthorized',
                                'Invalid account credentials'
                            )
                        )
                    )
                }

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
                    },
                }
            })
    }
    @Implement(heartbeatAppInstanceContract)
    heartbeat() {
        // `requireAppInstance` resolves the token and narrows the context:
        // after it, `context.appInstance` is guaranteed present — never
        // null-checked in the handler.
        return procedure(heartbeatAppInstanceContract)
            .use(requireAppInstance())
            .use(
                accessPublic(
                    'an app instance authenticates with its X-App-Instance-Token, never a user session'
                )
            )
            .effect(function* () {
                // The clock is read inside the Effect, so a spec that substitutes time sees it.
                const now = yield* Effect.clockWith((clock) =>
                    Effect.succeed(clock.currentTimeMillisUnsafe())
                )
                return {
                    status: 201,
                    body: { renewUntil: new Date(now + STALE_AFTER_MS) },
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
}

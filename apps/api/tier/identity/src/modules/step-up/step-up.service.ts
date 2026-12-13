import { Context, Effect } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'
import { ForbiddenError } from '@n0safe-labs/errors'

import {
    STEP_UP_WINDOW_SECONDS,
    isCriticalStepUp,
    type StepUpMethod,
} from '@deployer/auth/authz'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { StepUpRepository } from './step-up.repository'

export type StepUpStatus = {
    readonly steppedUp: boolean
    readonly critical: boolean
    readonly method: StepUpMethod | null
    readonly verifiedAt: Date | null
    readonly expiresAt: Date | null
    readonly windowSeconds: number
}

export type StepUpServiceShape = {
    readonly status: () => Effect.Effect<
        StepUpStatus,
        ForbiddenError,
        CurrentActor | DatabasePort
    >
    /**
     * The guard a destructive action calls first (`AUTH-062`, `SEC-070`).
     *
     * Passkey only: a TOTP proof is a step-up but not a CRITICAL one. Failure is the typed `ForbiddenError`, so the
     * boundary answers a refusal, never a 500.
     */
    readonly assertCritical: () => Effect.Effect<
        void,
        ForbiddenError,
        CurrentActor | DatabasePort
    >
    /**
     * The same guard for a session a PEER service names (it authenticated the caller and asks identity, which holds the proofs,
     * whether that session just passed a critical step-up). The caller's own session is not the one in context here: the call
     * arrives as a system actor, so the session id is the argument.
     */
    readonly assertCriticalFor: (
        sessionId: string
    ) => Effect.Effect<void, ForbiddenError, DatabasePort>
    /**
     * The proof `assertCritical` just accepted, for callers that must bind a decision to it (`SEC-072`).
     *
     * `null` when the session has none — a caller that already passed `assertCritical` will not see null, but the value
     * stays nullable so the shape is honest.
     */
    readonly latestProof: () => Effect.Effect<
        {
            readonly id: string
            readonly method: StepUpMethod
            readonly verifiedAt: Date
        } | null,
        never,
        CurrentActor | DatabasePort
    >
}

/** Answers what THIS session has proved recently (`AUTH-062`). */
export class StepUpService extends Context.Service<
    StepUpService,
    StepUpServiceShape
>()('identity/StepUpService') {
    /**
     * The repository is a constructor argument, not something the methods yield.
     *
     * The factory form this replaces settled it, and the shape's channel says so (`CurrentActor | DatabasePort`);
     * making the methods yield the tag instead would widen every channel and ripple into `RoleService`,
     * `ApprovalService` and `UserService`, which all call `assertCritical()`. The module wires this with a factory that
     * only does `new StepUpService.live(repository)`.
     */
    static readonly live = class StepUpServiceImpl implements StepUpServiceShape {
        private readonly repository: StepUpRepository['Service']

        constructor(repository: StepUpRepository['Service']) {
            this.repository = repository
        }

        status(): ReturnType<StepUpServiceShape['status']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                // A proof belongs to a SESSION. A system caller, or an anonymous one, has none — answering
                // "not stepped up" would hide that, so it is refused as a caller error.
                if (actor.kind !== 'user' || actor.sessionId === null) {
                    return yield* Effect.fail(
                        new ForbiddenError(
                            'step-up status needs a user session'
                        )
                    )
                }

                const now = Date.now()
                const since = new Date(now - STEP_UP_WINDOW_SECONDS * 1000)
                const proof = yield* repository.latestForSession(
                    actor.sessionId,
                    since
                )

                if (proof === null) {
                    return {
                        steppedUp: false,
                        critical: false,
                        method: null,
                        verifiedAt: null,
                        expiresAt: null,
                        windowSeconds: STEP_UP_WINDOW_SECONDS,
                    }
                }

                return {
                    steppedUp: true,
                    critical: isCriticalStepUp(proof.method),
                    method: proof.method,
                    verifiedAt: proof.verifiedAt,
                    expiresAt: new Date(
                        proof.verifiedAt.getTime() +
                            STEP_UP_WINDOW_SECONDS * 1000
                    ),
                    windowSeconds: STEP_UP_WINDOW_SECONDS,
                }
            })
        }

        latestProof(): ReturnType<StepUpServiceShape['latestProof']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user' || actor.sessionId === null)
                    return null
                const proof = yield* repository.latestForSession(
                    actor.sessionId,
                    new Date(Date.now() - STEP_UP_WINDOW_SECONDS * 1000)
                )
                return proof === null
                    ? null
                    : {
                          id: proof.id,
                          method: proof.method,
                          verifiedAt: proof.verifiedAt,
                      }
            })
        }

        assertCriticalFor(
            sessionId: string
        ): ReturnType<StepUpServiceShape['assertCriticalFor']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const proof = yield* repository.latestForSession(
                    sessionId,
                    new Date(Date.now() - STEP_UP_WINDOW_SECONDS * 1000)
                )
                if (proof === null || !isCriticalStepUp(proof.method)) {
                    return yield* Effect.fail(
                        new ForbiddenError(
                            'step-up required: verify with a passkey and retry'
                        )
                    )
                }
            })
        }

        assertCritical(): ReturnType<StepUpServiceShape['assertCritical']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user' || actor.sessionId === null) {
                    return yield* Effect.fail(
                        new ForbiddenError('step-up needs a user session')
                    )
                }

                const since = new Date(
                    Date.now() - STEP_UP_WINDOW_SECONDS * 1000
                )
                const proof = yield* repository.latestForSession(
                    actor.sessionId,
                    since
                )
                if (proof === null || !isCriticalStepUp(proof.method)) {
                    return yield* Effect.fail(
                        new ForbiddenError(
                            'step-up required: verify with a passkey and retry'
                        )
                    )
                }
            })
        }
    }
}

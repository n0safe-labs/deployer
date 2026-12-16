import { Context, Effect } from 'effect'

import {
    toCapabilityView,
    toDevSessionHistory,
    toDevSessionRefusal,
    toDevSessionView,
} from '../dev-session-mappers'
import { DevSessionsRuntimePort } from '../dev-sessions.ports'

import type {
    CurrentDevSessionResult,
    DevSessionHistoryResult,
    DevSessionView,
    HeartbeatDevSessionResult,
    ServiceEnvironmentCapabilityView,
    SetDevSessionCapabilityInput,
    StartDevSessionResult,
} from '../dev-sessions.types'

/**
 * Dev sessions screen logic: forward to svc-runtime, strip secrets, preserve
 * refusals.
 *
 * ── THE TOKEN RULES ─────────────────────────────────────────────────────────
 * The plaintext token is read exactly once — from the runtime's fresh-start
 * response, in `start` — and returned only there. `current`, `stop` and
 * `heartbeat` never carry a token (even if a buggy runtime leaked one into
 * those payloads, the whitelist mappers drop it). The token is never logged.
 *
 * ── THE ACTOR RULE ──────────────────────────────────────────────────────────
 * Every method takes the actor as its own argument; controllers source it
 * from the authenticated session, never from a request body. `setCapability`
 * rebuilds the capability object field-by-field so a body field named
 * `actor`/`updatedBy` cannot smuggle a different actor to the runtime.
 */

type RawRecord = Record<string, unknown>

const asRecord = (value: unknown): RawRecord =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as RawRecord)
        : {}

const strOr = (value: unknown, fallback: string): string =>
    typeof value === 'string' ? value : fallback

/** Run one runtime call, mapping a known dev-session refusal through verbatim. */
function mapped<A>(
    call: Effect.Effect<A, unknown, DevSessionsRuntimePort>
): Effect.Effect<A, unknown, DevSessionsRuntimePort> {
    return call.pipe(
        Effect.catch((error: unknown) => {
            const refusal = toDevSessionRefusal(error)
            return Effect.fail(refusal ?? error)
        })
    )
}

class DevSessionsServiceImpl {
    start(
        serviceId: string,
        actorUserId: string,
        options: {
            readonly baseImageTag?: string
            readonly projectId?: string | null
        } = {}
    ) {
        return Effect.gen(function* () {
            const runtime = yield* DevSessionsRuntimePort
            const raw = asRecord(
                yield* mapped(
                    runtime.start({
                        serviceId,
                        actor: actorUserId,
                        ...(options.baseImageTag === undefined
                            ? {}
                            : { baseImageTag: options.baseImageTag }),
                        ...(options.projectId === undefined
                            ? {}
                            : { projectId: options.projectId }),
                    })
                )
            )
            const result: StartDevSessionResult = {
                session: toDevSessionView(raw.session),
                // The ONE reveal: only a fresh start carries a token; a
                // returned live session arrives with token=null.
                token: typeof raw.token === 'string' ? raw.token : null,
                tokenExpiresAt: strOr(raw.tokenExpiresAt, ''),
                alreadyRunning: raw.alreadyRunning === true,
            }
            return result
        })
    }

    stop(serviceId: string, actorUserId: string, reason?: string) {
        return Effect.gen(function* () {
            const runtime = yield* DevSessionsRuntimePort
            const raw = asRecord(
                yield* mapped(
                    runtime.stop({
                        serviceId,
                        actor: actorUserId,
                        ...(reason === undefined ? {} : { reason }),
                    })
                )
            )
            // Runtime contract answers `{ session }`; tolerate a bare session too.
            const view: DevSessionView = toDevSessionView(raw.session ?? raw)
            return view
        })
    }

    heartbeat(sessionId: string, token: string, actorUserId: string) {
        return Effect.gen(function* () {
            const runtime = yield* DevSessionsRuntimePort
            // `token` is forwarded once for hash comparison at the runtime;
            // it is never stored, logged, or included in the result.
            const raw = asRecord(
                yield* mapped(
                    runtime.heartbeat({ sessionId, token, actor: actorUserId })
                )
            )
            const session = toDevSessionView(raw.session)
            const result: HeartbeatDevSessionResult = {
                session,
                // The runtime heartbeat answer is `{ session }` only; the
                // renewed expiry rides on the session view.
                tokenExpiresAt: strOr(
                    raw.tokenExpiresAt,
                    session.tokenExpiresAt
                ),
            }
            return result
        })
    }

    current(serviceId: string, actorUserId: string) {
        return Effect.gen(function* () {
            const runtime = yield* DevSessionsRuntimePort
            const [rawCurrent, rawCapability] = yield* Effect.all(
                [
                    mapped(
                        runtime.current({
                            serviceId,
                            actor: actorUserId,
                        })
                    ),
                    mapped(
                        runtime.getCapability({
                            serviceId,
                            environment: 'development',
                            actor: actorUserId,
                        })
                    ),
                ] as const,
                { concurrency: 2 }
            )
            const current = asRecord(rawCurrent)
            // Even if the runtime leaked token/hash into this payload, the
            // whitelist mapper drops them (defensive map, pinned by spec).
            const session =
                current.session === null || current.session === undefined
                    ? null
                    : toDevSessionView(current.session)
            const capabilityRecord = asRecord(rawCapability)
            const capability: ServiceEnvironmentCapabilityView | null =
                capabilityRecord.capability === null ||
                capabilityRecord.capability === undefined
                    ? null
                    : toCapabilityView(capabilityRecord.capability)
            const result: CurrentDevSessionResult = { session, capability }
            return result
        })
    }

    history(
        serviceId: string,
        sessionId: string,
        actorUserId: string,
        limit?: number
    ) {
        return Effect.gen(function* () {
            const runtime = yield* DevSessionsRuntimePort
            const raw = yield* mapped(
                runtime.history({
                    serviceId,
                    sessionId,
                    actor: actorUserId,
                    ...(limit === undefined ? {} : { limit }),
                })
            )
            return toDevSessionHistory(raw) satisfies DevSessionHistoryResult
        })
    }

    setCapability(input: SetDevSessionCapabilityInput, actorUserId: string) {
        return Effect.gen(function* () {
            const runtime = yield* DevSessionsRuntimePort
            // Kind may be omitted at the edge to keep the row's existing kind
            // (the BFF contract schema). Read it back only when omitted.
            let kind = input.kind
            if (kind === undefined) {
                const existing = asRecord(
                    yield* mapped(
                        runtime.getCapability({
                            serviceId: input.serviceId,
                            environment: input.environment,
                            actor: actorUserId,
                        })
                    )
                )
                const existingKind = asRecord(existing.capability).kind
                kind =
                    typeof existingKind === 'string' && existingKind !== ''
                        ? existingKind
                        : input.environment === 'development'
                          ? 'development'
                          : 'custom'
            }
            // Rebuilt field-by-field, flags default-deny: the actor comes
            // from the session argument, never from the input object.
            const capability = {
                serviceId: input.serviceId,
                environment: input.environment,
                kind,
                enabled: input.enabled ?? false,
                allowDeployment: input.allowDeployment ?? false,
                allowPreview: input.allowPreview ?? false,
                allowDevSession: input.allowDevSession ?? false,
            }
            const raw = asRecord(
                yield* mapped(
                    runtime.setCapability({ ...capability, actor: actorUserId })
                )
            )
            const view: ServiceEnvironmentCapabilityView = toCapabilityView(
                raw.capability ?? raw
            )
            return view
        })
    }
}

export type DevSessionsServiceShape = DevSessionsServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class DevSessionsService extends Context.Service<
    DevSessionsService,
    DevSessionsServiceShape
>()('bff/DevSessionsService') {
    static readonly live = DevSessionsServiceImpl
}

import { Context, Effect } from 'effect'

import { runbookSystemDispatchContract } from '@deployer/runtime-contracts/modules/automation'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    signSystemActorClaim,
    SYSTEM_ACTOR_HEADER,
} from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import type { RunbookIncidentTrigger } from '@deployer/shared/core/modules/notifications/index'
import { ServiceClient, type ServiceClientShape } from '@deployer/shared/server'

type RunbookTriggerInput = Parameters<RunbookIncidentTrigger>[0]

export type RunbookTriggerClientShape = {
    /**
     * Sign a system-actor claim addressed to the runtime and fan the alert out
     * through its system-dispatch door. Never fails: a missing secret, an
     * unreachable runtime or a refused call is warned and swallowed, and a
     * zero-match answer stays an honest no-op.
     */
    readonly trigger: (
        input: RunbookTriggerInput
    ) => Effect.Effect<void, never, PlatformSecret>
}

type DispatchResult = {
    readonly matched: number
    readonly runs: readonly unknown[]
    readonly failures: readonly {
        readonly runbookId: string
        readonly reason: string
    }[]
}

const MAX_ERROR_TEXT = 500
const MAX_FAILURE_LIST = 2_000

function boundedError(cause: unknown): string {
    const text = cause instanceof Error ? cause.message : String(cause)
    return text.length > MAX_ERROR_TEXT
        ? `${text.slice(0, MAX_ERROR_TEXT)}…`
        : text
}

/**
 * The BFF alert/incident dispatcher's typed client to the runtime runbook
 * system-dispatch proc. The signed claim names the source and the alert event
 * as delivery id; the platform secret is never logged or sent.
 */
export class RunbookTriggerClient extends Context.Service<
    RunbookTriggerClient,
    RunbookTriggerClientShape
>()('bff/RunbookTriggerClient') {
    static readonly live = class RunbookTriggerClientImpl implements RunbookTriggerClientShape {
        constructor(
            private readonly services: ServiceClientShape = new ServiceClient.live()
        ) {}

        trigger(
            input: RunbookTriggerInput
        ): Effect.Effect<void, never, PlatformSecret> {
            const { services } = this
            return Effect.gen(function* () {
                const secrets = yield* PlatformSecret
                const secret = yield* secrets.get()
                if (secret === null || secret === '') {
                    yield* Effect.logWarning(
                        `runbook dispatch for '${input.eventType}' (${input.dedupeKey}) skipped: the platform secret is unavailable, so no system-actor claim can be signed`
                    )
                    return
                }

                const token = yield* Effect.try({
                    try: () =>
                        signSystemActorClaim(
                            {
                                source: 'bff-alert-dispatcher',
                                deliveryId: input.eventId,
                                aud: 'runtime',
                            },
                            secret
                        ),
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `runbook dispatch for '${input.eventType}' (${input.dedupeKey}) skipped: the system-actor claim could not be signed: ${boundedError(cause)}`
                        ).pipe(Effect.as(null))
                    )
                )
                if (token === null) return

                const headers: Readonly<Record<string, string>> = {
                    [SYSTEM_ACTOR_HEADER]: token,
                }
                const client = services.clientForWithHeaders(
                    'runtime',
                    runbookSystemDispatchContract,
                    () => headers
                )
                const result = yield* Effect.tryPromise({
                    try: async (signal): Promise<DispatchResult> => {
                        signal.throwIfAborted()
                        const result = await ((await client({
                            trigger: input.trigger,
                            dedupeKey: input.dedupeKey,
                            reason: input.reason,
                            eventType: input.eventType,
                            ...(input.projectId === null
                                ? {}
                                : { projectId: input.projectId }),
                            ...(input.serviceId === null
                                ? {}
                                : { serviceId: input.serviceId }),
                        })) as DispatchResult)
                        signal.throwIfAborted()
                        return result
                    },
                    catch: (cause) => cause,
                }).pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `runbook dispatch for '${input.eventType}' (${input.dedupeKey}) failed: ${boundedError(cause)}`
                        ).pipe(Effect.as(null))
                    )
                )
                if (result === null) return

                if (result.failures.length > 0) {
                    const failures = result.failures
                        .map((failure) => {
                            const reason = failure.reason.slice(
                                0,
                                MAX_ERROR_TEXT
                            )
                            return `${failure.runbookId}: ${reason}`
                        })
                        .join('; ')
                        .slice(0, MAX_FAILURE_LIST)
                    yield* Effect.logWarning(
                        `runbook dispatch for '${input.eventType}' (${input.dedupeKey}) matched ${String(result.matched)} runbook(s), runs ${String(result.runs.length)}, failures ${String(result.failures.length)}: ${failures}`
                    )
                }
            })
        }
    }
}

import { Context, Effect, Result } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    RuntimeLogRetentionPolicy,
} from '../logs.parse'
import { resolveRuntimeLogRetention } from '../logs.parse'
import { RuntimeLogsRepositoryPort } from '../logs.ports'

export type RuntimeLogRetentionShape = {
    /**
     * The effective policy, or the last known good/default one when the row
     * cannot be read.
     *
     * Never fails: a broken policy read must not stop log collection or a page
     * read. The failure is logged once per process and the previous window is
     * kept, so retention never changes silently and the collector does not
     * crash-loop on a database that is briefly unavailable.
     */
    readonly effective: () => Effect.Effect<
        RuntimeLogRetentionPolicy,
        never,
        RuntimeLogsRepositoryPort
    >
}

/**
 * Resolves the runtime-log retention row with a last-known-good fallback.
 *
 * ── WHY THIS IS A SERVICE, NOT A HELPER CALLED IN TWO PLACES ────────────────
 * The collector and the read side must agree on the window, and "log once" is
 * state: two independent callers would each warn on every tick. One instance
 * owns the last known value and the single warning flag; both callers yield it.
 */
export class RuntimeLogRetention extends Context.Service<
    RuntimeLogRetention,
    RuntimeLogRetentionShape
>()('runtime/RuntimeLogRetention') {
    static readonly live = class RuntimeLogRetentionImpl implements RuntimeLogRetentionShape {
        private lastKnown: RuntimeLogRetentionPolicy | null = null
        private warned = false

        effective(): ReturnType<RuntimeLogRetentionShape['effective']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeLogsRepositoryPort
                const loaded = yield* fromAbortable(
                    async (signal) => {
                        // The port delegates to drizzle, which takes no signal;
                        // check on both sides of the read so an interrupted fiber
                        // stops before issuing and after the result resolves.
                        signal.throwIfAborted()
                        const policy = await repository.readRetentionPolicy()
                        signal.throwIfAborted()
                        return policy
                    },
                    (cause) => cause
                ).pipe(Effect.result)

                if (Result.isFailure(loaded)) {
                    if (!this.warned) {
                        this.warned = true
                        yield* Effect.logWarning(
                            `Runtime log retention policy could not be read; keeping ${
                                this.lastKnown === null
                                    ? 'the default window'
                                    : `the last known ${String(this.lastKnown.days)}-day window`
                            }: ${String(loaded.failure)}`
                        )
                    }
                    return (
                        this.lastKnown ??
                        resolveRuntimeLogRetention(null, process.env)
                    )
                }

                const resolved = resolveRuntimeLogRetention(
                    loaded.success,
                    process.env
                )
                if (resolved.configurationError !== null) {
                    if (!this.warned) {
                        this.warned = true
                        yield* Effect.logWarning(
                            `Runtime log retention policy is unusable; keeping ${
                                this.lastKnown === null
                                    ? 'the default window'
                                    : `the last known ${String(this.lastKnown.days)}-day window`
                            }: ${resolved.configurationError}`
                        )
                    }
                    // The resolver already substituted the fallback values; do not
                    // publish a partial/invalid policy as the new known-good one.
                    return (
                        this.lastKnown ??
                        resolveRuntimeLogRetention(null, process.env)
                    )
                }

                this.lastKnown = resolved
                return resolved
            })
        }
    }
}

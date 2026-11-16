import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type { NodeConfigRepositoryShape } from '@deployer/node-state'

/**
 * The node cannot be marked configured: either the wizard never persisted a row,
 * or the write failed. Both are dependencies of a handover, not of the phase
 * machine, so they are reported as `dependency_missing` and the caller must not
 * advance.
 */
export class SetupStateNotPersisted extends domainError(
    'SetupStateNotPersisted',
    'dependency_missing'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

export type SetupCompletionShape = {
    /** Write `setupState = 'setup_done'` over the wizard's persisted row. */
    readonly markDone: () => Effect.Effect<void, SetupStateNotPersisted>
}

/**
 * Owns the durable "this node is configured" fact.
 *
 * Setup writes `not_started` when the operator chooses; the boot authority is
 * what flips it to `setup_done`, once, here. A node with no row has no wizard
 * choices and must NOT be marked configured — that would make the next boot skip
 * the wizard on an install that was never built.
 */
export class SetupCompletionService extends Context.Service<
    SetupCompletionService,
    SetupCompletionShape
>()('orchestrator/SetupCompletionService') {
    static readonly live = class implements SetupCompletionShape {
        constructor(private readonly nodeConfig: NodeConfigRepositoryShape) {}

        markDone(): Effect.Effect<void, SetupStateNotPersisted> {
            return Effect.gen({ self: this }, function* () {
                const row = yield* this.nodeConfig
                    .find()
                    .pipe(
                        Effect.mapError(
                            (error) =>
                                new SetupStateNotPersisted({
                                    reason: `could not read this node's setup state: ${messageOf(error)}`,
                                })
                        )
                    )

                if (row === null) {
                    return yield* Effect.fail(
                        new SetupStateNotPersisted({
                            reason: 'No setup choices are persisted on this node — the wizard must run before setup can be marked done.',
                        })
                    )
                }

                const { id: _id, ...rest } = row
                yield* this.nodeConfig
                    .upsert({ ...rest, setupState: 'setup_done' })
                    .pipe(
                        Effect.mapError(
                            (error) =>
                                new SetupStateNotPersisted({
                                    reason: `could not persist setup state: ${messageOf(error)}`,
                                })
                        ),
                        Effect.asVoid
                    )
            }).pipe(Effect.asVoid)
        }
    }
}

/** The engine/repository words an unknown failure, for the typed reason. */
function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

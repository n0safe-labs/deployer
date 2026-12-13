import { Cause, Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type { NodeConfigRepositoryShape } from '@deployer/node-state'

import { deployedEnvSeed } from '../service-release/deployed-release'
import type { UpgradeRepository } from '../upgrade/upgrade.repository'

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
    /**
     * Write `setupState = 'setup_done'` over the wizard's persisted row.
     *
     * `configuredAt` is the durable "first configured" timestamp the dashboard
     * and `deployer status` read. The install-job path used to set only
     * `setupState`, leaving a configured node with no completion time; the
     * timestamp is now written here, once, and preserved on later calls.
     */
    readonly markDone: (
        configuredAt?: string
    ) => Effect.Effect<void, SetupStateNotPersisted>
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
        constructor(
            private readonly nodeConfig: NodeConfigRepositoryShape,
            private readonly repository: UpgradeRepository['Service']
        ) {}

        markDone(
            configuredAt?: string
        ): Effect.Effect<void, SetupStateNotPersisted> {
            return Effect.gen({ self: this }, function* () {
                const row = yield* this.nodeConfig.find().pipe(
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
                    .upsert({
                        ...rest,
                        setupState: 'setup_done',
                        configuredAt:
                            row.configuredAt ??
                            configuredAt ??
                            new Date().toISOString(),
                    })
                    .pipe(
                        Effect.mapError(
                            (error) =>
                                new SetupStateNotPersisted({
                                    reason: `could not persist setup state: ${messageOf(error)}`,
                                })
                        ),
                        Effect.asVoid
                    )

                yield* this.seedDeployedRelease()
            }).pipe(Effect.asVoid)
        }

        /**
         * Record the release the environment already runs, once. Setup truth
         * wins: a failed seed warns and never fails completion — the next boot
         * or upgrade records the real row.
         */
        private seedDeployedRelease(): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                const existing = yield* this.repository.deployedRelease()
                if (existing !== null) return

                const seed = deployedEnvSeed()
                if (
                    seed.releaseVersion === null ||
                    seed.releaseVersion.length === 0
                )
                    return
                if (seed.services.length === 0) return

                const saved =
                    yield* this.repository
                        .saveDeployedRelease({
                            releaseVersion: seed.releaseVersion,
                            services: seed.services,
                        })
                        .pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `deployed release seed not recorded: ${Cause.pretty(cause)}`
                                ).pipe(Effect.as(null))
                            )
                        )
                if (saved === null)
                    yield* Effect.logWarning(
                        'deployed release seed not recorded; the next boot or upgrade records it'
                    )
            })
        }
    }
}

/** The engine/repository words an unknown failure, for the typed reason. */
function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

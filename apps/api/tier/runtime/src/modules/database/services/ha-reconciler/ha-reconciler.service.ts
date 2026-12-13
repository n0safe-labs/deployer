import { Context, Effect, Result } from 'effect'

import { HaStore } from '../../repositories/ha.repository'

import { HaService } from '../ha/ha.service'

export type HaReconcilerShape = HaReconcilerImpl

/**
 * The HA sweeper. It runs the idempotent convergence for every enabled replica
 * set once a minute. Automatic failover is decided INSIDE `HaService.reconcile`
 * and stays off until an operator enables it on the replica set.
 *
 * One database's failure never stalls the next: the result is logged and the
 * sweep continues.
 */
export class HaReconcilerImpl {
    runOnce() {
        return Effect.gen(function* () {
            const store = yield* HaStore
            const ha = yield* HaService
            const due = yield* store.listReconcilable()
            let reconciled = 0
            for (const set of due) {
                const result = yield* ha
                    .reconcile(set.databaseId)
                    .pipe(Effect.result)
                if (Result.isSuccess(result)) {
                    reconciled += 1
                } else {
                    yield* Effect.logWarning(
                        `HA reconcile for database ${set.databaseId} failed: ${
                            result.failure instanceof Error
                                ? result.failure.message
                                : String(result.failure)
                        }`
                    )
                }
            }
            return reconciled
        })
    }

    run() {
        const runOnce = () => this.runOnce()
        return Effect.gen(function* () {
            yield* Effect.sleep('60 seconds')
            yield* runOnce().pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `HA reconcile sweep failed: ${String(cause)}`
                    )
                )
            )
        }).pipe(Effect.forever, Effect.asVoid)
    }
}

export class HaReconciler extends Context.Service<
    HaReconciler,
    HaReconcilerShape
>()('runtime/HaReconciler') {
    /** The implementation class; the module provides it with `useClass`. */
    static readonly live = HaReconcilerImpl
}

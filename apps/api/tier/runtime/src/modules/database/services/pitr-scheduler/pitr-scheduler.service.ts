import { Context, Effect, Result } from 'effect'

import { PitrStore } from '../../repositories/pitr.repository'

import { PitrService } from '../pitr/pitr.service'

export type PitrSchedulerShape = PitrSchedulerImpl

/**
 * The base-backup scheduler. A minute sweep compares each enabled policy's
 * `lastBaseBackupAt` (or `createdAt`) + `baseIntervalSeconds` with the clock and
 * runs a base backup when it is due.
 *
 * A failed base backup is RECORDED failed by the service and never stalls the
 * other databases: one policy's failure is logged and the next tick retries.
 */
export class PitrSchedulerImpl {
    runOnce() {
        return Effect.gen(function* () {
            const store = yield* PitrStore
            const pitr = yield* PitrService
            const due = yield* store.dueConfigs(new Date())
            let started = 0
            for (const config of due) {
                const result = yield* pitr
                    .startBaseBackup(config.databaseId)
                    .pipe(Effect.result)
                if (Result.isSuccess(result)) {
                    started += 1
                } else {
                    yield* Effect.logWarning(
                        `Scheduled PITR base backup for database ${config.databaseId} failed: ${
                            result.failure instanceof Error
                                ? result.failure.message
                                : String(result.failure)
                        }`
                    )
                }
            }
            return started
        })
    }

    run() {
        const runOnce = () => this.runOnce()
        return Effect.gen(function* () {
            yield* Effect.sleep('60 seconds')
            yield* runOnce().pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `PITR base-backup sweep failed: ${String(cause)}`
                    )
                )
            )
        }).pipe(Effect.forever, Effect.asVoid)
    }
}

export class PitrScheduler extends Context.Service<
    PitrScheduler,
    PitrSchedulerShape
>()('runtime/PitrScheduler') {
    /** The implementation class; the module provides it with `useClass`. */
    static readonly live = PitrSchedulerImpl
}

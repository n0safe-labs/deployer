import { Context, Duration, Effect } from 'effect'

import { branchSweepIntervalSeconds } from '../branch.rules'

import { DatabaseBranchService } from './database-branch.service'

export type DatabaseBranchSweeperOptions = {
    readonly intervalSeconds?: number | undefined
    readonly now?: (() => Date) | undefined
}

/**
 * The periodic expiry sweeper, bound with `serviceLifecycle` in the branch
 * module. It is not `OnModuleInit`: the lifecycle runner forks `run` after the
 * module initialises and interrupts it on shutdown. A failing sweep is logged
 * and retried; a single branch the runtime cannot drop is recorded as `failed`
 * by the service and never reported as expired.
 */
export class DatabaseBranchSweeperImpl {
    private readonly intervalSeconds: number
    private readonly now: () => Date

    constructor(options: DatabaseBranchSweeperOptions = {}) {
        this.intervalSeconds =
            options.intervalSeconds ??
            branchSweepIntervalSeconds(
                // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime sweep interval, not a build variable
                process.env.DATABASE_BRANCH_SWEEP_INTERVAL_SECONDS
            )
        this.now = options.now ?? (() => new Date())
    }

    run() {
        return Effect.gen({ self: this }, function* () {
            const branches = yield* DatabaseBranchService
            const sweep = Effect.gen({ self: this }, function* () {
                yield* Effect.sleep(Duration.seconds(this.intervalSeconds))
                yield* branches
                    .expireDue({ now: this.now() })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `database branch sweep failed: ${String(cause)}`
                            )
                        )
                    )
            })
            yield* Effect.forever(sweep)
        })
    }
}

export class DatabaseBranchSweeper extends Context.Service<
    DatabaseBranchSweeper,
    DatabaseBranchSweeperImpl
>()('runtime/DatabaseBranchSweeper') {
    static readonly live = DatabaseBranchSweeperImpl
}

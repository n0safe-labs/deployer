import { Context, Effect } from 'effect'

import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import type {
    MaintenanceWindowRow,
    MaintenanceWindowWrite,
    NotificationControlRepositoryShape,
} from '@deployer/shared/core/modules/notifications/index'

/** The ledger facts the visibility read aggregates; the rest stays in the control store. */
export type AttentionMaintenanceSuppression = {
    readonly windowId: string | null
    readonly suppressed: boolean
    readonly createdAt: Date
}

export type AttentionMaintenanceRepositoryShape = {
    readonly listWindows: () => Effect.Effect<
        MaintenanceWindowRow[],
        StorageFailure
    >
    readonly createWindow: (
        input: MaintenanceWindowWrite
    ) => Effect.Effect<MaintenanceWindowRow, StorageFailure>
    readonly suppressionsSince: (
        since: Date
    ) => Effect.Effect<AttentionMaintenanceSuppression[], StorageFailure>
}

/**
 * The maintenance store as the attention surface sees it.
 *
 * A thin delegate over `NotificationControlRepository`: the windows table and
 * the suppression ledger already live there, so this adapter only narrows the
 * ledger rows to the facts the overview counts. Building the control
 * repository here (instead of importing the notifications module) keeps this
 * surface from registering the dispatcher's consumers a second time.
 */
export class AttentionMaintenanceRepository extends Context.Service<
    AttentionMaintenanceRepository,
    AttentionMaintenanceRepositoryShape
>()('bff/AttentionMaintenanceRepository') {
    static readonly live = class AttentionMaintenanceRepositoryImpl implements AttentionMaintenanceRepositoryShape {
        constructor(
            private readonly control: NotificationControlRepositoryShape
        ) {}

        listWindows(): ReturnType<
            AttentionMaintenanceRepositoryShape['listWindows']
        > {
            return this.control.listMaintenanceWindows()
        }

        createWindow(
            input: MaintenanceWindowWrite
        ): ReturnType<AttentionMaintenanceRepositoryShape['createWindow']> {
            return this.control.createMaintenanceWindow(input)
        }

        suppressionsSince(
            since: Date
        ): ReturnType<
            AttentionMaintenanceRepositoryShape['suppressionsSince']
        > {
            return Effect.map(
                this.control.listMaintenanceSuppressionsSince(since),
                (rows) =>
                    rows.map((row) => ({
                        windowId: row.windowId,
                        suppressed: row.suppressed,
                        createdAt: row.createdAt,
                    }))
            )
        }
    }
}

import { Effect } from 'effect'

import {
    identityNotificationsInternalContract,
    type PeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

import type { NotificationControlRepositoryShape } from '@deployer/shared/core/modules/notifications/index'

/**
 * The release guard's maintenance-window reader, backed by identity's peer
 * contract instead of opening identity's `maintenance_windows` table.
 */
export function maintenanceWindowsReader(
    peer: PeerReads
): Pick<NotificationControlRepositoryShape, 'listMaintenanceWindows'> {
    return {
        listMaintenanceWindows: () =>
            peer
                .call(
                    'identity',
                    identityNotificationsInternalContract,
                    (client) => client.listMaintenanceWindows({})
                )
                .pipe(
                    Effect.map((rows) =>
                        rows.map((row) => ({
                            id: row.id,
                            name: row.name,
                            scope: row.scope,
                            projectId: row.projectId,
                            serviceId: row.serviceId,
                            nodeId: row.nodeId,
                            scheduleKind: row.scheduleKind,
                            startsAt: row.startsAt,
                            endsAt: row.endsAt,
                            days: row.days,
                            fromTime: row.fromTime,
                            toTime: row.toTime,
                            timezone: row.timezone,
                            suppressNotifications: row.suppressNotifications,
                            deploymentAction: row.deploymentAction,
                            enabled: row.enabled,
                            reason: row.reason,
                            createdBy: row.createdBy,
                            createdAt: row.createdAt,
                            updatedAt: row.updatedAt,
                        }))
                    )
                ),
    }
}

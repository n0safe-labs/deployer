import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    alertMaintenanceCreateContract,
    alertMaintenanceDeleteContract,
    alertMaintenanceOverviewContract,
    alertMaintenanceUpdateContract,
} from '@deployer/bff-contracts/modules/alerts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { NotificationMaintenanceSettings } from '../notifications.access'
import { notificationActor } from '../notifications.actor'
import { MaintenanceService } from '../services/maintenance.service'

const READ_ROLES = ['superAdmin', 'admin', 'operator'] as const
const WRITE_ROLES = ['superAdmin', 'admin'] as const

/**
 * Alerts → Maintenance windows.
 *
 * Operators may read the schedule so they know why a page was silent; admins own
 * the writes. The controller keeps the explicit role check AND the capability
 * gate, matching the on-call screen's rule.
 */
@Controller()
export class MaintenanceController {
    @Implement(alertMaintenanceOverviewContract)
    maintenance() {
        return procedure(alertMaintenanceOverviewContract)
            .use(requireAuth())
            .use(requirePlatformRole([...READ_ROLES]))
            .use(accessRequired(NotificationMaintenanceSettings.can('read')))
            .effect(function* () {
                const maintenance = yield* MaintenanceService
                return yield* maintenance.overview()
            })
    }

    @Implement(alertMaintenanceCreateContract)
    createMaintenance() {
        return procedure(alertMaintenanceCreateContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(NotificationMaintenanceSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const maintenance = yield* MaintenanceService
                return yield* maintenance.create(
                    notificationActor(context.auth.requireAuth().user),
                    input
                )
            })
    }

    @Implement(alertMaintenanceUpdateContract)
    updateMaintenance() {
        return procedure(alertMaintenanceUpdateContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(NotificationMaintenanceSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const maintenance = yield* MaintenanceService
                return yield* maintenance.update(
                    notificationActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(alertMaintenanceDeleteContract)
    deleteMaintenance() {
        return procedure(alertMaintenanceDeleteContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(NotificationMaintenanceSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const maintenance = yield* MaintenanceService
                return yield* maintenance.remove(
                    notificationActor(context.auth.requireAuth().user),
                    input.params.id
                )
            })
    }
}

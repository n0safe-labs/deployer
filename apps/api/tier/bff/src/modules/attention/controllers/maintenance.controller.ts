import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { maintenanceContract } from '@deployer/bff-contracts/modules/attention'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { NotificationMaintenanceSettings } from '../../notifications/notifications.access'
import { notificationActor } from '../../notifications/notifications.actor'
import { AttentionMaintenanceService } from '../attention-maintenance.service'

/**
 * Maintenance windows under attention: the active windows, the suppression
 * policy and the thin one-off create for the inbox/service surfaces.
 *
 * Authorization is the settings capability, exactly as the alerts maintenance
 * screen: a read for the overview, a manage for the create. The full editor
 * (recurring schedules, update, delete) stays in the notifications module.
 */
@Controller()
export class AttentionMaintenanceController {
    @Implement(maintenanceContract.overview)
    overview() {
        return procedure(maintenanceContract.overview)
            .use(requireAuth())
            .use(accessRequired(NotificationMaintenanceSettings.can('read')))
            .effect(function* ({ input }) {
                const maintenance = yield* AttentionMaintenanceService
                return yield* maintenance.overview(input.query ?? {})
            })
    }

    @Implement(maintenanceContract.create)
    create() {
        return procedure(maintenanceContract.create)
            .use(requireAuth())
            .use(accessRequired(NotificationMaintenanceSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const maintenance = yield* AttentionMaintenanceService
                return yield* maintenance.create(
                    notificationActor(context.auth.requireAuth().user),
                    input
                )
            })
    }
}

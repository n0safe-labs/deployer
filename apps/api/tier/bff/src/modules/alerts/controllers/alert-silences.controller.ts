import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    alertSilenceCreateContract,
    alertSilenceDeleteContract,
    alertSilenceUpdateContract,
} from '@deployer/bff-contracts/modules/alerts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { notificationActor } from '../../notifications/notifications.actor'
import { AlertRulesSettings } from '../alerts.access'
import { AlertSilencesService } from '../services/alert-silences.service'

const WRITE_ROLES = ['superAdmin', 'admin'] as const

/**
 * Alerts → Silences.
 *
 * Silences are read through the rules overview (one screen, one read); this
 * controller only owns the bounded create/edit/delete. Admins write them; the
 * reason and the end are required by the contract, not by a convention.
 */
@Controller()
export class AlertSilencesController {
    @Implement(alertSilenceCreateContract)
    createSilence() {
        return procedure(alertSilenceCreateContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(AlertRulesSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const silences = yield* AlertSilencesService
                return yield* silences.create(
                    notificationActor(context.auth.requireAuth().user),
                    input
                )
            })
    }

    @Implement(alertSilenceUpdateContract)
    updateSilence() {
        return procedure(alertSilenceUpdateContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(AlertRulesSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const silences = yield* AlertSilencesService
                return yield* silences.update(
                    notificationActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(alertSilenceDeleteContract)
    deleteSilence() {
        return procedure(alertSilenceDeleteContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(AlertRulesSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const silences = yield* AlertSilencesService
                return yield* silences.remove(
                    notificationActor(context.auth.requireAuth().user),
                    input.params.id
                )
            })
    }
}

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    alertRuleCreateContract,
    alertRuleDeleteContract,
    alertRuleDryRunContract,
    alertRuleHistoryContract,
    alertRuleUpdateContract,
    alertRulesOverviewContract,
} from '@deployer/bff-contracts/modules/alerts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { notificationActor } from '../../notifications/notifications.actor'
import { AlertRulesSettings } from '../alerts.access'
import { AlertRulesService } from '../services/alert-rules.service'

const READ_ROLES = ['superAdmin', 'admin', 'operator'] as const
const WRITE_ROLES = ['superAdmin', 'admin'] as const

/**
 * Alerts → Rules.
 *
 * Operators may read the rules so a page they received is explainable; admins
 * own the writes. The overview is also the evaluation point: reading it derives
 * the platform alerts and dispatches them through the ordinary channels, which
 * is what makes a read-triggered platform alert observable.
 */
@Controller()
export class AlertRulesController {
    @Implement(alertRulesOverviewContract)
    rules() {
        return procedure(alertRulesOverviewContract)
            .use(requireAuth())
            .use(requirePlatformRole([...READ_ROLES]))
            .use(accessRequired(AlertRulesSettings.can('read')))
            .effect(function* () {
                const rules = yield* AlertRulesService
                return yield* rules.overview()
            })
    }

    @Implement(alertRuleCreateContract)
    createRule() {
        return procedure(alertRuleCreateContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(AlertRulesSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const rules = yield* AlertRulesService
                return yield* rules.create(
                    notificationActor(context.auth.requireAuth().user),
                    input
                )
            })
    }

    @Implement(alertRuleUpdateContract)
    updateRule() {
        return procedure(alertRuleUpdateContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(AlertRulesSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const rules = yield* AlertRulesService
                return yield* rules.update(
                    notificationActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(alertRuleDryRunContract)
    dryRunRule() {
        return procedure(alertRuleDryRunContract)
            .use(requireAuth())
            .use(requirePlatformRole([...READ_ROLES]))
            .use(accessRequired(AlertRulesSettings.can('read')))
            .effect(function* ({ context, input }) {
                const rules = yield* AlertRulesService
                return yield* rules.dryRun(
                    notificationActor(context.auth.requireAuth().user),
                    input
                )
            })
    }

    @Implement(alertRuleHistoryContract)
    ruleHistory() {
        return procedure(alertRuleHistoryContract)
            .use(requireAuth())
            .use(requirePlatformRole([...READ_ROLES]))
            .use(accessRequired(AlertRulesSettings.can('read')))
            .effect(function* ({ input }) {
                const rules = yield* AlertRulesService
                return yield* rules.history(input.query)
            })
    }

    @Implement(alertRuleDeleteContract)
    deleteRule() {
        return procedure(alertRuleDeleteContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(AlertRulesSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const rules = yield* AlertRulesService
                return yield* rules.remove(
                    notificationActor(context.auth.requireAuth().user),
                    input.params.id
                )
            })
    }
}

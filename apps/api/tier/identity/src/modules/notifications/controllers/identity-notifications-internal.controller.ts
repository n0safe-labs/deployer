import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { NotificationReadRepository } from '../repositories/notification-read.repository'

/**
 * Identity owns the notification, incident, delivery, alert-rule and
 * escalation-policy rows; the BFF verified its caller and reads the raw rows
 * through these internal procedures. Delegated, never public.
 */
const DELEGATED_REASON =
    'identity owns notification_incidents, notification_deliveries, notification_channels, alert_rules, notification_escalation_policies and auth_audit_events; the BFF verified its caller and delegates these read-only admin queries to identity'

@Controller()
export class IdentityNotificationsInternalController {
    @Implement(identityInternalContract.listIncidentRows)
    listIncidentRows() {
        return procedure(identityInternalContract.listIncidentRows)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationReadRepository
                return yield* notifications.listIncidentRows(input)
            })
    }

    @Implement(identityInternalContract.findIncidentRowsByResourceKey)
    findIncidentRowsByResourceKey() {
        return procedure(
            identityInternalContract.findIncidentRowsByResourceKey
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationReadRepository
                return yield* notifications.findIncidentRowsByResourceKey(
                    input.resourceKey
                )
            })
    }

    @Implement(identityInternalContract.listIncidentDeliveries)
    listIncidentDeliveries() {
        return procedure(identityInternalContract.listIncidentDeliveries)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationReadRepository
                return yield* notifications.listIncidentDeliveries(
                    input.incidentRowIds
                )
            })
    }

    @Implement(identityInternalContract.listIncidentAuditEntries)
    listIncidentAuditEntries() {
        return procedure(identityInternalContract.listIncidentAuditEntries)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationReadRepository
                return yield* notifications.listIncidentAuditEntries(
                    input.targetIds
                )
            })
    }

    @Implement(identityInternalContract.listFailedNotificationDeliveries)
    listFailedNotificationDeliveries() {
        return procedure(
            identityInternalContract.listFailedNotificationDeliveries
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationReadRepository
                return yield* notifications.listFailedNotificationDeliveries(
                    input.since
                )
            })
    }

    @Implement(identityInternalContract.listAlertRules)
    listAlertRules() {
        return procedure(identityInternalContract.listAlertRules)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const notifications = yield* NotificationReadRepository
                return yield* notifications.listAlertRules()
            })
    }

    @Implement(identityInternalContract.listEnabledEscalationPolicies)
    listEnabledEscalationPolicies() {
        return procedure(identityInternalContract.listEnabledEscalationPolicies)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const notifications = yield* NotificationReadRepository
                return yield* notifications.listEnabledEscalationPolicies()
            })
    }

    @Implement(identityInternalContract.escalationPolicyNames)
    escalationPolicyNames() {
        return procedure(identityInternalContract.escalationPolicyNames)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationReadRepository
                return yield* notifications.escalationPolicyNames(input.ids)
            })
    }
}

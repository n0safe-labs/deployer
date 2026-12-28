import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityNotificationsInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import {
    AlertRuleRepository,
    NotificationControlRepository,
    NotificationDispatcher,
    NotificationRepository,
    OnCallRepository,
} from '@deployer/shared/core/modules/notifications/index'

/**
 * Identity owns the notification/alert/on-call tables; this peer-only surface
 * delegates the operations the BFF currently calls on the shared repositories
 * and dispatcher to identity's own local instances of those same services. The
 * caller is a verified system actor addressed to `identity`, never a public
 * route. Credentials stay opaque strings on the stored channel row and are
 * never logged here.
 */
const DELEGATED_REASON =
    'identity owns notification channels, deliveries, incidents, preferences, digest queues, maintenance windows, alert rules, silences, on-call schedules/policies/escalations and dispatches them; the BFF verified its caller and delegates these operations to identity'

@Controller()
export class IdentityNotificationsActionsInternalController {
    @Implement(identityNotificationsInternalContract.listChannels)
    listChannels() {
        return procedure(identityNotificationsInternalContract.listChannels)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationRepository
                return yield* notifications.listChannels(input.projectId)
            })
    }

    @Implement(identityNotificationsInternalContract.findChannel)
    findChannel() {
        return procedure(identityNotificationsInternalContract.findChannel)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationRepository
                return yield* notifications.findChannel(input.id)
            })
    }

    @Implement(identityNotificationsInternalContract.createChannel)
    createChannel() {
        return procedure(identityNotificationsInternalContract.createChannel)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationRepository
                return yield* notifications.createChannel(input)
            })
    }

    @Implement(identityNotificationsInternalContract.updateChannel)
    updateChannel() {
        return procedure(identityNotificationsInternalContract.updateChannel)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationRepository
                return yield* notifications.updateChannel(
                    input.id,
                    input.patch
                )
            })
    }

    @Implement(identityNotificationsInternalContract.recordDelivery)
    recordDelivery() {
        return procedure(identityNotificationsInternalContract.recordDelivery)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationRepository
                return yield* notifications.recordDelivery({
                    eventId: input.eventId,
                    channelId: input.channelId,
                    incidentId: input.incidentId,
                    status: input.status,
                    ...(input.ruleId === undefined
                        ? {}
                        : { ruleId: input.ruleId }),
                    ...(input.statusCode === undefined ||
                    input.statusCode === null
                        ? {}
                        : { statusCode: input.statusCode }),
                    ...(input.error === undefined || input.error === null
                        ? {}
                        : { error: input.error }),
                    ...(input.attempts === undefined ||
                    input.attempts === null
                        ? {}
                        : { attempts: input.attempts }),
                })
            })
    }

    @Implement(identityNotificationsInternalContract.listDeliveries)
    listDeliveries() {
        return procedure(identityNotificationsInternalContract.listDeliveries)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationRepository
                return yield* notifications.listDeliveries(input)
            })
    }

    @Implement(identityNotificationsInternalContract.resolveEventContext)
    resolveEventContext() {
        return procedure(
            identityNotificationsInternalContract.resolveEventContext
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationRepository
                return yield* notifications.resolveEventContext(input)
            })
    }

    @Implement(identityNotificationsInternalContract.getPreferences)
    getPreferences() {
        return procedure(identityNotificationsInternalContract.getPreferences)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const control = yield* NotificationControlRepository
                return yield* control.getPreferences(input.userId)
            })
    }

    @Implement(identityNotificationsInternalContract.findUserEmail)
    findUserEmail() {
        return procedure(identityNotificationsInternalContract.findUserEmail)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const control = yield* NotificationControlRepository
                return yield* control.findUserEmail(input.userId)
            })
    }

    @Implement(identityNotificationsInternalContract.upsertPreferences)
    upsertPreferences() {
        return procedure(
            identityNotificationsInternalContract.upsertPreferences
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const control = yield* NotificationControlRepository
                return yield* control.upsertPreferences(
                    input.userId,
                    input.patch,
                    input.at
                )
            })
    }

    @Implement(identityNotificationsInternalContract.listMaintenanceWindows)
    listMaintenanceWindows() {
        return procedure(
            identityNotificationsInternalContract.listMaintenanceWindows
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const control = yield* NotificationControlRepository
                return yield* control.listMaintenanceWindows()
            })
    }

    @Implement(identityNotificationsInternalContract.findMaintenanceWindow)
    findMaintenanceWindow() {
        return procedure(
            identityNotificationsInternalContract.findMaintenanceWindow
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const control = yield* NotificationControlRepository
                return yield* control.findMaintenanceWindow(input.id)
            })
    }

    @Implement(identityNotificationsInternalContract.createMaintenanceWindow)
    createMaintenanceWindow() {
        return procedure(
            identityNotificationsInternalContract.createMaintenanceWindow
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const control = yield* NotificationControlRepository
                return yield* control.createMaintenanceWindow(input)
            })
    }

    @Implement(identityNotificationsInternalContract.updateMaintenanceWindow)
    updateMaintenanceWindow() {
        return procedure(
            identityNotificationsInternalContract.updateMaintenanceWindow
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const control = yield* NotificationControlRepository
                return yield* control.updateMaintenanceWindow(
                    input.id,
                    input.patch,
                    input.at
                )
            })
    }

    @Implement(identityNotificationsInternalContract.deleteMaintenanceWindow)
    deleteMaintenanceWindow() {
        return procedure(
            identityNotificationsInternalContract.deleteMaintenanceWindow
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const control = yield* NotificationControlRepository
                return yield* control.deleteMaintenanceWindow(input.id)
            })
    }

    @Implement(identityNotificationsInternalContract.listAlertRules)
    listAlertRules() {
        return procedure(identityNotificationsInternalContract.listAlertRules)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const rules = yield* AlertRuleRepository
                return yield* rules.listAlertRules()
            })
    }

    @Implement(identityNotificationsInternalContract.findAlertRule)
    findAlertRule() {
        return procedure(identityNotificationsInternalContract.findAlertRule)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const rules = yield* AlertRuleRepository
                return yield* rules.findAlertRule(input.id)
            })
    }

    @Implement(identityNotificationsInternalContract.createAlertRule)
    createAlertRule() {
        return procedure(identityNotificationsInternalContract.createAlertRule)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const rules = yield* AlertRuleRepository
                return yield* rules.createAlertRule(input)
            })
    }

    @Implement(identityNotificationsInternalContract.updateAlertRule)
    updateAlertRule() {
        return procedure(identityNotificationsInternalContract.updateAlertRule)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const rules = yield* AlertRuleRepository
                return yield* rules.updateAlertRule(input.id, input.patch)
            })
    }

    @Implement(identityNotificationsInternalContract.deleteAlertRule)
    deleteAlertRule() {
        return procedure(identityNotificationsInternalContract.deleteAlertRule)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const rules = yield* AlertRuleRepository
                return yield* rules.deleteAlertRule(input.id)
            })
    }

    @Implement(identityNotificationsInternalContract.listAlertSilences)
    listAlertSilences() {
        return procedure(
            identityNotificationsInternalContract.listAlertSilences
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const rules = yield* AlertRuleRepository
                return yield* rules.listAlertSilences()
            })
    }

    @Implement(identityNotificationsInternalContract.findAlertSilence)
    findAlertSilence() {
        return procedure(
            identityNotificationsInternalContract.findAlertSilence
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const rules = yield* AlertRuleRepository
                return yield* rules.findAlertSilence(input.id)
            })
    }

    @Implement(identityNotificationsInternalContract.createAlertSilence)
    createAlertSilence() {
        return procedure(
            identityNotificationsInternalContract.createAlertSilence
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const rules = yield* AlertRuleRepository
                return yield* rules.createAlertSilence(input)
            })
    }

    @Implement(identityNotificationsInternalContract.updateAlertSilence)
    updateAlertSilence() {
        return procedure(
            identityNotificationsInternalContract.updateAlertSilence
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const rules = yield* AlertRuleRepository
                return yield* rules.updateAlertSilence(input.id, input.patch)
            })
    }

    @Implement(identityNotificationsInternalContract.deleteAlertSilence)
    deleteAlertSilence() {
        return procedure(
            identityNotificationsInternalContract.deleteAlertSilence
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const rules = yield* AlertRuleRepository
                return yield* rules.deleteAlertSilence(input.id)
            })
    }

    @Implement(identityNotificationsInternalContract.listAlertRuleStates)
    listAlertRuleStates() {
        return procedure(
            identityNotificationsInternalContract.listAlertRuleStates
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const rules = yield* AlertRuleRepository
                return yield* rules.listAlertRuleStates()
            })
    }

    @Implement(identityNotificationsInternalContract.reconcileAlertRuleStates)
    reconcileAlertRuleStates() {
        return procedure(
            identityNotificationsInternalContract.reconcileAlertRuleStates
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const rules = yield* AlertRuleRepository
                return yield* rules.reconcileAlertRuleStates(input)
            })
    }

    @Implement(
        identityNotificationsInternalContract.listOpenIncidentsByResourcePrefix
    )
    listOpenIncidentsByResourcePrefix() {
        return procedure(
            identityNotificationsInternalContract.listOpenIncidentsByResourcePrefix
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const rules = yield* AlertRuleRepository
                const rows = yield* rules.listOpenIncidentsByResourcePrefix(
                    input.prefix
                )
                return rows.map((row) => ({ ...row }))
            })
    }

    @Implement(identityNotificationsInternalContract.resolveIncident)
    resolveIncident() {
        return procedure(identityNotificationsInternalContract.resolveIncident)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const rules = yield* AlertRuleRepository
                return yield* rules.resolveIncident(input.incidentId)
            })
    }

    @Implement(identityNotificationsInternalContract.listSchedulesWithMembers)
    listSchedulesWithMembers() {
        return procedure(
            identityNotificationsInternalContract.listSchedulesWithMembers
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const onCall = yield* OnCallRepository
                const views = yield* onCall.listSchedulesWithMembers()
                return views.map((view) => ({
                    schedule: { ...view.schedule },
                    members: view.members.map((member) => ({ ...member })),
                }))
            })
    }

    @Implement(identityNotificationsInternalContract.findScheduleWithMembers)
    findScheduleWithMembers() {
        return procedure(
            identityNotificationsInternalContract.findScheduleWithMembers
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                const view = yield* onCall.findScheduleWithMembers(input.id)
                return view === null
                    ? null
                    : {
                          schedule: { ...view.schedule },
                          members: view.members.map((member) => ({
                              ...member,
                          })),
                      }
            })
    }

    @Implement(identityNotificationsInternalContract.createSchedule)
    createSchedule() {
        return procedure(identityNotificationsInternalContract.createSchedule)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.createSchedule(input)
            })
    }

    @Implement(identityNotificationsInternalContract.updateSchedule)
    updateSchedule() {
        return procedure(identityNotificationsInternalContract.updateSchedule)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.updateSchedule(input.id, input.input)
            })
    }

    @Implement(identityNotificationsInternalContract.deleteSchedule)
    deleteSchedule() {
        return procedure(identityNotificationsInternalContract.deleteSchedule)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.deleteSchedule(input.id)
            })
    }

    @Implement(identityNotificationsInternalContract.listOverrides)
    listOverrides() {
        return procedure(identityNotificationsInternalContract.listOverrides)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.listOverrides(input.scheduleId)
            })
    }

    @Implement(identityNotificationsInternalContract.createOverride)
    createOverride() {
        return procedure(identityNotificationsInternalContract.createOverride)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.createOverride(input)
            })
    }

    @Implement(identityNotificationsInternalContract.deleteOverride)
    deleteOverride() {
        return procedure(identityNotificationsInternalContract.deleteOverride)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.deleteOverride(input.id)
            })
    }

    @Implement(identityNotificationsInternalContract.listPoliciesWithSteps)
    listPoliciesWithSteps() {
        return procedure(
            identityNotificationsInternalContract.listPoliciesWithSteps
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const onCall = yield* OnCallRepository
                const views = yield* onCall.listPoliciesWithSteps()
                return views.map((view) => ({
                    policy: { ...view.policy },
                    steps: view.steps.map((step) => ({
                        ...step,
                        channelIds: [...step.channelIds],
                        userIds: [...step.userIds],
                    })),
                }))
            })
    }

    @Implement(identityNotificationsInternalContract.findPolicyWithSteps)
    findPolicyWithSteps() {
        return procedure(
            identityNotificationsInternalContract.findPolicyWithSteps
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                const view = yield* onCall.findPolicyWithSteps(input.id)
                return view === null
                    ? null
                    : {
                          policy: { ...view.policy },
                          steps: view.steps.map((step) => ({
                              ...step,
                              channelIds: [...step.channelIds],
                              userIds: [...step.userIds],
                          })),
                      }
            })
    }

    @Implement(identityNotificationsInternalContract.createPolicy)
    createPolicy() {
        return procedure(identityNotificationsInternalContract.createPolicy)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.createPolicy(input)
            })
    }

    @Implement(identityNotificationsInternalContract.updatePolicy)
    updatePolicy() {
        return procedure(identityNotificationsInternalContract.updatePolicy)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.updatePolicy(input.id, input.input)
            })
    }

    @Implement(identityNotificationsInternalContract.deletePolicy)
    deletePolicy() {
        return procedure(identityNotificationsInternalContract.deletePolicy)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.deletePolicy(input.id)
            })
    }

    @Implement(identityNotificationsInternalContract.listUsers)
    listUsers() {
        return procedure(identityNotificationsInternalContract.listUsers)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.listUsers(input.limit)
            })
    }

    @Implement(identityNotificationsInternalContract.findUsersByIds)
    findUsersByIds() {
        return procedure(identityNotificationsInternalContract.findUsersByIds)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.findUsersByIds(input.ids)
            })
    }

    @Implement(identityNotificationsInternalContract.listOnCallChannels)
    listOnCallChannels() {
        return procedure(
            identityNotificationsInternalContract.listOnCallChannels
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const onCall = yield* OnCallRepository
                return yield* onCall.listChannels()
            })
    }

    @Implement(identityNotificationsInternalContract.listEscalationStates)
    listEscalationStates() {
        return procedure(
            identityNotificationsInternalContract.listEscalationStates
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.listEscalationStates(input.limit)
            })
    }

    @Implement(identityNotificationsInternalContract.listEscalationEvents)
    listEscalationEvents() {
        return procedure(
            identityNotificationsInternalContract.listEscalationEvents
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.listEscalationEvents(input.limit)
            })
    }

    @Implement(
        identityNotificationsInternalContract.acknowledgeEscalationsForResource
    )
    acknowledgeEscalationsForResource() {
        return procedure(
            identityNotificationsInternalContract.acknowledgeEscalationsForResource
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallRepository
                return yield* onCall.acknowledgeEscalationsForResource(
                    input.resourceKey,
                    input.userId,
                    input.at
                )
            })
    }

    @Implement(identityNotificationsInternalContract.dispatchAlert)
    dispatchAlert() {
        return procedure(identityNotificationsInternalContract.dispatchAlert)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const dispatcher = yield* NotificationDispatcher
                return yield* dispatcher.dispatchAlert(input)
            })
    }

    @Implement(identityNotificationsInternalContract.deliverToChannel)
    deliverToChannel() {
        return procedure(
            identityNotificationsInternalContract.deliverToChannel
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const dispatcher = yield* NotificationDispatcher
                return yield* dispatcher.deliverToChannel(input)
            })
    }
}

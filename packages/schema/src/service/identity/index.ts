/**
 * The identity service's own Postgres schema.
 *
 * This barrel names, by table, exactly what identity owns: the tables whose
 * `TABLE_OWNERSHIP` entry is `identity` (a writer is an owner; readers get no table
 * here). The tables are re-exported from wherever they are declared under `global/`,
 * because the schema package is still one package.
 *
 * It exists so a per-service `drizzle-kit generate` can take ONE folder as input
 * and emit the baseline for that service's database — one folder per database. The
 * database split is mandatory: identity has a committed baseline in
 * `migrations/services/identity` covering exactly these tables. The exports are
 * read-only: named table symbols only, so no types or schemas leak in.
 */
export { aiRuntimeControls } from '../../global/platform/ai-runtime-control'
export { aiSuggestions } from '../../global/platform/ai-suggestion'
export { aiUsageEvents } from '../../global/platform/ai-usage'
export {
    accessReviewCampaign,
    accessReviewEvent,
    accessReviewItem,
} from '../../global/identity/access-review'
export {
    analyticsReportConfigs,
    analyticsReports,
} from '../../global/identity/analytics'
export {
    accessRequestVotes,
    accessRequests,
} from '../../global/identity/approval'
export { authAuditEvents } from '../../global/identity/audit'
export {
    authEmailDeliveries,
    authEmailOutbox,
} from '../../global/identity/auth-email'
export {
    account,
    apikey,
    deviceCode,
    passkey,
    platformInvite,
    pushSubscription,
    session,
    twoFactor,
    user,
    userVapidKeys,
    verification,
} from '../../global/identity/auth'
export { authzDecisions } from '../../global/identity/authz-decisions'
export { authzEpoch } from '../../global/identity/authz-epoch'
export { authzGrantConditions } from '../../global/identity/authz-grant-conditions'
export { authzRoleTemplates } from '../../global/identity/authz-role-templates'
export {
    authzGrants,
    authzPolicies,
    authzRoles,
} from '../../global/identity/authz'
export { invitations } from '../../global/identity/invitation'
export { authMfaPolicy } from '../../global/identity/mfa-policy'
export {
    organization,
    organizationInvitation,
    organizationMember,
    organizationRoleBinding,
} from '../../global/identity/organization'
export { roleRules } from '../../global/identity/permissions'
export { analyticsReportDeliveries } from '../../global/identity/report-delivery'
export { roles } from '../../global/identity/role'
export { scimGroups, scimTokens, scimUsers } from '../../global/identity/scim'
export { ssoProviders } from '../../global/identity/sso'
export { stepUpEvents } from '../../global/identity/step-up'
export {
    alertEvaluatorState,
    alertRuleConditionStates,
    alertRuleConditions,
    alertRuleEscalationBindings,
} from '../../global/platform/alert-evaluator'
export {
    alertRuleStates,
    alertRules,
    alertSilences,
    maintenanceWindows,
    notificationChannels,
    notificationDeliveries,
    notificationDigestQueue,
    notificationEscalationEvents,
    notificationEscalationPolicies,
    notificationEscalationSteps,
    notificationIncidentEscalations,
    notificationIncidents,
    notificationPreferences,
    onCallOverrides,
    onCallScheduleMembers,
    onCallSchedules,
} from '../../global/platform/notifications'
export { attentionItems } from '../../global/platform/attention-item'
export {
    chatopsConnections,
    chatopsInvocations,
} from '../../global/platform/chatops-connection'
export {
    notificationRouteAcks,
    notificationRouteAlertRules,
    notificationRouteDigests,
    notificationRoutes,
} from '../../global/platform/notification-route'
export { userLocalePreferences } from '../../global/platform/i18n'
export {
    incidentPostmortemActions,
    incidentPostmortems,
    operationalReports,
} from '../../global/platform/incident-postmortem'
export { oidcWorkloadIdentities } from '../../global/platform/workload-identity'
export {
    statusPageComponents,
    statusPageDeliveries,
    statusPageIncidentUpdates,
    statusPageIncidents,
    statusPageSubscribers,
    statusPages,
} from '../../global/platform/status-page'
export {
    metricIngestState,
    metricRollups,
    metricSamples,
} from '../../global/platform/metric-sample'
export {
    observabilityDashboardPanels,
    observabilityDashboards,
} from '../../global/platform/observability-dashboard'
export {
    billingDunningAttempt,
    billingInvoice,
    billingInvoiceEvent,
    billingInvoiceLine,
} from '../../global/billing/invoice'
export {
    billingAccount,
    billingCheckoutSession,
    billingPaymentMethod,
    billingSubscription,
    billingWebhookEvent,
} from '../../global/billing/account'
export { billingPlanPrice } from '../../global/billing/account'
export {
    budget,
    budgetAlert,
    costCentre,
    costCentreAssignment,
    priceSheet,
    priceSheetRate,
} from '../../global/billing/cost-allocation'

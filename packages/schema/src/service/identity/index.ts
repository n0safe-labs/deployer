/**
 * The identity service's own Postgres schema.
 *
 * This barrel names, by table, exactly what identity owns: the tables whose
 * `TABLE_OWNERSHIP` entry is `identity`, plus the ones it WRITES in `SHARED_TABLES`
 * (a writer is an owner; readers get no table here). The tables are re-exported from
 * wherever they are declared under `global/`, because the schema package is still one
 * package.
 *
 * It exists so a future per-service `drizzle-kit generate` can take ONE folder as input
 * and emit the baseline for that service's database — one folder per database. Nothing
 * consumes it yet: identity has no baseline, and no service is split. The exports are
 * read-only: named table symbols only, so no types or schemas leak in.
 */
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
export {
    serviceAccountMemberships,
    serviceAccountTokens,
    serviceAccounts,
} from '../../global/identity/service-account'
export {
    ssoConfigState,
    ssoDomainVerifications,
    ssoProviders,
    ssoProviderRuntimeState,
} from '../../global/identity/sso'
export { stepUpEvents } from '../../global/identity/step-up'
export { accessElevations } from '../../global/identity/elevation'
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

import { oc } from '@orpc/contract'

import { accessContract } from './modules/access/access'
import { accessReviewExtensionContract } from './modules/access-review/access-review'
import { bffAcmeHttp01Contract } from './modules/acme-http01/acme-http01'
import { bffActivityContract } from './modules/activity'
import { aiContract } from './modules/ai/ai'
import { alertsContract } from './modules/alerts/alerts'
import { maintenanceContract } from './modules/attention/attention'
import { inboxContract } from './modules/attention/inbox'
import { auditStreamContract } from './modules/audit-stream/audit-stream'
import { authContract } from './modules/auth/auth'
import { backupsContract } from './modules/backups/backups'
import { backupDestinationsContract } from './modules/backups/backup-destinations'
import { billingContract } from './modules/billing/billing'
import { briefContract } from './modules/brief'
import { buildServersContract } from './modules/builds/build-servers'
import { bffBuildsContract } from './modules/builds/builds'
import { serviceBuildContract } from './modules/builds/service-build'
import { cdnContract } from './modules/cdn/cdn'
import { chatopsContract } from './modules/chatops/chatops'
import { bffCommentsContract } from './modules/comments'
import { configContract } from './modules/config/config'
import { flagsContract } from './modules/config/flags'
import { settingsContract } from './modules/config/settings'
import { systemContract } from './modules/config/system'
import { upgradeContract } from './modules/config/upgrade'
import { bffConfigRepoContract } from './modules/config-repo/config-repo'
import { connectorsContract } from './modules/connectors/connectors'
import { containersContract } from './modules/containers/containers'
import { dockerCleanupBffContract } from './modules/containers/docker-cleanup'
import { bffStacksContract } from './modules/containers/stacks'
import { databasesContract } from './modules/databases/databases'
import { bffDeclarativeContract } from './modules/declarative/declarative'
import { devSessionsBffContract } from './modules/dev-sessions'
import { diagnosticsContract } from './modules/diagnostics'
import { edgeContract } from './modules/edge/edge'
import { bffIngressContract } from './modules/edge/ingress'
import { networkContract } from './modules/edge/network'
import { emailContract } from './modules/email/email'
import { environmentsCloneContract } from './modules/environments-clone'
import { environmentsDiffContract } from './modules/environments-diff'
import { bffEnvironmentsMatrixContract } from './modules/environments-matrix'
import { environmentsPauseContract } from './modules/environments-pause'
import { bffClusterSetupContract } from './modules/cluster-setup/contract'
import { bffSafeFaultDrillsContract } from './modules/game-day-drills/contract'
import { bffFailoverExecutionContract } from './modules/failover-execution/contract'
import { fleetContract } from './modules/fleet/fleet'
import { boardContract } from './modules/releases/board'
import { groupAccessContract } from './modules/groups/group-access'
import { groupsContract } from './modules/groups/groups'
import { i18nContract } from './modules/i18n/i18n'
import { identitySsoContract } from './modules/identity/identity-sso'
import { integrationsContract } from './modules/integrations/integrations'
import { kubernetesContract } from './modules/fleet/kubernetes'
import { logDrainsContract } from './modules/logs/log-drains'
import { bffLogsContract } from './modules/logs/logs'
import { bffMeshContract } from './modules/fleet/mesh'
import { releasesContract } from './modules/releases/releases'
import { bffRequestsContract } from './modules/requests/requests'
import { bffRetentionContract } from './modules/retention/retention'
import { runbooksContract } from './modules/runbooks/runbooks'
import { runtimeAppContract } from './modules/runtime-app'
import { runtimeAppGovernanceContract } from './modules/runtime-app/governance'
import { savedViewsContract } from './modules/saved-views'
import { bffScheduleExecutorsContract } from './modules/schedule-executors/schedule-executors'
import { searchContract } from './modules/search'
import { bffSecretRotationContract } from './modules/secret-rotation/secret-rotation'
import { secretsProvidersContract } from './modules/secrets/secrets-providers'
import { serviceHealthContract } from './modules/services/service-health'
import { serviceObservabilityContract } from './modules/services/service-observability'
import { serviceRuntimeContract } from './modules/services/service-runtime'
import { servicesContract } from './modules/services/services'
import { servicesStorageContract } from './modules/services/services-storage'
import { storageContract } from './modules/storage/storage'
import { bffTemplateContract } from './modules/template'
import { uploadsContract } from './modules/uploads/uploads'
import { bffMeteringContract } from './modules/usage/metering'
import { notificationsContract } from './modules/notifications/notifications'
import { onboardingContract } from './modules/onboarding'
import { onCallContract } from './modules/notifications/on-call'
import { organizationsContract } from './modules/identity/organizations'
import { platformAuditContract } from './modules/platform/platform-audit'
import { bffHealthContract } from './modules/health'
import { bffPlatformContract } from './modules/platform/platform-health'
import { metricsContract } from './modules/platform/platform-metrics'
import { projectsContract } from './modules/projects/projects'
import { previewsBffContract } from './modules/previews/previews'
import { provisioningContract } from './modules/fleet/provisioning'
import { registriesContract } from './modules/fleet/registries'
import { statusPageContract } from './modules/platform/status-page'
import { usageContract } from './modules/usage/usage'
import { inboundWebhooksContract } from './modules/webhooks/inbound-webhooks'
import { webhooksContract } from './modules/webhooks/webhooks'
import { workloadIdentityContract } from './modules/identity/workload-identity'
import { monitorsContract } from './modules/monitors/monitors'
import { heartbeatNotificationsContract } from './modules/monitors/heartbeat-notifications'
import { tracesContract } from './modules/traces/traces'
import { statusDomainsContract } from './modules/status-domains/status-domains'
import { statusDomainsRoutingContract } from './modules/status-domains/routing'
import { statusPageAdminContract } from './modules/status-page-admin/status-page-admin'
import { bffSchemaCompatibilityContract } from './modules/schema-compatibility/contract'
import { bffNodeTelemetryContract } from './modules/node-telemetry/node-telemetry'
import { bffRegistryMutationsContract } from './modules/registry-mutations/registry-mutations'

/**
 * The API the new dashboard calls — served by `bff`.
 *
 * Every procedure is SCREEN-shaped: it composes the services that own the data and
 * returns what one screen renders. None forwards a service's response, and none
 * exposes a service namespace — the dashboard never learns the service topology.
 * The template namespace is the same rule: `catalogue` and `detail` are composed
 * edge reads, and the owner procedures it reuses (catalogue writes, migration
 * preview/apply, install) are actions whose rules and access the edge must gate.
 *
 * Routes carry no version prefix: this package IS the new surface, and the old one
 * is deleted at cutover (docs/architecture/bff-migration.md, phase 6).
 */
/**
 * Explicit shape of the composed router.
 *
 * `oc.router` infers the full augmented type, and TypeScript cannot serialize
 * that anonymous graph into a `.d.ts` once the surface grows (TS7056). Naming
 * each member as `typeof <moduleContract>` keeps the declaration emit to a set
 * of references instead of inlining every procedure, while the runtime value is
 * still the real router and every controller keeps `bffContract.<namespace>`.
 */
type BffContractShape = {
    board: typeof boardContract
    groups: typeof groupsContract
    groupAccess: typeof groupAccessContract
    services: typeof servicesContract
    releases: typeof releasesContract
    fleet: typeof fleetContract
    kubernetes: typeof kubernetesContract
    email: typeof emailContract
    mesh: typeof bffMeshContract
    ingress: typeof bffIngressContract
    network: typeof networkContract
    metrics: typeof metricsContract
    access: typeof accessContract
    ai: typeof aiContract
    identitySso: typeof identitySsoContract
    notifications: typeof notificationsContract
    onboarding: typeof onboardingContract
    alerts: typeof alertsContract
    audit: typeof platformAuditContract
    backups: typeof backupsContract
    backupDestinations: typeof backupDestinationsContract
    diagnostics: typeof diagnosticsContract
    devSessions: typeof devSessionsBffContract
    environmentsPause: typeof environmentsPauseContract
    environmentsClone: typeof environmentsCloneContract
    environmentsDiff: typeof environmentsDiffContract
    environmentsMatrix: typeof bffEnvironmentsMatrixContract
    comments: typeof bffCommentsContract
    activity: typeof bffActivityContract
    billing: typeof billingContract
    flags: typeof flagsContract
    runtimeApp: typeof runtimeAppContract
    runtimeAppGovernance: typeof runtimeAppGovernanceContract
    edge: typeof edgeContract
    cdn: typeof cdnContract
    chatops: typeof chatopsContract
    workloadIdentity: typeof workloadIdentityContract
    i18n: typeof i18nContract
    settings: typeof settingsContract
    inbox: typeof inboxContract
    brief: typeof briefContract
    maintenance: typeof maintenanceContract
    organizations: typeof organizationsContract
    integrations: typeof integrationsContract
    onCall: typeof onCallContract
    logDrains: typeof logDrainsContract
    logs: typeof bffLogsContract
    projects: typeof projectsContract
    requests: typeof bffRequestsContract
    webhooks: typeof webhooksContract
    secretsProviders: typeof secretsProvidersContract
    savedViews: typeof savedViewsContract
    search: typeof searchContract
    uploads: typeof uploadsContract
    usage: typeof usageContract
    metering: typeof bffMeteringContract
    provisioning: typeof provisioningContract
    registries: typeof registriesContract
    buildServers: typeof buildServersContract
    builds: typeof bffBuildsContract
    previews: typeof previewsBffContract
    containers: typeof containersContract
    storageBuckets: typeof servicesStorageContract
    storage: typeof storageContract
    databases: typeof databasesContract
    declarative: typeof bffDeclarativeContract
    dockerCleanup: typeof dockerCleanupBffContract
    serviceBuild: typeof serviceBuildContract
    serviceRuntime: typeof serviceRuntimeContract
    serviceObservability: typeof serviceObservabilityContract
    serviceHealth: typeof serviceHealthContract
    statusPage: typeof statusPageContract
    template: typeof bffTemplateContract
    upgrade: typeof upgradeContract
    platform: typeof bffPlatformContract
    health: typeof bffHealthContract
    config: typeof configContract
    auth: typeof authContract
    system: typeof systemContract
    runbooks: typeof runbooksContract
    secretRotation: typeof bffSecretRotationContract
    configRepo: typeof bffConfigRepoContract
    stacks: typeof bffStacksContract
    traces: typeof tracesContract
    connectors: typeof connectorsContract
    monitors: typeof monitorsContract
    heartbeatNotifications: typeof heartbeatNotificationsContract
    retention: typeof bffRetentionContract
    auditStream: typeof auditStreamContract
    accessReviewExtension: typeof accessReviewExtensionContract
    statusPageAdmin: typeof statusPageAdminContract
    statusDomains: typeof statusDomainsContract
    statusDomainsRouting: typeof statusDomainsRoutingContract
    inboundWebhooks: typeof inboundWebhooksContract
    failoverExecution: typeof bffFailoverExecutionContract
    clusterSetup: typeof bffClusterSetupContract
    schemaCompatibility: typeof bffSchemaCompatibilityContract
    safeFaultDrills: typeof bffSafeFaultDrillsContract
    nodeTelemetry: typeof bffNodeTelemetryContract
    scheduleExecutors: typeof bffScheduleExecutorsContract
    registryMutations: typeof bffRegistryMutationsContract
    acmeHttp01: typeof bffAcmeHttp01Contract
}

export const bffContract: BffContractShape = oc.router({
    board: boardContract,
    groups: groupsContract,
    groupAccess: groupAccessContract,
    services: servicesContract,
    releases: releasesContract,
    fleet: fleetContract,
    kubernetes: kubernetesContract,
    email: emailContract,
    mesh: bffMeshContract,
    ingress: bffIngressContract,
    network: networkContract,
    metrics: metricsContract,
    access: accessContract,
    ai: aiContract,
    identitySso: identitySsoContract,
    notifications: notificationsContract,
    onboarding: onboardingContract,
    alerts: alertsContract,
    audit: platformAuditContract,
    backups: backupsContract,
    backupDestinations: backupDestinationsContract,
    diagnostics: diagnosticsContract,
    devSessions: devSessionsBffContract,
    environmentsPause: environmentsPauseContract,
    environmentsClone: environmentsCloneContract,
    environmentsDiff: environmentsDiffContract,
    environmentsMatrix: bffEnvironmentsMatrixContract,
    comments: bffCommentsContract,
    activity: bffActivityContract,
    billing: billingContract,
    flags: flagsContract,
    runtimeApp: runtimeAppContract,
    runtimeAppGovernance: runtimeAppGovernanceContract,
    edge: edgeContract,
    cdn: cdnContract,
    chatops: chatopsContract,
    workloadIdentity: workloadIdentityContract,
    i18n: i18nContract,
    settings: settingsContract,
    inbox: inboxContract,
    brief: briefContract,
    maintenance: maintenanceContract,
    organizations: organizationsContract,
    integrations: integrationsContract,
    onCall: onCallContract,
    logDrains: logDrainsContract,
    logs: bffLogsContract,
    projects: projectsContract,
    requests: bffRequestsContract,
    webhooks: webhooksContract,
    secretsProviders: secretsProvidersContract,
    savedViews: savedViewsContract,
    search: searchContract,
    uploads: uploadsContract,
    usage: usageContract,
    metering: bffMeteringContract,
    provisioning: provisioningContract,
    registries: registriesContract,
    buildServers: buildServersContract,
    builds: bffBuildsContract,
    previews: previewsBffContract,
    containers: containersContract,
    storageBuckets: servicesStorageContract,
    storage: storageContract,
    databases: databasesContract,
    declarative: bffDeclarativeContract,
    dockerCleanup: dockerCleanupBffContract,
    serviceBuild: serviceBuildContract,
    serviceRuntime: serviceRuntimeContract,
    serviceObservability: serviceObservabilityContract,
    serviceHealth: serviceHealthContract,
    statusPage: statusPageContract,
    template: bffTemplateContract,
    upgrade: upgradeContract,
    platform: bffPlatformContract,
    health: bffHealthContract,
    config: configContract,
    auth: authContract,
    system: systemContract,
    runbooks: runbooksContract,
    secretRotation: bffSecretRotationContract,
    configRepo: bffConfigRepoContract,
    stacks: bffStacksContract,
    traces: tracesContract,
    connectors: connectorsContract,
    monitors: monitorsContract,
    heartbeatNotifications: heartbeatNotificationsContract,
    retention: bffRetentionContract,
    auditStream: auditStreamContract,
    accessReviewExtension: accessReviewExtensionContract,
    statusPageAdmin: statusPageAdminContract,
    statusDomains: statusDomainsContract,
    statusDomainsRouting: statusDomainsRoutingContract,
    inboundWebhooks: inboundWebhooksContract,
    failoverExecution: bffFailoverExecutionContract,
    clusterSetup: bffClusterSetupContract,
    schemaCompatibility: bffSchemaCompatibilityContract,
    safeFaultDrills: bffSafeFaultDrillsContract,
    nodeTelemetry: bffNodeTelemetryContract,
    scheduleExecutors: bffScheduleExecutorsContract,
    registryMutations: bffRegistryMutationsContract,
    acmeHttp01: bffAcmeHttp01Contract,
})

export type BffContract = typeof bffContract

export * from './modules/attention/attention'
export * from './modules/environments-clone'
export * from './modules/environments-diff'
export * from './modules/environments-matrix'
export * from './modules/environments-pause'
export * from './modules/builds/builds'
export * from './modules/previews/previews'
export * from './modules/releases/board'
export * from './modules/brief'
export * from './modules/groups/groups'
export * from './modules/groups/group-access'
export * from './modules/services/services'
export * from './modules/schedules/schedules'
export * from './modules/projects/service-schemas'
export * from './modules/releases/releases'
export * from './modules/runbooks/runbooks'
export * from './modules/secret-rotation/secret-rotation'
export * from './modules/fleet/fleet'
export * from './modules/fleet/kubernetes'
export * from './modules/email/email'
export * from './modules/edge/ingress'
export * from './modules/edge/network'
export * from './modules/logs/log-drains'
export * from './modules/logs/logs'
export * from './modules/platform/platform-audit'
export * from './modules/access/access'
export * from './modules/ai/ai'
export * from './modules/identity/identity-sso'
export * from './modules/notifications/notifications'
export * from './modules/onboarding'
export * from './modules/alerts/alerts'
export * from './modules/backups/backups'
export * from './modules/backups/backup-destinations'
export * from './modules/dev-sessions'
export * from './modules/comments'
export * from './modules/activity'
export * from './modules/diagnostics'
export * from './modules/billing/billing'
export * from './modules/config/flags'
export * from './modules/runtime-app'
export * from './modules/runtime-app/governance'
export * from './modules/edge/edge'
export * from './modules/cdn/cdn'
export * from './modules/chatops/chatops'
export * from './modules/identity/workload-identity'
export * from './modules/i18n/i18n'
export * from './modules/config/settings'
export * from './modules/attention/inbox'
export * from './modules/identity/organizations'
export * from './modules/integrations/integrations'
export * from './modules/notifications/on-call'
export * from './modules/projects/projects'
export * from './modules/requests/requests'
export * from './modules/webhooks/webhooks'
export * from './modules/secrets/secrets-providers'
export * from './modules/saved-views'
export * from './modules/search'
export * from './modules/uploads/uploads'
export * from './modules/fleet/provisioning'
// The setup module is the BFF's own (the wizard's client surface and the preflight report it
// renders). The template namespace is the edge's screen contract: two composed reads plus the
// owner procedures that need the edge gate. The project service owns and serves the full
// template contract (`@deployer/project-contracts`).
export * from './modules/setup'
export * from './modules/template'
export * from './modules/usage/usage'
export * from './modules/usage/metering'
export * from './modules/containers/containers'
export * from './modules/databases/databases'
export * from './modules/declarative/declarative'
export * from './modules/services/services-storage'
export * from './modules/storage/storage'
export * from './modules/containers/docker-cleanup'
export * from './modules/fleet/registries'
export * from './modules/builds/build-servers'
export * from './modules/builds/service-build'
export * from './modules/services/service-runtime'
export * from './modules/services/service-observability'
export * from './modules/services/service-health'
export * from './modules/platform/status-page'
export * from './modules/config/upgrade'
export * from './modules/platform/platform-health'
export * from './modules/health'
export * from './modules/platform/platform-metrics'
export * from './modules/config/config'
export * from './modules/auth/auth'
export * from './modules/config/system'
export * from './modules/fleet/mesh'
export * from './modules/config-repo/config-repo'
export * from './modules/containers/stacks'
export * from './modules/traces/traces'
export * from './modules/connectors/connectors'
export * from './modules/monitors/monitors'
export * from './modules/monitors/heartbeat-notifications'
export * from './modules/retention/retention'
export * from './modules/audit-stream/audit-stream'
export * from './modules/access-review/access-review'
export * from './modules/status-page-admin/status-page-admin'
export * from './modules/status-domains/status-domains'
export * from './modules/status-domains/routing'
export * from './modules/webhooks/inbound-webhooks'
export * from './modules/failover-execution'
export * from './modules/cluster-setup'
export * from './modules/schema-compatibility'
export * from './modules/game-day-drills'
export * from './modules/node-telemetry'
export * from './modules/schedule-executors'
export * from './modules/registry-mutations'
export * from './modules/acme-http01'
export * from './version'

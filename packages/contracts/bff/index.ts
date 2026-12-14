import { oc } from '@orpc/contract'

import { accessContract } from './modules/access'
import { aiContract } from './modules/ai'
import { alertsContract } from './modules/alerts'
import { authContract } from './modules/auth'
import { backupsContract } from './modules/backups'
import { bffActivityContract } from './modules/activity'
import { bffCommentsContract } from './modules/comments'
import { devSessionsBffContract } from './modules/dev-sessions'
import { diagnosticsContract } from './modules/diagnostics'
import { environmentsCloneContract } from './modules/environments-clone'
import { environmentsDiffContract } from './modules/environments-diff'
import { bffEnvironmentsMatrixContract } from './modules/environments-matrix'
import { environmentsPauseContract } from './modules/environments-pause'
import { billingContract } from './modules/billing'
import { boardContract } from './modules/board'
import { maintenanceContract } from './modules/attention'
import { briefContract } from './modules/brief'
import { buildServersContract } from './modules/build-servers'
import { bffBuildsContract } from './modules/builds'
import { cdnContract } from './modules/cdn'
import { chatopsContract } from './modules/chatops'
import { configContract } from './modules/config'
import { containersContract } from './modules/containers'
import { databasesContract } from './modules/databases'
import { bffDeclarativeContract } from './modules/declarative'
import { dockerCleanupBffContract } from './modules/docker-cleanup'
import { edgeContract } from './modules/edge'
import { emailContract } from './modules/email'
import { flagsContract } from './modules/flags'
import { fleetContract } from './modules/fleet'
import { groupAccessContract } from './modules/group-access'
import { groupsContract } from './modules/groups'
import { i18nContract } from './modules/i18n'
import { identitySsoContract } from './modules/identity-sso'
import { inboxContract } from './modules/inbox'
import { bffIngressContract } from './modules/ingress'
import { integrationsContract } from './modules/integrations'
import { kubernetesContract } from './modules/kubernetes'
import { logDrainsContract } from './modules/log-drains'
import { bffLogsContract } from './modules/logs'
import { bffMeshContract } from './modules/mesh'
import { bffMeteringContract } from './modules/metering'
import { networkContract } from './modules/network'
import { notificationsContract } from './modules/notifications'
import { onboardingContract } from './modules/onboarding'
import { onCallContract } from './modules/on-call'
import { organizationsContract } from './modules/organizations'
import { platformAuditContract } from './modules/platform-audit'
import { bffHealthContract } from './modules/health'
import { bffPlatformContract } from './modules/platform-health'
import { metricsContract } from './modules/platform-metrics'
import { projectsContract } from './modules/projects'
import { previewsBffContract } from './modules/previews'
import { provisioningContract } from './modules/provisioning'
import { registriesContract } from './modules/registries'
import { releasesContract } from './modules/releases'
import { bffRequestsContract } from './modules/requests'
import { savedViewsContract } from './modules/saved-views'
import { searchContract } from './modules/search'
import { secretsProvidersContract } from './modules/secrets-providers'
import { serviceBuildContract } from './modules/service-build'
import { serviceHealthContract } from './modules/service-health'
import { serviceObservabilityContract } from './modules/service-observability'
import { serviceRuntimeContract } from './modules/service-runtime'
import { servicesContract } from './modules/services'
import { servicesStorageContract } from './modules/services-storage'
import { storageContract } from './modules/storage'
import { settingsContract } from './modules/settings'
import { statusPageContract } from './modules/status-page'
import { systemContract } from './modules/system'
import { bffTemplateContract } from './modules/template'
import { upgradeContract } from './modules/upgrade'
import { uploadsContract } from './modules/uploads'
import { usageContract } from './modules/usage'
import { webhooksContract } from './modules/webhooks'
import { workloadIdentityContract } from './modules/workload-identity'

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
    config: typeof configContract
    auth: typeof authContract
    system: typeof systemContract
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
    config: configContract,
    auth: authContract,
    system: systemContract,
})

export type BffContract = typeof bffContract

export * from './modules/attention'
export * from './modules/environments-clone'
export * from './modules/environments-diff'
export * from './modules/environments-matrix'
export * from './modules/environments-pause'
export * from './modules/builds'
export * from './modules/previews'
export * from './modules/board'
export * from './modules/brief'
export * from './modules/groups'
export * from './modules/group-access'
export * from './modules/services'
export * from './modules/schedules'
export * from './modules/service-schemas'
export * from './modules/releases'
export * from './modules/fleet'
export * from './modules/kubernetes'
export * from './modules/email'
export * from './modules/ingress'
export * from './modules/network'
export * from './modules/log-drains'
export * from './modules/logs'
export * from './modules/platform-audit'
export * from './modules/access'
export * from './modules/ai'
export * from './modules/identity-sso'
export * from './modules/notifications'
export * from './modules/onboarding'
export * from './modules/alerts'
export * from './modules/backups'
export * from './modules/dev-sessions'
export * from './modules/comments'
export * from './modules/activity'
export * from './modules/diagnostics'
export * from './modules/billing'
export * from './modules/flags'
export * from './modules/edge'
export * from './modules/cdn'
export * from './modules/chatops'
export * from './modules/workload-identity'
export * from './modules/i18n'
export * from './modules/settings'
export * from './modules/inbox'
export * from './modules/organizations'
export * from './modules/integrations'
export * from './modules/on-call'
export * from './modules/projects'
export * from './modules/requests'
export * from './modules/webhooks'
export * from './modules/secrets-providers'
export * from './modules/saved-views'
export * from './modules/search'
export * from './modules/uploads'
export * from './modules/provisioning'
// The setup module is the BFF's own (the wizard's client surface and the preflight report it
// renders). The template namespace is the edge's screen contract: two composed reads plus the
// owner procedures that need the edge gate. The project service owns and serves the full
// template contract (`@deployer/project-contracts`).
export * from './modules/setup'
export * from './modules/template'
export * from './modules/usage'
export * from './modules/metering'
export * from './modules/containers'
export * from './modules/databases'
export * from './modules/declarative'
export * from './modules/services-storage'
export * from './modules/storage'
export * from './modules/docker-cleanup'
export * from './modules/registries'
export * from './modules/build-servers'
export * from './modules/service-build'
export * from './modules/service-runtime'
export * from './modules/service-observability'
export * from './modules/service-health'
export * from './modules/status-page'
export * from './modules/upgrade'
export * from './modules/platform-health'
export * from './modules/health'
export * from './modules/platform-metrics'
export * from './modules/config'
export * from './modules/auth'
export * from './modules/system'
export * from './modules/mesh'
export * from './version'

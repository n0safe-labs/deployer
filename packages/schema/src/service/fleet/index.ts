/**
 * The fleet service's own Postgres schema.
 *
 * This barrel names, by table, exactly what fleet owns: the tables whose
 * `TABLE_OWNERSHIP` entry is `fleet`, plus the ones it WRITES in `SHARED_TABLES`
 * (a writer is an owner; readers get no table here). The tables are re-exported from
 * wherever they are declared under `global/`, because the schema package is still one
 * package.
 *
 * It exists so a future per-service `drizzle-kit generate` can take ONE folder as input
 * and emit the baseline for that service's database — one folder per database. Nothing
 * consumes it yet: fleet has no baseline, and no service is split. The exports are
 * read-only: named table symbols only, so no types or schemas leak in.
 *
 * EXCLUDED ON PURPOSE: `health_checks`, `health_check_jobs` and
 * `service_health_configs`. They belong to the health service's own database in this
 * workstream (`src/service/health` re-exports `global/health`). `TABLE_OWNERSHIP` still
 * lists fleet as their writer and must be reconciled when the health database is
 * actually split.
 */
export {
    bitbucketApps,
    bitbucketWebhookEvents,
} from '../../global/fleet/bitbucket-provider'
export { cloudAccounts, cloudServers } from '../../global/fleet/cloud'
export { clusterMigrationState } from '../../global/fleet/cluster-migration-state'
export {
    clusterAdmissionRequests,
    clusterJoinGrants,
    clusterNodeMetrics,
    clusterNodes,
    clusterServerAllocations,
    clusterSigningKeys,
    resourceOwnershipIndex,
} from '../../global/fleet/cluster'
export {
    githubInstallations,
    githubRepositories,
    previewEnvironments,
} from '../../global/fleet/deployment'
export { dnsProviders } from '../../global/fleet/dns-providers'
export {
    giteaApps,
    giteaWebhookEvents,
} from '../../global/fleet/gitea-provider'
export {
    githubApps,
    githubDeploymentRules,
    githubPreviewDeployments,
    githubRepositoryConfigs,
    githubWebhookEvents,
} from '../../global/fleet/github-provider'
export {
    gitlabApps,
    gitlabWebhookEvents,
} from '../../global/fleet/gitlab-provider'
export { nodeNetworkConfig } from '../../global/fleet/node-network-config'
export { regionFailoverDecisions } from '../../global/fleet/region-failover-decision'
export { registries } from '../../global/fleet/registries'
export { trafficPolicyReports } from '../../global/fleet/traffic-policy'
export {
    dockerServiceOperations,
    dockerTaskHistory,
} from '../../global/runtime/docker-runtime-activity'
export { gitProviderConnections } from '../../global/platform/git-provider-connection'
export { pullRequestPreviews } from '../../global/platform/preview-environment'
export { previewStatusChecks } from '../../global/platform/preview-status-check'
export {
    previewAccessStates,
    previewApprovals,
    previewDependencyBindings,
    previewOperatorActions,
    previewSecretBindings,
} from '../../global/platform/preview-environment'
export {
    certificateRenewalAttempts,
    tlsCertificateAssignments,
    tlsCertificateVersions,
    tlsSettings,
} from '../../global/project/domain'
export {
    ingressConfigSnapshots,
    ingressLanePublications,
    ingressRoutes,
    middlewareChainEntries,
    middlewareChains,
    middlewareDefinitions,
    middlewareValues,
    providerTraefikTemplates,
    serviceTraefikTemplates,
    traefikBackups,
    traefikConfigFiles,
    traefikConfigs,
    traefikDomainRoutes,
    traefikMiddleware,
    traefikMiddlewares,
    traefikPlugins,
    traefikSSLCertificates,
    traefikServiceConfigs,
    traefikServiceTargets,
    traefikStaticConfigs,
    traefikStaticFiles,
} from '../../global/traefik/index'

export { nodeDrainStates } from '../../global/fleet/node-drain-state'
export { previewProtectionBindings } from '../../global/platform/preview-environment'
export { cloudAccountValidations } from '../../global/fleet/cloud'
export {
    fleetFailoverAuditEvents,
    fleetFailoverExecutionSteps,
    fleetFailoverExecutions,
    fleetFailoverIdempotencyKeys,
    fleetGameDayDrills,
} from '../../global/fleet/failover-execution'
export {
    nodeTelemetryIngests,
    nodeTelemetrySnapshots,
} from '../../global/fleet/node-telemetry'
export {
    registryMutationOperations,
    registryTagPolicies,
} from '../../global/fleet/registry-mutations'
export {
    acmeHttp01Accounts,
    acmeHttp01Challenges,
    acmeHttp01OrderAttempts,
    acmeHttp01Orders,
} from '../../global/fleet/acme-http01'
export {
    clusterJoinCapabilities,
    clusterSetupSigningKeys,
    clusterSpecRevisions,
} from '../../global/fleet/cluster-setup'
export {
    fleetDriftActions,
    fleetDriftPolicies,
    fleetDriftReports,
} from '../../global/fleet/drift-reconciliation'
export {
    fleetSafeFaultAuditEvents,
    fleetSafeFaultDrills,
    fleetSafeFaultInjections,
    fleetSafeFaultTimeline,
} from '../../global/fleet/game-day-drills'
export {
    drSnapshotManifests,
    drShardReplicas,
    drRepairJobs,
    drRestoreAttestations,
    drRecoveryKits,
    drRecoveryShares,
} from '../../global/fleet/dr-replication'
export { islandModeTransitions } from '../../global/fleet/island-mode'

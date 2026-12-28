/**
 * The fleet service's own Postgres schema.
 *
 * This barrel names, by table, exactly what fleet owns: the tables whose
 * `TABLE_OWNERSHIP` entry is `fleet` (a writer is an owner; readers get no table
 * here). The tables are re-exported from wherever they are declared under `global/`,
 * because the schema package is still one package.
 *
 * It exists so a per-service `drizzle-kit generate` can take ONE folder as input
 * and emit the baseline for that service's database — one folder per database. The
 * database split is mandatory: fleet has a committed baseline in
 * `migrations/services/fleet` covering exactly these tables. The exports are
 * read-only: named table symbols only, so no types or schemas leak in.
 *
 * EXCLUDED ON PURPOSE: `health_checks`, `health_check_jobs` and
 * `service_health_configs` are health-owned and live in `src/service/health`, so they
 * are not in this barrel.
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
export {
    statusCheckConfigs,
    statusCheckSamples,
} from '../../global/fleet/status-checks'
export { trafficPolicyReports } from '../../global/fleet/traffic-policy'
export { gitProviderConnections } from '../../global/platform/git-provider-connection'
export { pullRequestPreviews } from '../../global/platform/preview-environment'
export { previewStatusChecks } from '../../global/platform/preview-status-check'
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

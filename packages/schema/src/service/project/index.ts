/**
 * The project service's own Postgres schema.
 *
 * This barrel names, by table, exactly what project owns: the tables whose
 * `TABLE_OWNERSHIP` entry is `project`, plus the ones it WRITES in `SHARED_TABLES`
 * (a writer is an owner; readers get no table here). The tables are re-exported from
 * wherever they are declared under `global/`, because the schema package is still one
 * package.
 *
 * It exists so a future per-service `drizzle-kit generate` can take ONE folder as input
 * and emit the baseline for that service's database — one folder per database. Nothing
 * consumes it yet: project has no baseline, and no service is split. The exports are
 * read-only: named table symbols only, so no types or schemas leak in.
 */
export { configRevisions } from '../../global/project/config-revision'
export { configRepoConnections } from '../../global/project/config-repo-connection'
export { declarativePlans } from '../../global/project/declarative-plan'
export {
    apiKeys,
    projectCollaborators,
    projects,
    serviceDependencies,
    servicePatches,
    services,
    webhooks,
} from '../../global/project/deployment'
export {
    domainCertificates,
    projectDomains,
    serviceDomainMappings,
} from '../../global/project/domain'
export { environmentMatrixRows } from '../../global/project/environment-matrix'
export {
    environmentAccessLogs,
    environmentServices,
    environmentTemplates,
    environmentVariables,
    environments,
    secretScanFindings,
    serviceEnvironments,
    variableTemplates,
} from '../../global/project/environment'
export { groupDependencies } from '../../global/project/group-dependencies'
export {
    groupBlueprints,
    groupEnvironments,
    groupGrants,
    groupServiceEnvironments,
    groupSettingAllows,
    groupSettings,
    groups,
    networkPolicies,
    serviceBindings,
    servicePorts,
} from '../../global/project/group'
export { projectScanConfig } from '../../global/project/project-scan-config'
export { serviceReleasePolicies } from '../../global/project/release-policy'
export { secretReferences } from '../../global/project/secret-reference'
export { serviceComposeReviews } from '../../global/project/service-compose-review'
export { serviceSettings } from '../../global/project/service-settings'
export {
    deploymentTemplates,
    templateCatalogueState,
    templateInstallations,
} from '../../global/project/template'
export {
    variableGroupAttachments,
    variableGroupVariables,
    variableGroups,
} from '../../global/project/variable-group'
export {
    configFiles,
    domainConfigs,
    routeConfigs,
    serviceConfigReferences,
} from '../../global/traefik/index'

export { projectInvitations } from '../../global/project/invitation'
export { projectTransferOffers } from '../../global/project/transfer-offer'
export {
    resourceCommentMentions,
    resourceCommentRevisions,
    resourceComments,
} from '../../global/project/resource-comment'
export { projectActivityEvents } from '../../global/project/project-activity'
export { watchSubscriptions } from '../../global/project/watch-subscription'
export { templateVerifications } from '../../global/project/template-marketplace'
export {
    templateRegistryEvents,
    templateRegistrySources,
    templateRollouts,
} from '../../global/project/template-marketplace'
export {
    projectConfigRestorePoints,
    projectConfigSnapshots,
} from '../../global/project/project-snapshot'

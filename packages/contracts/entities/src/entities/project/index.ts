export {
    projectCapacityUsageSchema,
    projectSchema,
    projectWithStatsSchema,
} from './core.schema'

export type { ProjectCapacityUsage } from './core.schema'

export {
    DEFAULT_PROJECT_PLAN_ID,
    PROJECT_PLAN_CATALOG,
    PROJECT_PLAN_IDS,
    effectiveEntitlement,
    planEntitlementsSchema,
    projectPlanById,
    projectPlanEntitlements,
    projectPlanIdSchema,
    projectPlanSchema,
} from './plan.schema'

export type {
    PlanEntitlements,
    ProjectPlan,
    ProjectPlanId,
} from './plan.schema'

export {
    projectNetworkConfigSchema,
    serviceNetworkConfigSchema,
    networkDnsRecordTypeSchema,
    networkTlsSchema,
    defaultProjectNetworkConfig,
    defaultServiceNetworkConfig,
    NETWORK_DNS_RECORD_TYPES,
} from './network.schema'

export type {
    ProjectNetworkConfig,
    ServiceNetworkConfig,
    NetworkDnsRecordType,
    NetworkTls,
} from './network.schema'

export {
    projectBaseEnvironmentSettingsSchema,
    projectPreviewEnvironmentSettingsSchema,
    projectDevelopmentEnvironmentSettingsSchema,
    projectEnvironmentSettingsByNameSchema,
    projectGeneralSettingsSchema,
    projectEnvironmentSettingsSchema,
    projectDeploymentSettingsSchema,
    PROJECT_PREVIEW_POLICY_BOUNDS,
    PROJECT_PREVIEW_POLICY_DEFAULTS,
    PROJECT_DEPLOYMENT_CONCURRENCY_DEFAULTS,
    projectSecuritySettingsSchema,
    projectResourceSettingsSchema,
    projectNotificationSettingsSchema,
    projectSettingsSchema,
    projectGeneralConfigSchema,
    projectEnvironmentConfigSchema,
    projectDeploymentConfigSchema,
    projectSecurityConfigSchema,
    projectResourceConfigSchema,
    projectNotificationConfigSchema,
} from './settings.schema'

export type { ProjectSettings } from './settings.schema'

export {
    projectRoleSchema,
    projectAssignableRoleSchema,
    collaboratorSchema,
    inviteCollaboratorSchema,
} from './collaborators.schema'

export {
    environmentTypeSchema,
    environmentStatusSchema,
    environmentRulesSchema,
    projectEnvironmentSchema,
} from './environments.schema'

export type { EnvironmentRules } from './environments.schema'

export {
    serviceEnvironmentLinkSchema,
    serviceEnvironmentLinkInputSchema,
} from './service-environment-link.schema'

export type {
    ServiceEnvironmentLink,
    ServiceEnvironmentLinkInput,
} from './service-environment-link.schema'

// Re-export the environment KIND + TRIGGER primitives (defined in contracts-common)
// so contracts can import them from @/ like the rest.
export {
    environmentKindSchema,
    environmentTriggerSchema,
    environmentTriggerSourceSchema,
    type EnvironmentKind,
    type EnvironmentTrigger,
    type EnvironmentTriggerSource,
} from '@deployer/contracts-common'

export {
    templateVariableSchema,
    variableTemplateSchema,
} from './templates.schema'

export {
    deploymentRuleEventSchema,
    deploymentRuleActionSchema,
    deploymentRulePathConditionsSchema,
    deploymentRuleSchema,
    deploymentRuleCreateSchema,
    deploymentRuleUpdateSchema,
    deploymentScheduleTriggerSchema,
    deploymentTriggerStateSchema,
    tagPatternMatches,
    releaseRuleMatches,
} from './deployment-rule.schema'

export type {
    DeploymentRule,
    DeploymentRuleCreateInput,
    DeploymentRuleUpdateInput,
    DeploymentScheduleTrigger,
    DeploymentTriggerState,
} from './deployment-rule.schema'

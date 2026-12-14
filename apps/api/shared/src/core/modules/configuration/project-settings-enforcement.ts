/**
 * PROJ-080/PROJ-161: the resolver-side list of which `project.settings` keys a
 * consumer actually reads.
 *
 * The flattening of `projectSettingsSchema` into one JSONB blob made it easy to
 * add a setting the API stores and returns but nothing enforces. This table is
 * the single place that answers "does anything act on this value?", so the UI
 * can tag (or hide) the ones that do not instead of implying behaviour.
 *
 * The table is exhaustive by construction: `Record<ProjectSettingKey, …>` is
 * keyed off the contract schema, so adding a setting without classifying it
 * fails type-check, and `project-settings-enforcement.spec.ts` fails the same
 * way at runtime.
 */

import { projectSettingsSchema } from '@deployer/contracts-entities'

/** The exact wording the UI must render on an unenforced control. */
export const NOT_ENFORCED_LABEL = 'Not enforced yet'

export type ProjectSettingKey = keyof typeof projectSettingsSchema.shape

export interface EnforcedProjectSetting {
    readonly enforced: true
    /** The consumer that reads the setting, as `path#symbol`. */
    readonly readBy: string
    /** Whether a project/service config screen renders the setting. */
    readonly visibleInUi: boolean
}

export interface UnenforcedProjectSetting {
    readonly enforced: false
    /** Whether a project/service config screen renders the setting. */
    readonly visibleInUi: boolean
    /** What the UI must say when it renders the control. */
    readonly reason: string
}

export type ProjectSettingEnforcement =
    EnforcedProjectSetting | UnenforcedProjectSetting

export const PROJECT_SETTING_ENFORCEMENT = {
    // ── General ────────────────────────────────────────────────────────────
    defaultBranch: {
        enforced: false,
        visibleInUi: false,
        reason: 'The push trigger uses the repository default branch from the webhook payload, not this field.',
    },
    autoDeployEnabled: {
        enforced: false,
        visibleInUi: false,
        reason: 'The deploy gate reads the environment rule (`environment.rules.autoDeployEnabled`); this project-level value is resolved but never checked.',
    },
    enablePreviewEnvironments: {
        enforced: true,
        readBy: 'apps/api/tier/runtime/src/modules/deployment/services/deployment/deployment.service.ts#buildStateMachineScopeConfig',
        visibleInUi: false,
    },

    // ── Environment variables ──────────────────────────────────────────────
    defaultEnvironmentVariables: {
        enforced: true,
        readBy: 'apps/api/tier/project/src/modules/project/services/environment-variable/environment-variable.service.ts#resolveForService',
        visibleInUi: false,
    },
    productionEnvironmentVariables: {
        enforced: false,
        visibleInUi: false,
        reason: 'Only read back by get/updateEnvironmentConfig; the environment layer stores its own variables, so this map never reaches a workload.',
    },
    stagingEnvironmentVariables: {
        enforced: false,
        visibleInUi: false,
        reason: 'Only read back by get/updateEnvironmentConfig; the environment layer stores its own variables, so this map never reaches a workload.',
    },
    developmentEnvironmentVariables: {
        enforced: false,
        visibleInUi: false,
        reason: 'Only read back by get/updateEnvironmentConfig; the environment layer stores its own variables, so this map never reaches a workload.',
    },

    // ── Deployment ─────────────────────────────────────────────────────────
    autoCleanupDays: {
        enforced: true,
        readBy: 'apps/api/tier/fleet/src/modules/providers/code/github/repositories/preview-environment.repository.ts#findPolicyForService',
        visibleInUi: true,
    },
    maxPreviewEnvironments: {
        enforced: true,
        readBy: 'apps/api/tier/fleet/src/modules/providers/code/github/services/preview-provisioning/preview-provisioning.service.ts#PreviewProvisioningService',
        visibleInUi: true,
    },
    deploymentStrategy: {
        enforced: true,
        readBy: 'apps/api/tier/runtime/src/modules/deployment/services/deployment/deployment.service.ts#buildStateMachineScopeConfig',
        visibleInUi: true,
    },
    healthCheckTimeout: {
        enforced: false,
        visibleInUi: true,
        reason: 'Stored and echoed by the deployment config endpoint; the probe timeout comes from the service health check, not this project value.',
    },
    deploymentTimeout: {
        enforced: true,
        readBy: 'apps/api/tier/runtime/src/modules/deployment/queue/deployment-queue-policy/deployment-queue-policy.ts#resolveDeployTimeoutMs',
        visibleInUi: true,
    },
    maxConcurrentDeployments: {
        enforced: true,
        readBy: 'apps/api/tier/runtime/src/modules/deployment/queue/deployment-queue-concurrency/deployment-queue-concurrency.ts#resolveProjectConcurrencyLimit',
        visibleInUi: true,
    },
    enableRollback: {
        enforced: false,
        visibleInUi: true,
        reason: 'Stored only: rollback availability comes from deployment history, not this flag.',
    },
    requireApprovalForProduction: {
        enforced: false,
        visibleInUi: true,
        reason: 'Resolved into the effective config, but no deploy path checks it; production deploys still start immediately.',
    },
    allowForkPrPreviews: {
        enforced: true,
        readBy: 'apps/api/tier/runtime/src/modules/deployment/services/preview-environment/preview-environment.policy.ts#resolvePreviewEnvironmentPolicy',
        visibleInUi: false,
    },

    // ── Security ───────────────────────────────────────────────────────────
    webhookSecret: {
        enforced: false,
        visibleInUi: false,
        reason: 'No consumer: GitHub webhook auth reads the app-level secret, not this project field.',
    },
    enableHttpsRedirect: {
        enforced: false,
        visibleInUi: true,
        reason: 'Resolved to `effective.routing.forceHttps`, which no route/middleware consumer reads yet.',
    },
    allowedDomains: {
        enforced: false,
        visibleInUi: true,
        reason: 'Stored only: domain and route creation does not consult this list.',
    },
    ipWhitelist: {
        enforced: false,
        visibleInUi: true,
        reason: 'Stored only: no route middleware is generated from this list.',
    },
    enableBasicAuth: {
        enforced: false,
        visibleInUi: true,
        reason: 'Stored only: no route middleware is generated from this flag.',
    },
    basicAuthUsername: {
        enforced: false,
        visibleInUi: false,
        reason: 'No control and no consumer yet; basic auth is not applied to routes.',
    },
    basicAuthPassword: {
        enforced: false,
        visibleInUi: false,
        reason: 'No control and no consumer yet; basic auth is not applied to routes.',
    },

    // ── Resources ──────────────────────────────────────────────────────────
    defaultCpuLimit: {
        enforced: true,
        readBy: 'apps/api/shared/src/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service.ts#toProjectRuntimeConfig',
        visibleInUi: true,
    },
    defaultMemoryLimit: {
        enforced: true,
        readBy: 'apps/api/shared/src/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service.ts#toProjectRuntimeConfig',
        visibleInUi: true,
    },
    defaultStorageLimit: {
        enforced: true,
        readBy: 'apps/api/tier/runtime/src/modules/runners/storage/storage-quota.policy.ts#evaluateStorageQuota',
        visibleInUi: true,
    },
    maxServicesPerProject: {
        enforced: true,
        readBy: 'apps/api/tier/project/src/modules/service/services/service/service.service.ts#ServiceServiceImpl',
        visibleInUi: true,
    },

    // ── Notifications ──────────────────────────────────────────────────────
    enableEmailNotifications: {
        enforced: false,
        visibleInUi: true,
        reason: 'No mail transport exists (OBS-016); the dispatcher only counts recipients.',
    },
    enableSlackNotifications: {
        enforced: true,
        readBy: 'apps/api/shared/src/core/modules/notifications/alert-rules/alert-rules.ts#planAlertRuleChannels',
        visibleInUi: true,
    },
    slackWebhookUrl: {
        enforced: true,
        readBy: 'apps/api/shared/src/core/modules/notifications/alert-rules/alert-rules.ts#planAlertRuleChannels',
        visibleInUi: false,
    },
    emailRecipients: {
        enforced: false,
        visibleInUi: false,
        reason: 'Counted by the alert-rule planner, but no mail transport sends to them (OBS-016).',
    },
    notifyOnDeploymentSuccess: {
        enforced: true,
        readBy: 'apps/api/shared/src/core/modules/notifications/alert-rules/alert-rules.ts#planAlertRuleChannels',
        visibleInUi: true,
    },
    notifyOnDeploymentFailure: {
        enforced: true,
        readBy: 'apps/api/shared/src/core/modules/notifications/alert-rules/alert-rules.ts#planAlertRuleChannels',
        visibleInUi: true,
    },
    notifyOnServiceDown: {
        enforced: true,
        readBy: 'apps/api/shared/src/core/modules/notifications/alert-rules/alert-rules.ts#planAlertRuleChannels',
        visibleInUi: false,
    },

    // ── Runtime quotas ─────────────────────────────────────────────────────
    maxCpuLimit: {
        enforced: true,
        readBy: 'apps/api/tier/runtime/src/modules/metering/quota.policy.ts#projectQuotaFromSettings',
        visibleInUi: true,
    },
    maxMemoryLimit: {
        enforced: true,
        readBy: 'apps/api/tier/runtime/src/modules/metering/quota.policy.ts#projectQuotaFromSettings',
        visibleInUi: true,
    },
    maxReplicasPerService: {
        enforced: true,
        readBy: 'apps/api/tier/runtime/src/modules/metering/quota.policy.ts#projectQuotaFromSettings',
        visibleInUi: true,
    },
    maxStorageBytes: {
        enforced: true,
        readBy: 'apps/api/tier/runtime/src/modules/runners/storage/storage-quota.policy.ts#evaluateStorageQuota',
        visibleInUi: true,
    },

    // ── Contract registry ──────────────────────────────────────────────────
    contracts: {
        enforced: false,
        visibleInUi: false,
        reason: 'Read by the preview-topology resolver, which no deploy path calls yet (PROJ-164).',
    },
} satisfies Record<ProjectSettingKey, ProjectSettingEnforcement>

/**
 * The settings the UI renders that nothing enforces. Each one must carry
 * `NOT_ENFORCED_LABEL`; a test pins the list so a change here is deliberate.
 */
export const UNENFORCED_VISIBLE_SETTINGS: readonly ProjectSettingKey[] = (
    Object.entries(PROJECT_SETTING_ENFORCEMENT) as [
        ProjectSettingKey,
        ProjectSettingEnforcement,
    ][]
)
    .filter(([, setting]) => !setting.enforced && setting.visibleInUi)
    .map(([key]) => key)

export function projectSettingEnforcement(
    key: ProjectSettingKey
): ProjectSettingEnforcement {
    return PROJECT_SETTING_ENFORCEMENT[key]
}

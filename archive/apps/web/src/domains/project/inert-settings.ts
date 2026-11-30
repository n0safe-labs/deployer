/**
 * The one list of settings the UI stores but nothing enforces.
 *
 * Every entry names what reads the field (or why nothing does), so a control
 * can carry an honest "Not enforced yet" badge instead of looking wired. When a
 * consumer lands in `apps/api`, remove the entry here and the badge disappears
 * everywhere at once.
 *
 * Evidence (2026-11-17): each field below is read and written by the project /
 * service configuration services only. No deployment, runner, route or
 * notification consumer reads it.
 */

export const NOT_ENFORCED_LABEL = 'Not enforced yet'

export type InertSettingId =
    | 'deployment.autoCleanupDays'
    | 'deployment.maxPreviewEnvironments'
    | 'deployment.deploymentTimeout'
    | 'deployment.enableRollback'
    | 'deployment.requireApprovalForProduction'
    | 'security.enableBasicAuth'
    | 'security.ipWhitelist'
    | 'security.allowedDomains'
    | 'resources.defaultCpuLimit'
    | 'resources.defaultMemoryLimit'
    | 'resources.defaultStorageLimit'
    | 'resources.maxServicesPerProject'
    | 'notifications.email'
    | 'notifications.slack'
    | 'notifications.deploymentSuccess'
    | 'notifications.deploymentFailure'
    | 'provider.autoSyncEnabled'
    | 'provider.webhookEnabled'

export interface InertSetting {
    id: InertSettingId
    label: string
    reason: string
}

/** Kept as a record so a lookup cannot miss an id. */
export const INERT_SETTINGS: Record<InertSettingId, Omit<InertSetting, 'id'>> =
    {
        'deployment.autoCleanupDays': {
            label: 'Auto cleanup (days)',
            reason: 'Stored only: no cleanup sweep reads this value.',
        },
        'deployment.maxPreviewEnvironments': {
            label: 'Max preview environments',
            reason: 'Stored only: preview creation does not count or cap environments.',
        },
        'deployment.deploymentTimeout': {
            label: 'Deployment timeout',
            reason: 'Stored only: the deploy runner uses its own timeout, not this field.',
        },
        'deployment.enableRollback': {
            label: 'Enable rollback',
            reason: 'Stored only: rollback availability comes from the deployment history, not this flag.',
        },
        'deployment.requireApprovalForProduction': {
            label: 'Require approval for production',
            reason: 'Resolved into the effective config, but no deploy path checks it; production deploys still start immediately.',
        },
        'security.enableBasicAuth': {
            label: 'Basic auth',
            reason: 'Stored only: no route middleware is generated from this flag.',
        },
        'security.ipWhitelist': {
            label: 'IP allow-list',
            reason: 'Stored only: no route middleware is generated from this list.',
        },
        'security.allowedDomains': {
            label: 'Allowed domains',
            reason: 'Stored only: domain and route creation does not consult this list.',
        },
        'resources.defaultCpuLimit': {
            label: 'Default CPU limit',
            reason: 'Stored only: a new service does not copy or apply this limit.',
        },
        'resources.defaultMemoryLimit': {
            label: 'Default memory limit',
            reason: 'Stored only: a new service does not copy or apply this limit.',
        },
        'resources.defaultStorageLimit': {
            label: 'Default storage limit',
            reason: 'Stored only: no quota is applied to a service or volume.',
        },
        'resources.maxServicesPerProject': {
            label: 'Max services per project',
            reason: 'Stored only: service creation does not enforce this quota.',
        },
        'notifications.email': {
            label: 'Email notifications',
            reason: 'Stored only: no mail transport sends project notifications.',
        },
        'notifications.slack': {
            label: 'Slack notifications',
            reason: 'Stored only: no Slack transport sends project notifications.',
        },
        'notifications.deploymentSuccess': {
            label: 'Notify on deploy success',
            reason: 'Stored only: there is no notification sender yet.',
        },
        'notifications.deploymentFailure': {
            label: 'Notify on deploy failure',
            reason: 'Stored only: there is no notification sender yet.',
        },
        'provider.autoSyncEnabled': {
            label: 'Auto sync',
            reason: 'Stored with the provider config; no sync job reads it.',
        },
        'provider.webhookEnabled': {
            label: 'Webhook',
            reason: 'Stored with the provider config; no webhook is registered from it.',
        },
    }

export function inertSetting(id: InertSettingId): InertSetting {
    const entry = INERT_SETTINGS[id]
    return { id, ...entry }
}

export const INERT_SETTING_IDS = Object.keys(
    INERT_SETTINGS
) as readonly InertSettingId[]

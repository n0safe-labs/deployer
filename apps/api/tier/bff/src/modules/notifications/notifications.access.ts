import { defineResource } from '@deployer/nest-effect'

/**
 * The notification screens' access vocabulary.
 *
 * Personal preferences are self-scoped and use `accessSelf`, not a capability:
 * the caller's own session id is the only key the row ever has. Maintenance
 * windows are platform settings, so they reuse the existing `settings`
 * capability (`settings:read` for operators, `settings:manage` for admins)
 * instead of inventing a permission the role catalogue does not know.
 */
export const NotificationMaintenanceSettings = defineResource('settings', {
    scope: 'platform',
})

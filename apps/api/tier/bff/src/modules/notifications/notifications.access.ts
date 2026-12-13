import { defineResource } from '@deployer/nest-effect'

/**
 * The notification screens' access vocabulary.
 *
 * Personal preferences are self-scoped and use `accessSelf`, not a capability:
 * the caller's own session id is the only key the row ever has. Maintenance
 * windows and routing rules are platform settings, so they reuse the existing
 * `settings` capability (`settings:read` for operators, `settings:manage` for
 * admins) instead of inventing a permission the role catalogue does not know.
 */
export const NotificationMaintenanceSettings = defineResource('settings', {
    scope: 'platform',
})

/**
 * Routing rules, acknowledgements and route digests.
 *
 * A separate constant over the SAME capability: routes decide where pages go,
 * so the role gate is the settings one, not a new permission. Acknowledgements
 * and digest flushes are operator actions (a person on call has to be able to
 * stop a page), so they use the read half.
 */
export const NotificationRoutingSettings = defineResource('settings', {
    scope: 'platform',
})

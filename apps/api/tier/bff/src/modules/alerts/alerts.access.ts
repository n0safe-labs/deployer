import { defineResource } from '@deployer/nest-effect'

/**
 * Alerts → rules and silences.
 *
 * They are platform settings (a rule can route a platform alert to a channel the
 * operator configured), so the screen reuses the existing `settings` capability
 * instead of inventing a permission the role catalogue does not know.
 */
export const AlertRulesSettings = defineResource('settings', {
    scope: 'platform',
})

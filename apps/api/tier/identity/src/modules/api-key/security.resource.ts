import { defineResource } from '@deployer/nest-effect'

/**
 * The security-policy screen's vocabulary (`settings:read`, `settings:manage`).
 *
 * The policy is platform-wide configuration, so it uses the same capability as the other settings surfaces rather than a
 * new permission: an operator who may change platform settings may set the factor requirement.
 */
export const SecuritySettings = defineResource('settings', {
    scope: 'platform',
})

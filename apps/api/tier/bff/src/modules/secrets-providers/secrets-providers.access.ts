import { defineResource } from '@deployer/nest-effect'

/**
 * Access vocabulary for platform named-secret values.
 *
 * Metadata reads stay delegated to the runtime; revealing a value is a reveal-risk action guarded by
 * the `platform.secret:reveal` permission at platform scope (in addition to the controller's platform
 * admin role gate, the runtime's own role gate and the BFF critical step-up check).
 */
export const PlatformSecretAccess = defineResource('platform.secret', {
    scope: 'platform',
})

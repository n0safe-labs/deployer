import { defineResource } from '@deployer/nest-effect'

/**
 * Access vocabulary for platform named-secret values.
 *
 * The BFF enforces `platform.secret:reveal` at its edge; the runtime re-checks the same permission
 * at its own boundary before the sealed value is opened, beside the existing platform-admin role gate.
 */
export const PlatformSecretAccess = defineResource('platform.secret', {
    scope: 'platform',
})

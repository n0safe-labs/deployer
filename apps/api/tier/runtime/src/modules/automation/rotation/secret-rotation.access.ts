import { defineResource } from '@deployer/nest-effect'

/**
 * Access vocabulary for revealing a one-time secret-rotation lease credential.
 *
 * The permission is named after the action's risk: `secret:reveal` at platform scope, beside the
 * existing platform-admin role gate (and the BFF's critical step-up gate on the same fan-out).
 */
export const SecretAccess = defineResource('secret', { scope: 'platform' })

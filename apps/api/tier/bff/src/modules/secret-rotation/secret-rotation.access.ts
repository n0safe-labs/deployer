import { defineResource } from '@deployer/nest-effect'

/**
 * Access vocabulary for revealing a one-time secret-rotation lease credential.
 *
 * The BFF gates the reveal on the `secret:reveal` permission at platform scope and a critical
 * passkey step-up before forwarding to the runtime, which re-checks the same permission at its own
 * boundary beside the existing platform-admin role gate.
 */
export const SecretAccess = defineResource('secret', { scope: 'platform' })

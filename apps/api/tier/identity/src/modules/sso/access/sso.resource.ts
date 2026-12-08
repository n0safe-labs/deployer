import { defineResource } from '@deployer/nest-effect'

/**
 * The SSO/SCIM administration surface's vocabulary (`settings:read`, `settings:manage`).
 *
 * The identity service re-checks the same permission in `SsoService` and `ScimTokenService`;
 * declaring it here makes the middleware chain the audited source of truth instead of an
 * undeclared route that every signed-in caller can reach.
 */
export const Settings = defineResource('settings', { scope: 'platform' })

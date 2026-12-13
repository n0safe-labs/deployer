import { defineResource } from '@deployer/nest-effect'

/**
 * The remote build server's configuration is platform settings: `settings:read` is in
 * `platform-read`, `settings:manage` in `platform-admin`. The controller still narrows both to admins/operators.
 */
export const BuildServerSettings = defineResource('settings', {
    scope: 'platform',
})

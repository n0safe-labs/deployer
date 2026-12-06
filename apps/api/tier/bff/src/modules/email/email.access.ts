import { defineResource } from '@deployer/nest-effect'

/**
 * The email settings screen's access vocabulary.
 *
 * Delivery settings are platform settings: `settings:read` is in the
 * platform-read bundle; `settings:manage` is in platform-admin. The controller
 * still narrows both to admins explicitly.
 */
export const EmailSettings = defineResource('settings', { scope: 'platform' })

import { defineResource } from '@deployer/nest-effect'

/**
 * The on-call screen's access vocabulary.
 *
 * Rotations and escalation policies are platform settings, so they reuse the
 * `settings` capability rather than inventing an on-call-only permission that
 * the role catalogue would not know. `settings:read` is in the platform-read
 * bundle; `settings:manage` is in platform-admin. The controller's explicit
 * role check still narrows reads to operators and writes to admins.
 */
export const OnCallSettings = defineResource('settings', {
    scope: 'platform',
})

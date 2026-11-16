import { defineResource } from '@deployer/nest-effect'

/**
 * The role catalogue's vocabulary for access (`role:read`, `role:write`, `role:assign`).
 *
 * Platform scope: custom roles are platform data, edited by administrators.
 */
export const Role = defineResource('role', { scope: 'platform' })

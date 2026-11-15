import { defineResource } from '@deployer/nest-effect'

/**
 * The approval ledger's vocabulary for access (`approval:read`, `approval:approve`).
 *
 * Platform scope: an approval is about a platform action, and `approval:request` is
 * deliberately NOT a resource permission — every signed-in account may ask for what it
 * cannot do (the catalog says so).
 */
export const Approval = defineResource('approval', { scope: 'platform' })

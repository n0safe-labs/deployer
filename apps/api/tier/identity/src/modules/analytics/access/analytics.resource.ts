import { defineResource } from '@deployer/nest-effect'

/**
 * The analytics reads' vocabulary for access (`analytics:read`).
 *
 * Platform scope: the metrics aggregate every project and service, so there is no
 * project lineage to resolve — the platform role is the whole check.
 */
export const Analytics = defineResource('analytics', { scope: 'platform' })

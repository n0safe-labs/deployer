import { defineResource } from '@deployer/nest-effect'

/**
 * The auth audit log's vocabulary for access (`audit:read`, `audit:export`).
 *
 * Platform scope: the audit log is not project data, and the decision is made on the
 * caller's platform role. Keeping the resource next to the controller is what lets the
 * declaration read `Audit.can('export')` instead of a stringly contract annotation.
 */
export const Audit = defineResource('audit', { scope: 'platform' })

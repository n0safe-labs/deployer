import { defineResource } from '@deployer/nest-effect'

/**
 * The platform audit log's access vocabulary.
 *
 * Reading is a platform capability (`audit:read`), the same one the auth audit uses: an auditor
 * may see what the platform did without holding the capability to change any of it.
 */
export const PlatformAudit = defineResource('audit', { scope: 'platform' })

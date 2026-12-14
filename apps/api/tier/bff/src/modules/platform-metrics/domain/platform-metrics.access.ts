import { defineResource } from '@deployer/nest-effect'

/**
 * The platform metrics vocabulary.
 *
 * `analytics:read` is the catalogue's "see platform metrics, usage and
 * activity" capability, held by the platform-read bundle. It gates the summary
 * and the Prometheus scrape; the service legs still enforce their own
 * capabilities, so a narrower caller gets `denied` blocks instead of a
 * fabricated zero.
 */
export const PlatformAnalytics = defineResource('analytics', {
    scope: 'platform',
})

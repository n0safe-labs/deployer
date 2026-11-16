import { defineResource } from '@deployer/nest-effect'

/**
 * The push domain's vocabulary for access (`push:stats`).
 *
 * Platform scope: delivery statistics aggregate every subscriber, so there is no project
 * lineage to resolve — the platform role is the whole check. A caller managing their own
 * devices asks for nothing from this resource; that is `accessSelf`.
 */
export const Push = defineResource('push', { scope: 'platform' })

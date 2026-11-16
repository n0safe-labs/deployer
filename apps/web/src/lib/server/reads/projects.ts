import { cacheLife, cacheTag } from 'next/cache'

import { projectEndpoints } from '@/domains/project/endpoints'

/**
 * One project, cached for THIS request.
 *
 * The projects tree reads the same project on the parent page and on every
 * child's first paint, and several of those renders happen in one request
 * (layout + page + a nested boundary). `'use cache: private'` is the only cache
 * that can do this here: every server read goes through the oRPC cookie link,
 * which awaits `cookies()`, and a shared `'use cache'` cannot touch a request API.
 * A private entry is never shared between requests, so it cannot leak one
 * operator's project to another.
 *
 * `cacheLife('minutes')` because a project's name/settings change rarely while its
 * services and deployments do; the reads that change are not cached.
 */
export async function projectById(id: string) {
    'use cache: private'
    cacheLife('minutes')
    cacheTag(`project:${id}`)
    return projectEndpoints.findById.call({ params: { id } })
}

import { cacheLife, cacheTag } from 'next/cache'

import { providerSchemaEndpoints } from '@/domains/provider-schema/endpoints'

/**
 * The provider and builder catalogues, cached across requests.
 *
 * They are the same rows for every operator who may configure a service, and they
 * change when a provider is added or its schema is edited — not per click. A
 * shared `'use cache'` needs the credential as an ARGUMENT (it cannot read
 * `next/headers`), so the caller passes the request's cookie and the entry is keyed
 * by it: one session's repeat reads hit the cache, and nothing crosses sessions.
 *
 * `cacheLife('hours')` because a schema edit is rare; `cacheTag('provider-schema')`
 * is what an admin write can invalidate.
 */
export async function allProviders(cookie: string) {
    'use cache'
    cacheLife('hours')
    cacheTag('provider-schema')
    return providerSchemaEndpoints.getAllProviders.call(
        {},
        { context: { cookie } }
    )
}

export async function allBuilders(cookie: string) {
    'use cache'
    cacheLife('hours')
    cacheTag('provider-schema')
    return providerSchemaEndpoints.getAllBuilders.call(
        {},
        { context: { cookie } }
    )
}

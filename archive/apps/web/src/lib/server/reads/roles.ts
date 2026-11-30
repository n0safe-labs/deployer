import { cacheLife, cacheTag } from 'next/cache'

import { roleEndpoints } from '@/domains/role/endpoints'

/**
 * The platform role catalogue — the same rows for every operator who may read it.
 *
 * This is a REAL shared-cache read (`'use cache'`, not `: private`), with its own
 * lifetime and tag. It works because the cookie is an ARGUMENT, not a request API
 * read: `'use cache'` cannot touch `next/headers`, so the caller reads the header
 * (`cookieHeader()`), and the read presents it through the oRPC context.
 *
 * `cacheLife('hours')` because roles change when an operator edits them, which
 * `cacheTag('roles')` invalidates; anything shorter would send the same catalogue
 * back to the API on every navigation.
 */
export async function platformRoles(cookie: string) {
    'use cache'
    cacheLife('hours')
    cacheTag('roles')
    return roleEndpoints.list.call(
        { query: { scope: 'platform' } },
        { context: { cookie } }
    )
}

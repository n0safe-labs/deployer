import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { statusDomainsEndpoints, type StatusDomainEndpoints } from './endpoints'

/**
 * Domain mutations invalidate the root's domain list and every detail/history
 * read of the affected domain. Verification/request/install failures also
 * persist state server-side, so hooks invalidate on settle.
 */
type DomainQueryKeyFactories = Pick<
    { [K in keyof StatusDomainEndpoints]: { (): QueryKey; key(): QueryKey } },
    'list' | 'get' | 'status' | 'history'
>

const reads = (keys: DomainQueryKeyFactories): QueryKey[] => [
    keys.list(),
    keys.get(),
    keys.status(),
    keys.history(),
]

export const statusDomainsInvalidations = defineInvalidations(
    statusDomainsEndpoints,
    {
        add: ({ keys }) => reads(keys),
        remove: ({ keys }) => reads(keys),
        verify: ({ keys }) => reads(keys),
        requestCertificate: ({ keys }) => reads(keys),
        installCertificate: ({ keys }) => reads(keys),
    }
)

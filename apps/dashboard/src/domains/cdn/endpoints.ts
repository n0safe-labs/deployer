'use client'

import { cdnOrpc } from './client'

/**
 * The CDN oRPC procedures, flat by operation.
 *
 * `cdnOrpc` is created from the subpath `cdnContract` client, so every
 * procedure — reads and writes alike — already exists as a TanStack Query
 * util (`queryOptions`/`mutationOptions`/`key`/`call`); this record only
 * aliases them under the domain's own names.
 */
export const cdnEndpoints = {
    list: cdnOrpc.list,
    get: cdnOrpc.get,
    create: cdnOrpc.create,
    update: cdnOrpc.update,
    delete: cdnOrpc.delete,
    purge: cdnOrpc.purge,
    purges: cdnOrpc.purges,
    status: cdnOrpc.status,
} as const

export type CdnEndpoints = typeof cdnEndpoints

'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { certificatesEndpoints } from './endpoints'

/**
 * The fresh inventory after a probe. Breadth restored to the pre-migration
 * scope: the whole network namespace (`orpc.network.key()`, formerly
 * `const NETWORK = [orpc.network.key()]`), kept verbatim alongside the
 * certificate inventory's own key so nothing the old scope refreshed is
 * narrowed.
 */
export const certificatesInvalidations = defineInvalidations(
    certificatesEndpoints,
    {
        refreshCertificates: ({ keys }) => [
            keys.certificates(),
            orpc.network.key(),
        ],
    }
)

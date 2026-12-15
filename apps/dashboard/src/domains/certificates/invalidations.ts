'use client'

import type { QueryKey } from '@tanstack/react-query'

import {
    defineInvalidations,
    type KeysOf,
} from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { certificatesEndpoints, type CertificatesEndpoints } from './endpoints'

/**
 * The fresh certificate state after a write. Every mutation invalidates the
 * probe inventory, the managed certificate/assignment/settings/attempt reads
 * and the whole network namespace, matching the previous broad network scope.
 */
function certificateKeys(keys: KeysOf<CertificatesEndpoints>): QueryKey[] {
    return [
        keys.certificates(),
        keys.managedCertificates(),
        keys.certificateAssignments(),
        keys.tlsSettings(),
        keys.certificateAttempts(),
        orpc.network.key(),
    ]
}

export const certificatesInvalidations = defineInvalidations(
    certificatesEndpoints,
    {
        refreshCertificates: ({ keys }) => certificateKeys(keys),
        uploadCertificate: ({ keys }) => certificateKeys(keys),
        assignCertificate: ({ keys }) => certificateKeys(keys),
        revokeCertificate: ({ keys }) => certificateKeys(keys),
        updateTlsSettings: ({ keys }) => certificateKeys(keys),
        checkCertificateReachability: ({ keys }) => certificateKeys(keys),
        issueCertificate: ({ keys }) => certificateKeys(keys),
    }
)

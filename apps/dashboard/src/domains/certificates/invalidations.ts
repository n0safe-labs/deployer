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

/** The order id from a mutation variable (`{ params: { id } }`, `{ id }` or an id string). */
function acmeOrderId(input: unknown): string | null {
    if (typeof input === 'string') {
        return input.trim() === '' ? null : input
    }
    if (typeof input !== 'object' || input === null) return null
    const params = (input as { params?: unknown }).params
    const id =
        params !== null && typeof params === 'object'
            ? (params as { id?: unknown }).id
            : (input as { id?: unknown }).id
    return typeof id === 'string' && id.trim() !== '' ? id : null
}

/**
 * ACME HTTP-01 order writes refresh the list and, when the order id is known,
 * that order's status and attempts ledger. Starting an order has no id yet, so
 * the whole `acmeHttp01` namespace refreshes (list, status and attempts).
 */
function acmeOrderKeys(
    keys: KeysOf<CertificatesEndpoints>,
    id: string | null
): QueryKey[] {
    if (id === null) {
        return [keys.acmeHttp01List(), orpc.acmeHttp01.key()]
    }
    return [
        keys.acmeHttp01List(),
        keys.acmeHttp01Status({ input: { params: { id } } }),
        keys.acmeHttp01Attempts({ input: { params: { id } } }),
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
        acmeHttp01Start: ({ keys }) => acmeOrderKeys(keys, null),
        acmeHttp01Resume: ({ input, keys }) =>
            acmeOrderKeys(keys, acmeOrderId(input)),
        acmeHttp01Cancel: ({ input, keys }) =>
            acmeOrderKeys(keys, acmeOrderId(input)),
        acmeHttp01Retry: ({ input, keys }) =>
            acmeOrderKeys(keys, acmeOrderId(input)),
    }
)

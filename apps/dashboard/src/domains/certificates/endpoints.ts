'use client'

import { orpc } from '@/lib/orpc'

/**
 * The procedures the certificates screen reads and probes, flat by operation.
 *
 * The screen has no namespace of its own: its inventory is the network
 * contract's certificate probe and its domain lists are the groups contract.
 */
export const certificatesEndpoints = {
    groupDomains: orpc.groups.domains,
    certificates: orpc.network.certificates,
    refreshCertificates: orpc.network.refreshCertificates,
} as const

export type CertificatesEndpoints = typeof certificatesEndpoints

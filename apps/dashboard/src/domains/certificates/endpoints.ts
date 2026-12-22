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
    managedCertificates: orpc.network.managedCertificates,
    uploadCertificate: orpc.network.uploadCertificate,
    assignCertificate: orpc.network.assignCertificate,
    revokeCertificate: orpc.network.revokeCertificate,
    certificateAssignments: orpc.network.certificateAssignments,
    tlsSettings: orpc.network.tlsSettings,
    updateTlsSettings: orpc.network.updateTlsSettings,
    checkCertificateReachability: orpc.network.checkCertificateReachability,
    issueCertificate: orpc.network.issueCertificate,
    certificateAttempts: orpc.network.certificateAttempts,
    acmeHttp01Start: orpc.acmeHttp01.start,
    acmeHttp01Resume: orpc.acmeHttp01.resume,
    acmeHttp01Status: orpc.acmeHttp01.status,
    acmeHttp01List: orpc.acmeHttp01.list,
    acmeHttp01Cancel: orpc.acmeHttp01.cancel,
    acmeHttp01Retry: orpc.acmeHttp01.retry,
    acmeHttp01Attempts: orpc.acmeHttp01.attempts,
} as const

export type CertificatesEndpoints = typeof certificatesEndpoints

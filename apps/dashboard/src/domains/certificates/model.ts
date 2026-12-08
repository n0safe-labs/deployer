/**
 * Certificates: the pure parts of the page.
 *
 * The inventory itself comes from the fleet; this module only owns the join to a project group and
 * the words a status is rendered with. Nothing here invents a certificate or a renewal.
 */

import type {
    NetworkCertificate,
    NetworkCertificateStatus,
} from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

export type CertStatus = NetworkCertificateStatus
export type Ownership = 'pending' | 'verified' | 'failed'

/** One domain of a project, as the projects contract reports it. */
export interface DomainRef {
    id: string
    projectId: string
    projectName: string
    /** The group's path, so the owner link lands on the group and not the tree root. */
    groupPath: string
    domain: string
    verification: Ownership
}

/** One inventory row, joined to the group that owns its domain. */
export interface CertificateRow extends NetworkCertificate {
    /** Null when the tree has not read the project that owns this domain. */
    projectName: string | null
    groupPath: string | null
}

export const DAY_MS = 86_400_000

/** Whole days until `notAfter`: 0 means "less than a day left", negative means expired. */
export function daysLeft(
    validUntil: string | null,
    now: number
): number | null {
    if (validUntil === null) return null
    const until = Date.parse(validUntil)
    if (Number.isNaN(until)) return null
    return Math.floor((until - now) / DAY_MS)
}

export const STATUS: Record<CertStatus, { tone: Tone; word: string }> = {
    valid: { tone: 'live', word: 'Valid' },
    expiring: { tone: 'motion', word: 'Expiring' },
    expired: { tone: 'fault', word: 'Expired' },
    missing: { tone: 'idle', word: 'No certificate' },
}

// ─── Failure causes ───────────────────────────────────────────────────────

/**
 * What the last probe's error actually means.
 *
 * The fleet records the transport/TLS reason it got, not an ACME state machine;
 * this maps that reason to the cause an operator can act on. `acme-*` causes are
 * only claimed when the text says so (an order, a challenge, CAA or a rate
 * limit); a bare `handshake failed` stays `tls`. Guessing a cause would send
 * someone to the wrong fix.
 */
export type CertificateFailureCause =
    | 'expired'
    | 'tls'
    | 'dns'
    | 'connection'
    | 'timeout'
    | 'acme-rate-limit'
    | 'acme-caa'
    | 'acme-challenge'
    | 'acme-order'
    | 'unreadable'

export interface CertificateFailure {
    cause: CertificateFailureCause
    /** A short noun phrase for the row. */
    word: string
    /** What to check next. Never a claim that a renewal or an ACME order exists. */
    hint: string
}

const FAILURES: readonly {
    pattern: RegExp
    failure: CertificateFailure
}[] = [
    {
        pattern:
            /rate.?limit|too many (?:failed )?authorizations|too many certificates/iu,
        failure: {
            cause: 'acme-rate-limit',
            word: 'ACME rate limit',
            hint: 'The CA refused more issuance for this name. Wait for the window to pass, then retry.',
        },
    },
    {
        pattern: /\bCAA\b|not permitted by caa/iu,
        failure: {
            cause: 'acme-caa',
            word: 'Blocked by CAA',
            hint: 'A CAA record forbids the issuing CA. Allow the CA in DNS, then retry.',
        },
    },
    {
        pattern:
            /http.?01|dns.?01|challenge|acme|order|authorization|issuance/iu,
        failure: {
            cause: 'acme-challenge',
            word: 'ACME challenge failed',
            hint: 'The certificate authority could not complete the challenge. Check that port 80 or the DNS TXT record is reachable and not proxied.',
        },
    },
    {
        pattern: /expired/iu,
        failure: {
            cause: 'expired',
            word: 'Certificate expired',
            hint: 'The host answered with an expired certificate. Renew it at the edge or replace it, then probe again.',
        },
    },
    {
        pattern: /ENOTFOUND|getaddrinfo|no such host|dns|resolve/iu,
        failure: {
            cause: 'dns',
            word: 'Name did not resolve',
            hint: 'DNS does not answer for this name from this node. Check the record and its nameservers.',
        },
    },
    {
        pattern:
            /ECONNREFUSED|connection refused|connect(?:ion)? (?:failed|reset)/iu,
        failure: {
            cause: 'connection',
            word: 'Connection refused',
            hint: 'Nothing accepted a TLS connection on 443. Check that the domain points here and the edge is running.',
        },
    },
    {
        pattern: /timeout|timed out|ETIMEDOUT/iu,
        failure: {
            cause: 'timeout',
            word: 'Handshake timed out',
            hint: 'The host did not answer in time. Check the network path and that port 443 is open.',
        },
    },
    {
        pattern:
            /self.?signed|unknown authority|unable to verify|certificate.*invalid|tls|handshake/iu,
        failure: {
            cause: 'tls',
            word: 'TLS handshake failed',
            hint: 'The host answered, but not with a usable certificate. Check the edge certificate and the SNI host.',
        },
    },
]

/**
 * The cause of the last failed probe, or null when the row is healthy.
 *
 * A `missing` row always carries a cause: the fleet records why no certificate
 * could be read, and "none" would hide the one fact the row exists to show.
 */
export function certificateFailure(
    row: Pick<NetworkCertificate, 'status' | 'lastError'>
): CertificateFailure | null {
    if (row.status === 'valid' || row.status === 'expiring') return null
    const error = row.lastError ?? ''
    const matched = FAILURES.find((entry) => entry.pattern.test(error))
    if (matched !== undefined) return matched.failure
    return {
        cause: 'unreadable',
        word:
            row.status === 'expired'
                ? 'Certificate expired'
                : 'No certificate read',
        hint:
            error === ''
                ? 'The last probe returned no certificate and no reason. Probe again to retry the handshake.'
                : error,
    }
}

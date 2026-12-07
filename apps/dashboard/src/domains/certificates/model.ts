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

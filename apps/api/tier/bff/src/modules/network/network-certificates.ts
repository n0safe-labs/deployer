import { Effect } from 'effect'

import type { NetworkCertificates } from '@deployer/bff-contracts'

import {
    failureReason,
    toNetworkCertificate,
    type CertificateRow,
} from './network-mappers'

/** The fleet's answer, as much of it as this screen reads. */
type CertificateInventory = { certificates: readonly CertificateRow[] }

/** Was this the fleet saying "you may not"? A refusal is not an outage, and not an empty list. */
function isDenial(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as { code?: unknown; status?: unknown }
    return candidate.code === 'FORBIDDEN' || candidate.status === 403
}

/**
 * Read the certificate inventory, or say why it is empty.
 *
 * ── WHY A REFUSAL IS NOT `notChecked` ───────────────────────────────────────
 * "The fleet did not answer" is fixed by retrying; "your role may not read it" is fixed by someone
 * else. Folding both into one list would tell a person without the capability to retry forever.
 * Both leave the rows empty, never a healthy-looking zero.
 */
export function readCertificateInventory<A extends CertificateInventory, E, R>(
    effect: Effect.Effect<A, E, R>,
    now: Date
): Effect.Effect<NetworkCertificates, never, R> {
    return Effect.matchEffect(effect, {
        onFailure: (error) => {
            const generatedAt = now.toISOString()
            const payload = isDenial(error)
                ? {
                      certificates: [],
                      notChecked: [],
                      denied: ['certificates' as const],
                      detail: null,
                      generatedAt,
                  }
                : {
                      certificates: [],
                      notChecked: ['certificates' as const],
                      denied: [],
                      detail: failureReason(error),
                      generatedAt,
                  }
            return Effect.as(
                Effect.logWarning(
                    `Certificate inventory not read: ${failureReason(error)}`
                ),
                payload
            )
        },
        onSuccess: (listed) =>
            Effect.succeed({
                certificates: listed.certificates.map(toNetworkCertificate),
                notChecked: [],
                denied: [],
                detail: null,
                generatedAt: now.toISOString(),
            }),
    })
}

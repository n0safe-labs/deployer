import type { PlatformAuditVerification } from '@deployer/bff-contracts'
import type { PlatformAuditMetadata } from '@deployer/nest-schema/global/platform/platform-audit'

import { hashPlatformAuditEvent } from './platform-audit.hash'

/**
 * The fields verification needs from a row.
 *
 * Declared structurally rather than importing the table row so a spec can build a tampered row
 * without a database, and so the verifier cannot accidentally use a column it is not hashing.
 */
export type PlatformAuditChainRow = {
    readonly id: number
    readonly occurredAt: Date | string
    readonly actorUserId: string | null
    readonly actorLabel: string
    readonly action: string
    readonly resourceType: string
    readonly resourceId: string | null
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly summary: string
    readonly metadata: PlatformAuditMetadata | null | undefined
    readonly ip: string | null
    readonly userAgent: string | null
    readonly prevHash: string | null
    readonly hash: string
}

function isoOf(value: Date | string): string {
    return value instanceof Date
        ? value.toISOString()
        : new Date(value).toISOString()
}

/**
 * Walk rows in chronological order and report the FIRST one that fails.
 *
 * The checks are ordered so the reason names the cause the operator has to investigate:
 *
 * 1. `hash-mismatch` — the row's own fields no longer hash to `hash` (the row was edited, or a
 *    column was written outside the recorder).
 * 2. `prev-hash-mismatch` — the row is internally consistent but points at a different previous
 *    hash than the row before it (a row between them was deleted or inserted).
 * 3. `missing-chain-start` — the first row in scope claims a predecessor the store does not have.
 *
 * The hash is checked before the link because an edited `prev_hash` changes the row's own hash
 * too; reporting it as "the link is wrong" would point at the neighbouring row instead of the one
 * that was altered.
 */
export function verifyPlatformAuditChain(
    rows: readonly PlatformAuditChainRow[],
    predecessorHash: string | null
): PlatformAuditVerification {
    for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index]
        if (row === undefined) continue

        const expected = hashPlatformAuditEvent({
            occurredAt: row.occurredAt,
            actorUserId: row.actorUserId,
            actorLabel: row.actorLabel,
            action: row.action,
            resourceType: row.resourceType,
            resourceId: row.resourceId,
            projectId: row.projectId,
            serviceId: row.serviceId,
            summary: row.summary,
            metadata: row.metadata,
            ip: row.ip,
            userAgent: row.userAgent,
            prevHash: row.prevHash,
        })
        if (expected !== row.hash) {
            return {
                checked: index + 1,
                ok: false,
                broken: {
                    id: row.id,
                    occurredAt: isoOf(row.occurredAt),
                    action: row.action,
                    reason: 'hash-mismatch',
                },
            }
        }

        const expectedPrev =
            index === 0 ? predecessorHash : (rows[index - 1]?.hash ?? null)
        if (row.prevHash !== expectedPrev) {
            return {
                checked: index + 1,
                ok: false,
                broken: {
                    id: row.id,
                    occurredAt: isoOf(row.occurredAt),
                    action: row.action,
                    reason:
                        index === 0 && predecessorHash === null
                            ? 'missing-chain-start'
                            : 'prev-hash-mismatch',
                },
            }
        }
    }

    return { checked: rows.length, ok: true, broken: null }
}

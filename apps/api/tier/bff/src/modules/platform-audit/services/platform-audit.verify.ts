import type {
    PlatformAuditBrokenReason,
    PlatformAuditVerification,
} from '@deployer/bff-contracts'
import type { PlatformAuditMetadata } from '@deployer/nest-schema/global/platform/platform-audit'

import {
    hashPlatformAuditCheckpoint,
    hashPlatformAuditEvent,
} from './platform-audit.hash'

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

/** The checkpoint fields verification needs, structurally so a spec needs no database. */
export type PlatformAuditCheckpointAnchor = {
    readonly id: number
    readonly createdAt: Date | string
    readonly cutoff: Date | string
    readonly lastPrunedId: number
    readonly lastPrunedHash: string
    readonly prunedCount: number
    readonly checkpointHash: string
    readonly previousCheckpointHash: string | null
}

/** The label a checkpoint failure reports as its `action`; no event row describes it. */
const CHECKPOINT_ACTION = 'audit.prune'

function isoOf(value: Date | string): string {
    return value instanceof Date
        ? value.toISOString()
        : new Date(value).toISOString()
}

/** The hash the row's own fields produce, shared by the walk and the anchor pre-check. */
function hashOf(row: PlatformAuditChainRow): string {
    return hashPlatformAuditEvent({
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
}

function brokenCheckpoint(
    checkpoint: PlatformAuditCheckpointAnchor,
    reason: Extract<
        PlatformAuditBrokenReason,
        | 'checkpoint-hash-mismatch'
        | 'checkpoint-chain-mismatch'
        | 'checkpoint-missing'
    >
): PlatformAuditVerification {
    return {
        checked: 0,
        ok: false,
        broken: {
            id: checkpoint.id,
            occurredAt: isoOf(checkpoint.createdAt),
            action: CHECKPOINT_ACTION,
            reason,
            checkpointId: checkpoint.id,
        },
    }
}

/**
 * Walk rows in chronological order and report the FIRST one that fails.
 *
 * ── CHECKPOINTS FIRST ───────────────────────────────────────────────────────
 * Retention deletes a prefix of the chain, so the retained first event points at a hash whose row
 * is gone. The checkpoint records that hash. Checkpoints are verified before events because they
 * are the evidence the prefix was removed on purpose: accepting an anchor from a checkpoint that
 * itself does not hash correctly would launder a rewritten history.
 *
 * Every loaded checkpoint must hash to `checkpointHash` and point at the previous loaded
 * checkpoint's hash. The repository loads the NEWEST checkpoints up to the verify limit, so a
 * truncated prefix has one uncomparable link: the first loaded checkpoint. It may not be a
 * genesis there (older checkpoints exist) and its claimed predecessor is accepted as unverified;
 * a null predecessor in that position is a rebuilt chain and fails.
 *
 * ── THE EVENT REASONS ───────────────────────────────────────────────────────
 * 1. `hash-mismatch` — the row's own fields no longer hash to `hash` (the row was edited).
 * 2. `prev-hash-mismatch` — the row is internally consistent but points at a different previous
 *    hash than the row before it (a row between them was deleted or inserted).
 * 3. `missing-chain-start` — the first row in scope claims a predecessor the store does not have,
 *    and no checkpoint proves retention removed it.
 * 4. `checkpoint-gap` — checkpoints exist but the newest one does not anchor the oldest retained
 *    event (the wrong prefix was removed, or a checkpoint was dropped).
 *
 * The hash is checked before the link because an edited `prev_hash` changes the row's own hash
 * too; reporting it as "the link is wrong" would point at the neighbouring row instead of the one
 * that was altered.
 */
export function verifyPlatformAuditChain(
    rows: readonly PlatformAuditChainRow[],
    predecessorHash: string | null,
    checkpoints: readonly PlatformAuditCheckpointAnchor[] = [],
    hasOlderCheckpoints = false
): PlatformAuditVerification {
    for (let index = 0; index < checkpoints.length; index += 1) {
        const checkpoint = checkpoints[index]
        if (checkpoint === undefined) continue

        const expected = hashPlatformAuditCheckpoint({
            cutoff: checkpoint.cutoff,
            lastPrunedId: checkpoint.lastPrunedId,
            lastPrunedHash: checkpoint.lastPrunedHash,
            prunedCount: checkpoint.prunedCount,
            previousCheckpointHash: checkpoint.previousCheckpointHash,
        })
        if (expected !== checkpoint.checkpointHash) {
            return brokenCheckpoint(checkpoint, 'checkpoint-hash-mismatch')
        }

        if (index === 0) {
            if (hasOlderCheckpoints) {
                // The load kept only the newest checkpoints, so the first link cannot be
                // compared. It MUST claim a predecessor though: a genesis in the middle of the
                // chain means the older rows were dropped and the chain was rebuilt.
                if (checkpoint.previousCheckpointHash === null) {
                    return brokenCheckpoint(
                        checkpoint,
                        'checkpoint-chain-mismatch'
                    )
                }
            } else if (checkpoint.previousCheckpointHash !== null) {
                return brokenCheckpoint(checkpoint, 'checkpoint-missing')
            }
        } else if (
            checkpoint.previousCheckpointHash !==
            checkpoints[index - 1]?.checkpointHash
        ) {
            return brokenCheckpoint(checkpoint, 'checkpoint-chain-mismatch')
        }
    }

    const first = rows[0]
    let anchorHash = predecessorHash

    if (
        first !== undefined &&
        predecessorHash === null &&
        first.prevHash !== null
    ) {
        const newest = checkpoints[checkpoints.length - 1]
        const newestPrunedId = newest?.lastPrunedId
        if (
            newest?.lastPrunedHash === first.prevHash &&
            newestPrunedId !== undefined &&
            newestPrunedId + 1 === first.id
        ) {
            anchorHash = newest.lastPrunedHash
        } else if (checkpoints.length > 0) {
            // The event's own hash is checked before the anchor so an edited `prev_hash` is
            // reported as the edit it is, not as a gap in the checkpoint evidence.
            if (hashOf(first) !== first.hash) {
                return {
                    checked: 1,
                    ok: false,
                    broken: {
                        id: first.id,
                        occurredAt: isoOf(first.occurredAt),
                        action: first.action,
                        reason: 'hash-mismatch',
                    },
                }
            }
            return {
                checked: 0,
                ok: false,
                broken: {
                    id: first.id,
                    occurredAt: isoOf(first.occurredAt),
                    action: first.action,
                    reason: 'checkpoint-gap',
                },
            }
        }
    }

    for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index]
        if (row === undefined) continue

        if (hashOf(row) !== row.hash) {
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
            index === 0 ? anchorHash : (rows[index - 1]?.hash ?? null)
        if (row.prevHash !== expectedPrev) {
            return {
                checked: index + 1,
                ok: false,
                broken: {
                    id: row.id,
                    occurredAt: isoOf(row.occurredAt),
                    action: row.action,
                    reason:
                        index === 0 && anchorHash === null
                            ? 'missing-chain-start'
                            : 'prev-hash-mismatch',
                },
            }
        }
    }

    return { checked: rows.length, ok: true, broken: null }
}

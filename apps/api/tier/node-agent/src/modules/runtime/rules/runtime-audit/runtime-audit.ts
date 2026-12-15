import { createHash } from 'node:crypto'

import type { UnixAuditDecision, UnixAuditEntry } from '@deployer/effect-unix'

/** Version prefix hashed into every audit event, so a field-order change is an explicit migration. */
export const RUNTIME_AUDIT_HASH_VERSION = 'runtime-audit/v1'

/** Version prefix hashed into every checkpoint digest. */
export const RUNTIME_AUDIT_CHECKPOINT_HASH_VERSION =
    'runtime-audit-checkpoint/v1'

/** The previous-hash of the first event. */
export const RUNTIME_AUDIT_GENESIS_HASH = '0'.repeat(64)

/**
 * The safe fields of one runtime audit event (no seq/prev/hash yet).
 *
 * Deliberately only identifiers, request metadata and safe codes: no token,
 * authorization header, raw header map, body, query string, error message or
 * secret can be represented here.
 */
export type RuntimeAuditEventInput = {
    readonly occurredAt: number
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    readonly nodeId: string
    readonly action: string
    readonly procedure: string
    readonly method: string
    readonly pathname: string
    readonly scope: string | null
    readonly decision: UnixAuditDecision
    readonly status: number | null
    readonly errorCode: string | null
    readonly targetHash: string
    readonly requestId: string
}

export type RuntimeAuditEvent = RuntimeAuditEventInput & {
    readonly seq: number
    readonly prevHash: string
    readonly hash: string
}

export type RuntimeAuditCheckpoint = {
    readonly id: number
    readonly headSeq: number
    readonly headHash: string
    readonly digest: string
    readonly createdAt: number
}

export type RuntimeAuditBrokenReason =
    | 'seq-gap'
    | 'prev-link'
    | 'hash-mismatch'
    | 'checkpoint-digest'
    | 'checkpoint-head'
    | 'checkpoint-order'

export type RuntimeAuditVerification = {
    readonly ok: boolean
    readonly checked: number
    readonly headSeq: number
    readonly headHash: string
    readonly firstBroken?: {
        readonly seq: number
        readonly reason: RuntimeAuditBrokenReason
    }
}

/** Explicit allow-listed projection: drops any extra property a caller passed at runtime. */
export function runtimeAuditEventFields(
    input: RuntimeAuditEventInput
): RuntimeAuditEventInput {
    return {
        occurredAt: input.occurredAt,
        workloadId: input.workloadId,
        serviceId: input.serviceId,
        deploymentId: input.deploymentId,
        projectId: input.projectId,
        environment: input.environment,
        nodeId: input.nodeId,
        action: input.action,
        procedure: input.procedure,
        method: input.method,
        pathname: input.pathname,
        scope: input.scope,
        decision: input.decision,
        status: input.status,
        errorCode: input.errorCode,
        targetHash: input.targetHash,
        requestId: input.requestId,
    }
}

/** Maps the transport's immutable audit entry to the node-local event input. */
export function runtimeAuditEventInput(
    entry: UnixAuditEntry
): RuntimeAuditEventInput {
    return runtimeAuditEventFields({
        occurredAt: entry.occurredAt,
        workloadId: entry.workloadId,
        serviceId: entry.serviceId,
        deploymentId: entry.deploymentId,
        projectId: entry.projectId,
        environment: entry.environment,
        nodeId: entry.nodeId,
        action: entry.action,
        procedure: entry.procedure,
        method: entry.method,
        pathname: entry.pathname,
        scope: entry.scope,
        decision: entry.decision,
        status: entry.status,
        errorCode: entry.errorCode,
        targetHash: entry.targetHash,
        requestId: entry.requestId,
    })
}

const sha256 = (value: string): string =>
    createHash('sha256').update(value, 'utf8').digest('hex')

/**
 * Canonical event hash: SHA-256 lowercase hex over a versioned positional
 * JSON array. `hash` itself is excluded; `prevHash` and `seq` are included so
 * editing, reordering or dropping a row breaks the chain.
 */
export function runtimeAuditEventHash(
    event: RuntimeAuditEventInput & {
        readonly seq: number
        readonly prevHash: string
    }
): string {
    return sha256(
        JSON.stringify([
            RUNTIME_AUDIT_HASH_VERSION,
            event.seq,
            event.occurredAt,
            event.workloadId,
            event.serviceId,
            event.deploymentId,
            event.projectId,
            event.environment,
            event.nodeId,
            event.action,
            event.procedure,
            event.method,
            event.pathname,
            event.scope,
            event.decision,
            event.status,
            event.errorCode,
            event.targetHash,
            event.requestId,
            event.prevHash,
        ])
    )
}

/** The digest a checkpoint commits to: the head sequence and head hash. */
export function runtimeAuditCheckpointDigest(input: {
    readonly headSeq: number
    readonly headHash: string
}): string {
    return sha256(
        JSON.stringify([
            RUNTIME_AUDIT_CHECKPOINT_HASH_VERSION,
            input.headSeq,
            input.headHash,
        ])
    )
}

/**
 * Walks the ordered event chain and every checkpoint, reporting the first
 * break. Events must start at seq 1 on the genesis hash, link each previous
 * hash, patch their own fields to their stored hash and have contiguous seqs.
 * Every checkpoint digest must match its fields and its head must still exist
 * in the chain with that hash (so truncation/tampering is caught).
 */
export function verifyRuntimeAudit(
    events: readonly RuntimeAuditEvent[],
    checkpoints: readonly RuntimeAuditCheckpoint[] = []
): RuntimeAuditVerification {
    const ordered = [...events].sort((left, right) => left.seq - right.seq)
    let firstBroken:
        | { readonly seq: number; readonly reason: RuntimeAuditBrokenReason }
        | undefined
    let checked = 0
    let expectedSeq = 1
    let expectedPrev = RUNTIME_AUDIT_GENESIS_HASH
    let headSeq = 0
    let headHash = RUNTIME_AUDIT_GENESIS_HASH
    const bySeq = new Map<number, RuntimeAuditEvent>()

    for (const event of ordered) {
        bySeq.set(event.seq, event)
        if (firstBroken === undefined) {
            checked += 1
            if (event.seq !== expectedSeq) {
                firstBroken = { seq: event.seq, reason: 'seq-gap' }
            } else if (event.prevHash !== expectedPrev) {
                firstBroken = { seq: event.seq, reason: 'prev-link' }
            } else if (runtimeAuditEventHash(event) !== event.hash) {
                firstBroken = { seq: event.seq, reason: 'hash-mismatch' }
            } else {
                expectedSeq = event.seq + 1
                expectedPrev = event.hash
            }
        }
        headSeq = event.seq
        headHash = event.hash
    }

    if (firstBroken === undefined) {
        let lastCheckpointSeq = 0
        for (const checkpoint of [...checkpoints].sort(
            (left, right) => left.id - right.id
        )) {
            if (
                runtimeAuditCheckpointDigest(checkpoint) !== checkpoint.digest
            ) {
                firstBroken = {
                    seq: checkpoint.headSeq,
                    reason: 'checkpoint-digest',
                }
                break
            }
            if (checkpoint.headSeq < lastCheckpointSeq) {
                firstBroken = {
                    seq: checkpoint.headSeq,
                    reason: 'checkpoint-order',
                }
                break
            }
            lastCheckpointSeq = checkpoint.headSeq
            if (checkpoint.headSeq === 0) {
                if (checkpoint.headHash !== RUNTIME_AUDIT_GENESIS_HASH) {
                    firstBroken = { seq: 0, reason: 'checkpoint-head' }
                    break
                }
                continue
            }
            const event = bySeq.get(checkpoint.headSeq)
            if (event === undefined || event.hash !== checkpoint.headHash) {
                firstBroken = {
                    seq: checkpoint.headSeq,
                    reason: 'checkpoint-head',
                }
                break
            }
        }
    }

    return {
        ok: firstBroken === undefined,
        checked,
        headSeq,
        headHash,
        ...(firstBroken === undefined ? {} : { firstBroken }),
    }
}

/** JSONL export ordered by seq; one event per line, no trailing newline. */
export function runtimeAuditEventsToJsonl(
    events: readonly RuntimeAuditEvent[]
): string {
    return [...events]
        .sort((left, right) => left.seq - right.seq)
        .map((event) => JSON.stringify(event))
        .join('\n')
}

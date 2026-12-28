import { createHash } from 'node:crypto'

type PlatformAuditMetadata = {
    readonly method?: string
    readonly path?: string
    readonly status?: number
    readonly changedKeys?: readonly string[]
    readonly reason?: string
}

/**
 * The canonical form of one audit event, and its SHA-256.
 *
 * ── WHY AN ARRAY AND NOT `JSON.stringify(event)` ────────────────────────────
 * JSON object key order is not part of the format; two writers serializing the same event with a
 * different key order would produce different hashes and verification would report tampering
 * where there is none. A positional array fixes the field order, and a version string makes a
 * future change to that order an explicit migration rather than a silent break.
 *
 * ── WHAT IS COVERED ─────────────────────────────────────────────────────────
 * Every column of `platform_audit_events` except `id` and `hash` itself: the actor, the action,
 * the resource ids, the summary, the safe metadata, the address and the previous hash. `id` is
 * insertion order, and `hash` is the result. The previous hash is included, so moving a row (or
 * deleting one) breaks the next link.
 */

export const PLATFORM_AUDIT_HASH_VERSION = 'platform-audit/v1'

export type PlatformAuditHashInput = {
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
}

function isoOf(value: Date | string): string {
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) {
        throw new TypeError('A platform audit event needs a valid occurredAt')
    }
    return date.toISOString()
}

/**
 * The metadata in a stable, allowlisted form.
 *
 * Only the four documented keys survive, and `changedKeys` is de-duplicated, sorted and stripped
 * to strings. This doubles as the sanitizer the recorder uses before insert: a caller that passes
 * a body or a header in metadata cannot make it into a row or a hash.
 *
 * ── WHY `reason` IS NOT IN THIS ARRAY ───────────────────────────────────────
 * A legal-hold row carries the operator's sentence in `metadata.reason`. Appending it here would
 * change the canonical form of EVERY event written before this version, and every one of those
 * rows would fail verification. The same sentence is part of `summary`, which IS hashed, so the
 * evidentiary copy is still covered; the metadata field is a UI convenience.
 */
export function canonicalAuditMetadata(
    metadata: unknown
): readonly (string | number | readonly string[] | null)[] {
    const input =
        metadata !== null && typeof metadata === 'object'
            ? (metadata as Record<string, unknown>)
            : {}
    const method =
        typeof input.method === 'string' ? input.method.slice(0, 16) : null
    const path =
        typeof input.path === 'string' ? input.path.slice(0, 2048) : null
    const status =
        typeof input.status === 'number' &&
        Number.isInteger(input.status) &&
        input.status >= 100 &&
        input.status <= 599
            ? input.status
            : null
    const changedKeys = Array.isArray(input.changedKeys)
        ? [
              ...new Set(
                  input.changedKeys.filter(
                      (key): key is string => typeof key === 'string'
                  )
              ),
          ]
              .map((key) => key.slice(0, 256))
              .sort()
        : null
    return [method, path, status, changedKeys]
}

/** The exact string that is hashed, for a row that is about to be inserted or verified. */
export function canonicalPlatformAuditEvent(
    event: PlatformAuditHashInput
): string {
    return JSON.stringify([
        PLATFORM_AUDIT_HASH_VERSION,
        isoOf(event.occurredAt),
        event.actorUserId,
        event.actorLabel,
        event.action,
        event.resourceType,
        event.resourceId,
        event.projectId,
        event.serviceId,
        event.summary,
        canonicalAuditMetadata(event.metadata),
        event.ip,
        event.userAgent,
        event.prevHash,
    ])
}

/** SHA-256, lowercase hex. */
export function hashPlatformAuditEvent(event: PlatformAuditHashInput): string {
    return createHash('sha256')
        .update(canonicalPlatformAuditEvent(event), 'utf8')
        .digest('hex')
}

/**
 * The checkpoint hash version. Like the event version, a change to the field order is an explicit
 * migration: an old checkpoint must keep verifying, so its canonical form may not silently move.
 */
export const PLATFORM_AUDIT_CHECKPOINT_HASH_VERSION =
    'platform-audit-checkpoint/v1'

/**
 * The fields a retention checkpoint commits to.
 *
 * `previousCheckpointHash` is part of the hash, so checkpoints form a chain of their own: deleting
 * or editing one in the middle breaks the next checkpoint, and dropping the newest leaves the
 * retained first event pointing at a hash no checkpoint proves.
 */
export type PlatformAuditCheckpointFacts = {
    /** The age boundary the prune used. */
    readonly cutoff: Date | string
    /** The highest event id the prune removed. */
    readonly lastPrunedId: number
    /** That event's stored hash; the retained chain's first event points at it. */
    readonly lastPrunedHash: string
    /** How many events the checkpoint covers. */
    readonly prunedCount: number
    /** The previous checkpoint's hash; null only for the first checkpoint. */
    readonly previousCheckpointHash: string | null
}

/** The exact string a checkpoint hash covers: positional, versioned, no object key order. */
export function canonicalPlatformAuditCheckpoint(
    facts: PlatformAuditCheckpointFacts
): string {
    return JSON.stringify([
        PLATFORM_AUDIT_CHECKPOINT_HASH_VERSION,
        isoOf(facts.cutoff),
        facts.lastPrunedId,
        facts.lastPrunedHash,
        facts.prunedCount,
        facts.previousCheckpointHash,
    ])
}

/** SHA-256, lowercase hex, over the canonical checkpoint fields. */
export function hashPlatformAuditCheckpoint(
    facts: PlatformAuditCheckpointFacts
): string {
    return createHash('sha256')
        .update(canonicalPlatformAuditCheckpoint(facts), 'utf8')
        .digest('hex')
}

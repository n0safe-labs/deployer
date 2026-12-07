import {
    hashValue,
    stableStringify,
} from '@/modules/manifest/services/manifest-diff'

/**
 * Canonical, REDACTED config snapshots (PROJ-029).
 *
 * A dashboard mutation snapshots the config it wrote so history can answer
 * "what changed" and "put it back". The snapshot is stored in the ledger, which
 * means it is the one place a secret value must never reach: every value that
 * looks like a credential is replaced by `redacted:sha256:<hash>` — enough to
 * detect a change, useless for reading the credential back.
 *
 * Rollback is therefore PARTIAL BY DESIGN: a redacted leaf keeps whatever the
 * live row holds now, and the caller is told which paths were left alone
 * ({@link redactedPaths}). Restoring a hash as if it were the value would
 * destroy the real secret one write later, which is worse than not restoring it.
 */

/** Prefix that marks a redacted leaf. Stored, never shown in a diff. */
export const REDACTED_PREFIX = 'redacted:sha256:'

/**
 * Key-name policy: a value under one of these names is a credential.
 * Booleans/nulls are exempt — `hasWebhookSecret: true` leaks nothing.
 */
const SECRET_KEY =
    /(secret|password|passwd|token|api[-_]?key|private[-_]?key|credential|webhook[-_]?url|authorization)/i

/** A map whose VALUES are all secrets, e.g. `defaultEnvironmentVariables`. */
const ENV_MAP_KEY = /environmentvariables$/i

export function isRedacted(value: unknown): value is string {
    return typeof value === 'string' && value.startsWith(REDACTED_PREFIX)
}

/** `redacted:sha256:<hex>` — a fingerprint of the value, never the value. */
export function redactedValue(value: unknown): string {
    return `${REDACTED_PREFIX}${hashValue(value)}`
}

function redactedValues(
    values: Record<string, unknown>
): Record<string, unknown> {
    return Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
            key,
            value === null || value === undefined
                ? value
                : redactedValue(value),
        ])
    )
}

/** Deep copy with credential leaves (and env-map values) replaced by a hash. */
export function redactSnapshot(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(redactSnapshot)
    if (value === null || typeof value !== 'object') return value

    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(
        value as Record<string, unknown>
    )) {
        if (entry === undefined) continue
        if (
            ENV_MAP_KEY.test(key) &&
            entry !== null &&
            typeof entry === 'object' &&
            !Array.isArray(entry)
        ) {
            out[key] = redactedValues(entry as Record<string, unknown>)
            continue
        }
        out[key] =
            entry === null || typeof entry === 'boolean'
                ? entry
                : SECRET_KEY.test(key)
                  ? redactedValue(entry)
                  : redactSnapshot(entry)
    }
    return out
}

/** The environment map with ONLY the named secrets redacted (the service seam). */
export function redactEnvironmentMap(
    values: Record<string, string> | null | undefined,
    secretKeys: readonly string[] | null | undefined
): Record<string, string> | null {
    if (values === null || values === undefined) return null
    const secrets = new Set(secretKeys ?? [])
    return Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
            key,
            secrets.has(key) ? redactedValue(value) : value,
        ])
    )
}

/** Hash of a snapshot: the dashboard row's identity. */
export function snapshotHash(snapshot: unknown): string {
    return hashValue(snapshot)
}

// ─── Diff ───────────────────────────────────────────────────────────────────

export type ConfigDiffChange = {
    path: string
    kind: 'added' | 'removed' | 'changed'
    /** True when the value is a credential: before/after are withheld. */
    redacted: boolean
    before: unknown
    after: unknown
}

type Leaf = { path: string; value: unknown }

/** Every primitive leaf, addressed by a dotted/indexed path. */
function flatten(value: unknown, path = ''): Leaf[] {
    if (Array.isArray(value)) {
        return value.flatMap((entry, index) =>
            flatten(entry, `${path}[${String(index)}]`)
        )
    }
    if (value !== null && typeof value === 'object') {
        return Object.entries(value as Record<string, unknown>).flatMap(
            ([key, entry]) =>
                flatten(entry, path === '' ? key : `${path}.${key}`)
        )
    }
    return [{ path, value }]
}

/**
 * Field-level diff of two snapshots. A credential that changed is reported as
 * `changed` with `redacted: true` and no values — the hash is not a value.
 */
export function diffSnapshots(
    before: unknown,
    after: unknown
): ConfigDiffChange[] {
    const left = new Map(flatten(before).map((leaf) => [leaf.path, leaf.value]))
    const right = new Map(flatten(after).map((leaf) => [leaf.path, leaf.value]))
    const paths = [...new Set([...left.keys(), ...right.keys()])].sort()

    const changes: ConfigDiffChange[] = []
    for (const path of paths) {
        const hasLeft = left.has(path)
        const hasRight = right.has(path)
        const leftValue = left.get(path)
        const rightValue = right.get(path)
        if (
            hasLeft &&
            hasRight &&
            stableStringify(leftValue) === stableStringify(rightValue)
        ) {
            continue
        }
        const redacted = isRedacted(leftValue) || isRedacted(rightValue)
        changes.push({
            path,
            kind: !hasLeft ? 'added' : !hasRight ? 'removed' : 'changed',
            redacted,
            before: redacted ? null : (leftValue ?? null),
            after: redacted ? null : (rightValue ?? null),
        })
    }
    return changes
}

/** The paths a snapshot cannot restore because the value is redacted. */
export function redactedPaths(snapshot: unknown, path = ''): string[] {
    if (isRedacted(snapshot)) return path === '' ? [] : [path]
    if (Array.isArray(snapshot)) {
        return snapshot.flatMap((entry, index) =>
            redactedPaths(entry, `${path}[${String(index)}]`)
        )
    }
    if (snapshot !== null && typeof snapshot === 'object') {
        return Object.entries(snapshot as Record<string, unknown>).flatMap(
            ([key, entry]) =>
                redactedPaths(entry, path === '' ? key : `${path}.${key}`)
        )
    }
    return []
}

/**
 * The value to write when restoring `snapshot` over `current`.
 *
 * A redacted leaf keeps `current` (the secret is unknowable from history); an
 * object is rebuilt from the snapshot's keys, so a key added after the revision
 * is dropped — rollback means "the config as it was", not a merge.
 */
export function restoreWithRedaction(
    snapshot: unknown,
    current: unknown
): unknown {
    if (isRedacted(snapshot)) return current ?? null
    if (Array.isArray(snapshot)) {
        const currentArray = Array.isArray(current) ? current : []
        return snapshot.map((entry, index) =>
            restoreWithRedaction(entry, currentArray[index])
        )
    }
    if (snapshot === null || typeof snapshot !== 'object') return snapshot

    const base =
        current !== null &&
        typeof current === 'object' &&
        !Array.isArray(current)
            ? (current as Record<string, unknown>)
            : {}
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(
        snapshot as Record<string, unknown>
    )) {
        out[key] = restoreWithRedaction(entry, base[key])
    }
    return out
}

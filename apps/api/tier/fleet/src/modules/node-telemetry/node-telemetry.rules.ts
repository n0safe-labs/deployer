import { createHash } from 'node:crypto'

import {
    NODE_TELEMETRY_INGEST_AUDIENCE,
    NODE_TELEMETRY_MAX_REDACTED_FIELDS,
    NODE_TELEMETRY_SOURCE,
    NODE_TELEMETRY_TTL_MS,
    nodeTelemetryIdempotencyKeyMatches,
} from '@deployer/fleet-contracts/modules/node-telemetry/schemas'

import type {
    NodeTelemetryAgentActor,
    NodeTelemetryFreshnessResult,
} from './node-telemetry.ports'

const SENSITIVE_KEY =
    /(api[-_]?key|token|secret|password|passwd|authorization|cookie|private[-_]?key|credential|^env$|environment|session)/i

const MAX_REDACTION_DEPTH = 32

export function isSensitiveTelemetryKey(key: string): boolean {
    return SENSITIVE_KEY.test(key)
}

function redactValue(
    value: unknown,
    path: string,
    redacted: string[],
    depth: number,
    seen: WeakSet<object>
): unknown {
    if (depth > MAX_REDACTION_DEPTH) return null
    if (Array.isArray(value)) {
        if (seen.has(value)) return null
        seen.add(value)
        return value.map((entry, index) =>
            redactValue(
                entry,
                `${path}[${String(index)}]`,
                redacted,
                depth + 1,
                seen
            )
        )
    }
    if (value !== null && typeof value === 'object') {
        if (seen.has(value)) return null
        seen.add(value)
        const output: Record<string, unknown> = {}
        for (const [key, entry] of Object.entries(
            value as Record<string, unknown>
        )) {
            const entryPath = path === '' ? key : `${path}.${key}`
            if (key !== 'redactedFields' && isSensitiveTelemetryKey(key)) {
                if (
                    redacted.length < NODE_TELEMETRY_MAX_REDACTED_FIELDS &&
                    !redacted.includes(entryPath)
                ) {
                    redacted.push(entryPath)
                }
                continue
            }
            output[key] = redactValue(
                entry,
                entryPath,
                redacted,
                depth + 1,
                seen
            )
        }
        return output
    }
    return value
}

/**
 * Remove unexpected secret-bearing keys from a telemetry payload and record
 * their paths. The caller still validates the result with the strict schema,
 * so non-sensitive unknown fields remain refused.
 */
export function redactSensitiveKeys(value: unknown): {
    readonly value: unknown
    readonly redactedFields: string[]
} {
    const redacted: string[] = []
    return {
        value: redactValue(value, '', redacted, 0, new WeakSet()),
        redactedFields: redacted.slice(0, NODE_TELEMETRY_MAX_REDACTED_FIELDS),
    }
}

function canonicalValue(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((entry) => canonicalValue(entry))
    if (value !== null && typeof value === 'object') {
        const output: Record<string, unknown> = {}
        for (const key of Object.keys(value).sort()) {
            const entry = (value as Record<string, unknown>)[key]
            if (entry !== undefined) output[key] = canonicalValue(entry)
        }
        return output
    }
    return value
}

/** Deterministic JSON for hashing/payload size: object keys sorted recursively. */
export function canonicalJson(value: unknown): string {
    return JSON.stringify(canonicalValue(value))
}

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function payloadHashOf(payload: unknown): string {
    return sha256Hex(canonicalJson(payload))
}

export function payloadBytesOf(payload: unknown): number {
    return Buffer.byteLength(canonicalJson(payload), 'utf8')
}

export function boundedErrorText(cause: unknown, max = 1000): string {
    const text =
        cause instanceof Error
            ? cause.message
            : typeof cause === 'object' &&
                cause !== null &&
                'message' in cause &&
                typeof (cause as { message?: unknown }).message === 'string'
              ? (cause as { message: string }).message
              : String(cause)
    const trimmed = text.trim()
    const bounded = trimmed.length === 0 ? 'unknown error' : trimmed
    return bounded.length > max ? `${bounded.slice(0, max - 1)}…` : bounded
}

const ORG_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

export function resolveAgentActor(actor: NodeTelemetryAgentActor):
    | {
          readonly ok: true
          readonly nodeId: string
          readonly organizationId: string
          readonly agentIdentity: string
      }
    | { readonly ok: false; readonly code: string; readonly reason: string } {
    if (actor.source !== NODE_TELEMETRY_SOURCE) {
        return {
            ok: false,
            code: 'agent_identity_invalid',
            reason: `The system actor source '${actor.source}' is not the node agent.`,
        }
    }
    if (actor.aud !== NODE_TELEMETRY_INGEST_AUDIENCE) {
        return {
            ok: false,
            code: 'agent_identity_invalid',
            reason: 'The system actor claim is not addressed to the fleet service.',
        }
    }
    const nodeId = actor.subject?.trim() ?? ''
    if (nodeId.length === 0 || nodeId.length > 200) {
        return {
            ok: false,
            code: 'agent_identity_invalid',
            reason: 'The system actor claim does not name a node (subject).',
        }
    }
    const organizationId = actor.deliveryId?.trim() ?? ''
    if (!ORG_ID.test(organizationId)) {
        return {
            ok: false,
            code: 'unknown_organization',
            reason: 'The system actor claim does not carry a valid organization binding.',
        }
    }
    return {
        ok: true,
        nodeId,
        organizationId,
        agentIdentity: `system-actor:${actor.source}:${nodeId}`,
    }
}

export function idempotencyMatchesHash(
    idempotencyKey: string,
    payloadHash: string
): boolean {
    return nodeTelemetryIdempotencyKeyMatches(idempotencyKey, payloadHash)
}

export type FreshnessSnapshot = {
    readonly collectedAt: Date
    readonly receivedAt: Date
    readonly staleAfter: Date
    readonly expiresAt: Date
}

const ttlLabel = (ttlMs: number): string => {
    const minutes = Math.round(ttlMs / 60_000)
    return minutes >= 1 ? `${String(minutes)} minutes` : `${String(ttlMs)} ms`
}

const ageLabel = (ms: number): string => {
    const seconds = Math.max(0, Math.round(ms / 1000))
    if (seconds < 60) return `${String(seconds)}s`
    const minutes = Math.round(seconds / 60)
    if (minutes < 60) return `${String(minutes)}m`
    const hours = Math.round(minutes / 60)
    if (hours < 48) return `${String(hours)}h`
    return `${String(Math.round(hours / 24))}d`
}

/**
 * Staleness is evaluated from persisted timestamps and the server clock:
 * expired snapshots are unknown (not a valid inventory), snapshots whose
 * receivedAt or collectedAt aged past TTL are stale, and only a valid snapshot
 * inside the window is fresh.
 */
export function freshnessForSnapshot(
    snapshot: FreshnessSnapshot,
    nowMs: number,
    ttlMs: number = NODE_TELEMETRY_TTL_MS
): NodeTelemetryFreshnessResult {
    const expiresMs = snapshot.expiresAt.getTime()
    if (!Number.isFinite(expiresMs) || nowMs > expiresMs) {
        return {
            availability: 'unknown',
            freshness: 'unknown',
            staleReason: `The telemetry snapshot expired at ${snapshot.expiresAt.toISOString()}; waiting for a new node-agent report.`,
        }
    }
    const window = ttlLabel(ttlMs)
    const reasons: string[] = []
    const receivedAge = nowMs - snapshot.receivedAt.getTime()
    const collectedAge = nowMs - snapshot.collectedAt.getTime()
    if (!Number.isFinite(receivedAge) || receivedAge > ttlMs) {
        reasons.push(
            `received ${ageLabel(receivedAge)} ago exceeds the ${window} freshness window`
        )
    }
    if (!Number.isFinite(collectedAge) || collectedAge > ttlMs) {
        reasons.push(
            `collected ${ageLabel(collectedAge)} ago exceeds the ${window} freshness window`
        )
    }
    if (nowMs > snapshot.staleAfter.getTime()) {
        reasons.push(`stale since ${snapshot.staleAfter.toISOString()}`)
    }
    if (reasons.length > 0) {
        return {
            availability: 'inventory',
            freshness: 'stale',
            staleReason: `The last telemetry snapshot is stale: ${reasons.join('; ')}.`,
        }
    }
    return { availability: 'inventory', freshness: 'fresh', staleReason: null }
}

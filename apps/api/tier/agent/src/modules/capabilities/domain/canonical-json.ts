import { createHash, randomUUID } from 'node:crypto'

import type { JsonObject } from './capability'
import type { CapabilityTarget } from './target'

function normalize(value: unknown): unknown {
    if (value === null) return null
    if (typeof value === 'string' || typeof value === 'boolean') return value
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    if (value instanceof Date) return value.toISOString()
    if (Array.isArray(value)) return value.map((item) => normalize(item))
    if (typeof value === 'object') {
        const source = value as Record<string, unknown>
        const sorted: Record<string, unknown> = {}
        for (const key of Object.keys(source).sort()) {
            const entry = source[key]
            if (entry !== undefined) sorted[key] = normalize(entry)
        }
        return sorted
    }
    return null
}

/** Stable canonical JSON: object keys sorted recursively, arrays kept in order. */
export function canonicalJson(value: unknown): string {
    return JSON.stringify(normalize(value))
}

export type PlanHashInput = {
    readonly capabilityId: string
    readonly arguments: JsonObject
    readonly target: CapabilityTarget
    readonly actorId: string
    readonly organizationId: string
}

function planFactsOf(input: PlanHashInput): Record<string, unknown> {
    return {
        capabilityId: input.capabilityId,
        arguments: input.arguments,
        target: input.target,
        actorId: input.actorId,
        organizationId: input.organizationId,
    }
}

/**
 * Unique SHA-256 hex identity for one issued plan.
 *
 * It cryptographically binds the canonical plan facts to a fresh random nonce,
 * so every issuance gets a new hash and replanning can never re-enable an
 * already claimed/executed plan hash. Passing a nonce explicitly is for tests;
 * production callers use the fresh UUID default.
 */
export function planHashOf(
    input: PlanHashInput,
    nonce: string = randomUUID()
): string {
    return createHash('sha256')
        .update(
            canonicalJson({
                facts: planFactsOf(input),
                nonce,
            })
        )
        .digest('hex')
}

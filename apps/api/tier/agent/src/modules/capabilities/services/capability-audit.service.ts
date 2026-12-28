import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import { logger } from '@n0safe-labs/logger'

import {
    jsonObjectSchema,
    type CapabilityRisk,
} from '@deployer/agent-contracts'

import { redactText, sanitizeJsonObject } from '@/core/sanitization/sanitize'

import type { JsonObject } from '../domain/capability'
import type { CapabilityTarget } from '../domain/target'

export type CapabilityAuditOutcome = 'plan' | 'executed' | 'denied' | 'failed'

export type CapabilityAuditRecordInput = {
    readonly actorId: string
    readonly organizationId: string
    readonly capabilityId: string
    readonly risk: CapabilityRisk
    readonly argsSummary: unknown
    readonly target?: CapabilityTarget
    readonly outcome: CapabilityAuditOutcome
    readonly planHash?: string
    readonly correlationId?: string
    readonly error?: string
}

export type CapabilityAuditEntry = {
    readonly auditId: string
    readonly recordedAt: string
    readonly actorId: string
    readonly organizationId: string
    readonly capabilityId: string
    readonly risk: CapabilityRisk
    readonly argsSummary: JsonObject
    readonly target: JsonObject
    readonly outcome: CapabilityAuditOutcome
    readonly planHash?: string
    readonly correlationId?: string
    readonly error?: string
}

export type CapabilityAuditServiceOptions = {
    readonly maxEntries?: number
    readonly now?: () => number
    readonly log?: (entry: CapabilityAuditEntry) => void
}

export type CapabilityAuditServiceShape = {
    readonly record: (
        input: CapabilityAuditRecordInput
    ) => Effect.Effect<{ readonly auditId: string }>
    readonly list: () => readonly CapabilityAuditEntry[]
}

const auditLog = logger.scope('agent/capability-audit')

const DEFAULT_MAX_ENTRIES = 1_000

function sanitizedArgsOf(value: unknown): JsonObject {
    const sanitized = sanitizeJsonObject(value)
    const parsed = jsonObjectSchema.safeParse(sanitized)
    return parsed.success ? parsed.data : {}
}

function sanitizedTargetOf(value: unknown): JsonObject {
    if (value === undefined) return {}
    const sanitized = sanitizeJsonObject(value)
    const parsed = jsonObjectSchema.safeParse(sanitized)
    return parsed.success ? parsed.data : {}
}

function logAuditEntry(entry: CapabilityAuditEntry): void {
    const fields = {
        auditId: entry.auditId,
        recordedAt: entry.recordedAt,
        actorId: entry.actorId,
        organizationId: entry.organizationId,
        capabilityId: entry.capabilityId,
        risk: entry.risk,
        outcome: entry.outcome,
        target: entry.target,
        ...(entry.planHash === undefined ? {} : { planHash: entry.planHash }),
        ...(entry.correlationId === undefined
            ? {}
            : { correlationId: entry.correlationId }),
        ...(entry.error === undefined ? {} : { error: entry.error }),
    }
    const message = 'capability audit'
    if (entry.outcome === 'denied') auditLog.warn(message, fields)
    else if (entry.outcome === 'failed') auditLog.error(message, fields)
    else auditLog.info(message, fields)
}

/** Bounded in-memory audit trail for capability plan/execution/denial events. */
export class CapabilityAuditService extends Context.Service<
    CapabilityAuditService,
    CapabilityAuditServiceShape
>()('agent/CapabilityAuditService') {
    static readonly live = class CapabilityAuditServiceImpl implements CapabilityAuditServiceShape {
        private readonly entries: CapabilityAuditEntry[] = []
        private readonly maxEntries: number
        private readonly now: () => number
        private readonly log: (entry: CapabilityAuditEntry) => void

        constructor(options: CapabilityAuditServiceOptions = {}) {
            const requestedMaxEntries = options.maxEntries
            this.maxEntries =
                requestedMaxEntries !== undefined &&
                Number.isFinite(requestedMaxEntries)
                    ? Math.max(1, Math.floor(requestedMaxEntries))
                    : DEFAULT_MAX_ENTRIES
            this.now = options.now ?? Date.now
            this.log = options.log ?? logAuditEntry
        }

        /**
         * Store a sanitized audit entry and emit it through the structured log.
         *
         * The effect is infallible in its typed error channel: a storage or log
         * emission throw happens inside `Effect.sync`, which becomes a defect
         * and fails the calling capability/workflow operation. Audit failures
         * are never silently swallowed.
         */
        record(
            input: CapabilityAuditRecordInput
        ): Effect.Effect<{ readonly auditId: string }> {
            return Effect.sync(() => {
                const auditId = randomUUID()
                const entry: CapabilityAuditEntry = {
                    auditId,
                    recordedAt: new Date(this.now()).toISOString(),
                    actorId: input.actorId,
                    organizationId: input.organizationId,
                    capabilityId: input.capabilityId,
                    risk: input.risk,
                    argsSummary: sanitizedArgsOf(input.argsSummary),
                    target: sanitizedTargetOf(input.target),
                    outcome: input.outcome,
                    ...(input.planHash === undefined
                        ? {}
                        : { planHash: input.planHash }),
                    ...(input.correlationId === undefined
                        ? {}
                        : { correlationId: input.correlationId }),
                    ...(input.error === undefined
                        ? {}
                        : {
                              error: redactText(input.error).slice(0, 1_000),
                          }),
                }
                this.entries.push(entry)
                while (this.entries.length > this.maxEntries) {
                    this.entries.shift()
                }
                this.log(entry)
                return { auditId }
            })
        }

        list(): readonly CapabilityAuditEntry[] {
            return [...this.entries]
        }
    }
}

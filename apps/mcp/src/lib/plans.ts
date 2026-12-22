import { canonicalJson } from '@deployer/shared-utils/canonical-json'
import { sha256Hex } from '@deployer/shared-utils/hash-node'

import type { ApprovalRequestBinding } from './approval-binding'

/** How long a plan may be executed after it was created. */
export const DEFAULT_PLAN_TTL_MS = 5 * 60_000

/** A tiny cap: plans are ephemeral confirmations, not a job queue. */
const MAX_STORED_PLANS = 128

export type WriteToolName =
    | 'deployments.trigger'
    | 'deployments.rollback'
    | 'deployments.scale'
    | 'deployments.cancel'
    | 'deployments.retry'
    | 'deployments.promote'
    | 'releaseSets.create'
    | 'releaseSets.rollback'
    | 'runtime.call'

/** The exact BFF/runtime write a plan would perform. */
export type BffWrite = {
    readonly procedure: string
    readonly method: 'POST' | 'DELETE'
    readonly path: string
    readonly body: Readonly<Record<string, unknown>>
}

/** Only ids, names, image, environment and action facts: never a secret. */
export type PlanTarget = Readonly<Record<string, unknown>>

export type PlanDraft = {
    readonly tool: WriteToolName
    readonly action: Readonly<Record<string, unknown>>
    readonly summary: string
    readonly target: PlanTarget
    readonly request: BffWrite
    /** Action-bound approval request created when the plan was made. */
    readonly approval: ApprovalRequestBinding
}

export type StoredPlan = PlanDraft & {
    /** SHA-256 over the normalized tool + action. Also the plan id. */
    readonly planHash: string
    readonly createdAt: number
    readonly expiresAt: number
}

export type PlanLookup =
    | { readonly ok: true; readonly plan: StoredPlan }
    | {
          readonly ok: false
          readonly reason: 'missing' | 'expired' | 'mismatch'
      }

export type PlanStoreOptions = {
    readonly ttlMs?: number
    readonly now?: () => number
    readonly maxEntries?: number
}

/**
 * A stable SHA-256 over the normalized action. Object keys are sorted, so two
 * equivalent argument objects produce the same hash regardless of property
 * order; `approve`/`planHash` are not part of the action and never affect it.
 */
export function planHashFor(
    tool: WriteToolName,
    action: Readonly<Record<string, unknown>>
): string {
    return sha256Hex(canonicalJson({ tool, action }))
}

/**
 * In-memory, single-use plans.
 *
 * A plan is a confirmation token, not durable state: it disappears when the
 * process exits, when the TTL passes, or when it is executed once. Nothing here
 * is written to disk or to the BFF.
 */
export class PlanStore {
    private readonly ttlMs: number
    private readonly now: () => number
    private readonly maxEntries: number
    private readonly plans = new Map<string, StoredPlan>()

    constructor(options: PlanStoreOptions = {}) {
        this.ttlMs = options.ttlMs ?? DEFAULT_PLAN_TTL_MS
        this.now = options.now ?? (() => Date.now())
        this.maxEntries = options.maxEntries ?? MAX_STORED_PLANS
        if (this.ttlMs <= 0) {
            throw new Error('plan TTL must be positive')
        }
        if (this.maxEntries < 1) {
            throw new Error('plan store must allow at least one entry')
        }
    }

    create(draft: PlanDraft): StoredPlan {
        const now = this.now()
        this.prune(now)

        while (this.plans.size >= this.maxEntries) {
            const oldest = this.plans.keys().next().value
            if (typeof oldest !== 'string') break
            this.plans.delete(oldest)
        }

        const plan: StoredPlan = {
            ...draft,
            planHash: planHashFor(draft.tool, draft.action),
            createdAt: now,
            expiresAt: now + this.ttlMs,
        }
        // The same action has the same hash; re-planning refreshes its expiry.
        this.plans.set(plan.planHash, plan)
        return plan
    }

    /**
     * Validate a plan without consuming it. Used before a write's approval check
     * so an approval refusal leaves the plan retryable once a human approves.
     */
    peek(
        planHash: string,
        expectedHash: string,
        tool: WriteToolName
    ): PlanLookup {
        return this.lookup(planHash, expectedHash, tool)
    }

    /**
     * Consume a plan. The expected hash is recomputed from the current
     * arguments, so changing any action field refuses the old plan instead of
     * silently executing a different write.
     */
    take(
        planHash: string,
        expectedHash: string,
        tool: WriteToolName
    ): PlanLookup {
        const lookup = this.lookup(planHash, expectedHash, tool)
        if (lookup.ok) this.plans.delete(planHash)
        return lookup
    }

    private lookup(
        planHash: string,
        expectedHash: string,
        tool: WriteToolName
    ): PlanLookup {
        const plan = this.plans.get(planHash)
        if (plan === undefined) {
            this.prune(this.now())
            return { ok: false, reason: 'missing' }
        }
        if (plan.expiresAt <= this.now()) {
            this.plans.delete(planHash)
            return { ok: false, reason: 'expired' }
        }
        if (plan.tool !== tool || plan.planHash !== expectedHash) {
            return { ok: false, reason: 'mismatch' }
        }
        return { ok: true, plan }
    }

    private prune(now: number): void {
        for (const [hash, plan] of this.plans) {
            if (plan.expiresAt <= now) this.plans.delete(hash)
        }
    }
}

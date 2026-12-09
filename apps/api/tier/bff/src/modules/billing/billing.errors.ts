import { domainError } from '@n0safe-labs/effect-core'

/**
 * The billing module's typed failures.
 *
 * ── WHY THE KINDS ARE CLOSED ────────────────────────────────────────────────
 * These six are the kinds the standard transport mapper understands. Anything
 * else would reach the dashboard as an untyped 500, which is exactly the
 * experience this module exists to avoid: a missing Stripe key, a foreign id
 * and an invoice in the wrong state are three different next steps for the
 * operator.
 *
 * ── WHY FOREIGN IDS ARE `not_found`, NOT `forbidden` ────────────────────────
 * A UUID from another organization is indistinguishable, by design, from a UUID
 * that never existed. Answering `forbidden` would confirm the row exists
 * somewhere else.
 */

const ENTITY_LABELS = {
    'price sheet': 'price sheet',
    'cost centre': 'cost centre',
    assignment: 'cost-centre assignment',
    budget: 'budget',
    account: 'billing account',
    subscription: 'subscription',
    checkout: 'checkout session',
    invoice: 'invoice',
} as const

export type BillingEntity = keyof typeof ENTITY_LABELS

/** The row is not in this organization (or does not exist at all). */
export class BillingNotFoundError extends domainError(
    'BillingNotFoundError',
    'not_found'
)<{ readonly entity: BillingEntity; readonly id: string }>() {
    override publicMessage(): string {
        return `That ${ENTITY_LABELS[this.entity]} does not exist.`
    }
}

/** The input is well-formed but the request cannot be carried out with it. */
export class BillingValidationError extends domainError(
    'BillingValidationError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/** The row exists but its state does not accept this action. */
export class BillingConflictError extends domainError(
    'BillingConflictError',
    'conflict'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/**
 * A capability the request needs is not configured on this installation.
 *
 * `dependency_missing` (503): retrying the same call cannot succeed until an
 * operator sets the named key. The Stripe path uses this rather than silently
 * falling back to manual billing, which would take a payment nobody can collect.
 */
export class BillingDependencyMissingError extends domainError(
    'BillingDependencyMissingError',
    'dependency_missing'
)<{ readonly dependency: string; readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/** The provider refused or could not answer; nothing was persisted as if it had. */
export class BillingProviderError extends domainError(
    'BillingProviderError',
    'bad_gateway'
)<{ readonly operation: string; readonly detail: string }>() {
    override publicMessage(): string {
        return `The billing provider could not ${this.operation}. ${this.detail}`
    }
}

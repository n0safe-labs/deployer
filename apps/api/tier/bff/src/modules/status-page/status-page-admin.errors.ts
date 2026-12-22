import { domainError } from '@n0safe-labs/effect-core'

/**
 * The subscriber id names no subscriber on the page behind the caller's root.
 *
 * Cross-page and cross-tenant ids answer the same 404 so an operator cannot
 * probe another page's subscriber ids.
 */
export class StatusPageAdminSubscriberNotFoundError extends domainError(
    'StatusPageAdminSubscriberNotFoundError',
    'not_found'
)<{ readonly rootId: string; readonly subscriberId: string }>() {
    override publicMessage(): string {
        return 'That subscriber is not one of this status page’s subscribers.'
    }
}

/** A field failed the server-side re-validation (direct callers bypass the contract). */
export class StatusPageAdminInvalidInputError extends domainError(
    'StatusPageAdminInvalidInputError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/** The action is not valid for the subscriber's channel, state or suppression fact. */
export class StatusPageAdminInvalidStateError extends domainError(
    'StatusPageAdminInvalidStateError',
    'conflict'
)<{
    readonly action: string
    readonly state: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return this.reason
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'status_page_subscriber_invalid_state',
            action: this.action,
            state: this.state,
        }
    }
}

/**
 * The address is suppressed on this status page.
 *
 * Refuses subscribe, confirm, verify and resend. The payload carries the
 * redacted address hash and reason, never the raw address.
 */
export class StatusPageAdminSubscriberSuppressedError extends domainError(
    'StatusPageAdminSubscriberSuppressedError',
    'conflict'
)<{
    readonly addressHash: string
    readonly reason: string
    readonly action: string
    readonly manualPath: string
}>() {
    override publicMessage(): string {
        const detail =
            this.reason === ''
                ? 'That address is suppressed on this status page.'
                : `That address is suppressed on this status page: ${this.reason}`
        return `status_page_subscriber_suppressed: ${detail} Manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'status_page_subscriber_suppressed',
            addressHash: this.addressHash,
            action: this.action,
            reason: this.reason,
            manualPath: this.manualPath,
        }
    }
}

/**
 * Confirmation email delivery is unavailable or failed.
 *
 * `dependency_missing` (424): the failed attempt and admin event are persisted
 * before this refusal; the subscriber keeps its current status and confirmation
 * token. Names the SMTP dependency and the manual path.
 */
export class StatusPageAdminDeliveryUnavailableError extends domainError(
    'StatusPageAdminDeliveryUnavailableError',
    'dependency_missing'
)<{
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
    readonly subscriberId: string
    readonly addressHash: string
}>() {
    override publicMessage(): string {
        return `status_page_confirmation_unavailable: dependency ${this.dependency} is unavailable (${this.reason}). Manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'status_page_confirmation_unavailable',
            dependency: this.dependency,
            reason: this.reason,
            manualPath: this.manualPath,
            subscriberId: this.subscriberId,
            addressHash: this.addressHash,
        }
    }
}

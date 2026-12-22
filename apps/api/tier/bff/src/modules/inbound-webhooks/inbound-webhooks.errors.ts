import { domainError } from '@n0safe-labs/effect-core'

/** The endpoint id names no endpoint in the caller's organization (hidden as 404). */
export class InboundWebhookNotFoundError extends domainError(
    'InboundWebhookNotFoundError',
    'not_found'
)<{ readonly endpointId: string }>() {
    override publicMessage(): string {
        return 'That inbound webhook endpoint does not exist.'
    }
}

/** The event id names no event in the caller's organization. */
export class InboundWebhookEventNotFoundError extends domainError(
    'InboundWebhookEventNotFoundError',
    'not_found'
)<{ readonly eventId: string }>() {
    override publicMessage(): string {
        return 'That inbound webhook event does not exist.'
    }
}

/** Invalid configuration (name, patterns, bounds, trigger config, secret). */
export class InboundWebhookInvalidError extends domainError(
    'InboundWebhookInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/** Optimistic concurrency: the write named an older rowVersion. */
export class InboundWebhookStaleError extends domainError(
    'InboundWebhookStaleError',
    'conflict'
)<{ readonly endpointId: string; readonly expectedRowVersion: number }>() {
    override publicMessage(): string {
        return 'This inbound webhook endpoint changed elsewhere. Reload it and try again.'
    }
}

export type InboundWebhookRunbookInvalidCode =
    | 'runbook_missing'
    | 'runbook_disabled'
    | 'runbook_invalid_trigger'
    | 'runbook_wrong_organization'

/** The bound runbook is missing, disabled, not a webhook runbook, or another tenant's. */
export class InboundWebhookRunbookInvalidError extends domainError(
    'InboundWebhookRunbookInvalidError',
    'validation'
)<{
    readonly code: InboundWebhookRunbookInvalidCode
    readonly runbookId: string
    readonly reason: string
    readonly manualPath: string
}>() {
    override publicMessage(): string {
        return `${this.code}: ${this.reason}; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            runbookId: this.runbookId,
            reason: this.reason,
            manualPath: this.manualPath,
        }
    }
}

/** The runtime runbook service or platform secret is unavailable. */
export class InboundWebhookRunbookUnavailableError extends domainError(
    'InboundWebhookRunbookUnavailableError',
    'dependency_missing'
)<{
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
}>() {
    override publicMessage(): string {
        return `inbound_webhook_runbook_unavailable: ${this.dependency} is unavailable; ${this.reason}; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'inbound_webhook_runbook_unavailable',
            dependency: this.dependency,
            reason: this.reason,
            manualPath: this.manualPath,
        }
    }
}

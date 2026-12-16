import { domainError } from '@n0safe-labs/effect-core'

/** An alert rule or silence breaks a rule about what a row may mean. */
export class AlertRuleInvalidError extends domainError(
    'AlertRuleInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

export class AlertRuleNotFoundError extends domainError(
    'AlertRuleNotFoundError',
    'not_found'
)<{ readonly id: string }>() {
    override publicMessage() {
        return 'alert rule was not found'
    }
}

export class AlertSilenceNotFoundError extends domainError(
    'AlertSilenceNotFoundError',
    'not_found'
)<{ readonly id: string }>() {
    override publicMessage() {
        return 'alert silence was not found'
    }
}

/**
 * Event rules cannot be dry-run: they are delivered from the event
 * dispatcher, not from a stored signal series. Refused with the named reason
 * and manual path instead of returning a fabricated empty preview.
 */
export class AlertRuleDryRunRefusedError extends domainError(
    'AlertRuleDryRunRefused',
    'validation'
)<{
    readonly reason: 'event_rule_not_dry_runnable'
    readonly manualPath: string
}>() {
    override publicMessage() {
        return `AlertRuleDryRunRefused (${this.reason}). Manual path: ${this.manualPath}`
    }
}

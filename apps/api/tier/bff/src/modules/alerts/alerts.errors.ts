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

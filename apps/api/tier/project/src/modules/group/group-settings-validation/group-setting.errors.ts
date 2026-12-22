import { domainError } from '@n0safe-labs/effect-core'

import type {
    GroupSettingAllowViolation,
    GroupSettingEnforced,
} from '@deployer/project-contracts'

/**
 * A group setting write was refused because the value or allow falls outside the allow chain.
 * The stable code is also in `publicMessage()` so the standard oRPC error carries it.
 */
export class GroupSettingAllowViolationError extends domainError(
    'GroupSettingAllowViolation',
    'validation'
)<{
    readonly violation: GroupSettingAllowViolation
}>() {
    override publicData() {
        return { ...this.violation }
    }
    override publicMessage() {
        return `${this.violation.code}: ${this.violation.message}`
    }
}

/** A group setting write was refused because an enforced value at this level or above wins. */
export class GroupSettingEnforcedError extends domainError(
    'GroupSettingEnforced',
    'conflict'
)<{
    readonly enforced: GroupSettingEnforced
}>() {
    override publicData() {
        return { ...this.enforced }
    }
    override publicMessage() {
        return `${this.enforced.code}: ${this.enforced.message}`
    }
}

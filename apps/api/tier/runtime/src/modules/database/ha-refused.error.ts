import { domainError } from '@n0safe-labs/effect-core'

/**
 * A promotion was refused by the HA safety rules: the candidate does not hold
 * the lease, the old primary could not be fenced, no healthy standby exists, or
 * the promotion did not verify as writable. This is a conflict, not a bad
 * request: repeating it without changing cluster state cannot succeed.
 */
export type HaRefusalCode =
    'lease_not_held' | 'fence_failed' | 'promotion_failed' | 'no_candidate'

export class RuntimeHaRefused extends domainError(
    'RuntimeHaRefused',
    'conflict'
)<{
    readonly code: HaRefusalCode
    readonly reason: string
    readonly epoch?: number
}>() {
    override publicMessage() {
        return this.reason
    }
}

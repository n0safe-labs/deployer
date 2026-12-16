import { domainError } from '@n0safe-labs/effect-core'

/**
 * The database or deployment cannot host this HA topology. It is a validation
 * failure (fix the target, not retry the request), and the `code` is what a
 * client switches on: a non-Postgres engine, an invalid standby count, a
 * single-node deployment, or an unconfirmed manual failover.
 */
export type HaUnsupportedCode =
    | 'invalid_engine'
    | 'engine_unsupported'
    | 'invalid_topology'
    | 'single_node'
    | 'not_enough_nodes'
    | 'not_running'
    | 'confirmation_required'

export class RuntimeHaUnsupported extends domainError(
    'RuntimeHaUnsupported',
    'validation'
)<{
    readonly code: HaUnsupportedCode
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

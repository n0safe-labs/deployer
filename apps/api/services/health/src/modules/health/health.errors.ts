import { domainError } from '@n0safe-labs/effect-core'

/** The registry could not produce a snapshot at all. */
export class HealthCheckFailed extends domainError(
    'HealthCheckFailed',
    'dependency_missing'
)<{
    readonly message: string
}>() {
    override publicMessage() {
        return this.message
    }
}

import { domainError } from '@n0safe-labs/effect-core'

/** No accepted workload purpose secret is available to verify a workload token. */
export class WorkloadSecretUnavailable extends domainError(
    'WorkloadSecretUnavailable',
    'dependency_missing'
)() {
    override publicMessage(): string {
        return 'Workload token verification is unavailable.'
    }
}

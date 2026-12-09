import { domainError } from '@n0safe-labs/effect-core'

/**
 * A restart needs a successful release to replay, and this service has none.
 *
 * `conflict`, not `validation`: the request is well-formed and the service exists, but
 * its current history has no artifact to redeploy. Queueing a fresh build instead
 * would release whatever the source says today, which is a different operation.
 */
export class ServiceRuntimeNoSuccessfulReleaseError extends domainError(
    'ServiceRuntimeNoSuccessfulReleaseError',
    'conflict'
)<{ readonly serviceId: string }>() {
    override publicMessage() {
        return 'This service has no successful release to restart from. Deploy it once, then restart it.'
    }
}

/**
 * Sleep needs an explicit environment.
 *
 * The old body treated an omission as "newest successful deployment in any
 * environment", which can scale production to zero from a preview action.
 */
export class ServiceRuntimeSleepTargetRequiredError extends domainError(
    'ServiceRuntimeSleepTargetRequiredError',
    'validation'
)<{ readonly serviceId: string }>() {
    override publicMessage() {
        return 'Choose the environment to sleep. Sleep never falls back to another environment.'
    }
}

/** Production is only stopped after an explicit confirmation. */
export class ServiceRuntimeProductionSleepRefusedError extends domainError(
    'ServiceRuntimeProductionSleepRefusedError',
    'forbidden'
)<{ readonly serviceId: string; readonly environment: string }>() {
    override publicMessage() {
        return `Sleeping ${this.environment} needs an explicit production confirmation.`
    }
}

/**
 * The runtime could not compare the saved environment with the release in force,
 * so there is nothing to apply. `needed: null` is a real answer, not a failure of
 * the request: a preview is resolved per run and may carry no sealed plan.
 *
 * `conflict`, like the missing-release case: the request is well-formed, but the
 * environment has no comparable release and replaying one would be a guess. The
 * runtime's own `reason` is what the operator sees.
 */
export class ServiceRuntimeEnvironmentNotComparableError extends domainError(
    'ServiceRuntimeEnvironmentNotComparableError',
    'conflict'
)<{ readonly serviceId: string; readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

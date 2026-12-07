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

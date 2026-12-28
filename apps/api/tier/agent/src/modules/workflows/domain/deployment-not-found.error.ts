import { domainError } from '@n0safe-labs/effect-core'

/** The deployment named by the workflow does not exist (or is not visible to the caller). */
export class DeploymentNotFound extends domainError(
    'DeploymentNotFound',
    'not_found'
)<{
    readonly deploymentId: string
}>() {
    override publicData() {
        return { deploymentId: this.deploymentId }
    }

    override publicMessage() {
        return `Deployment ${this.deploymentId} was not found`
    }
}

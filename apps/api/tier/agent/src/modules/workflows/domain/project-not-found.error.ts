import { domainError } from '@n0safe-labs/effect-core'

/** The project named by the workflow does not exist (or is not visible to the caller). */
export class ProjectNotFound extends domainError(
    'ProjectNotFound',
    'not_found'
)<{
    readonly projectId: string
}>() {
    override publicData() {
        return { projectId: this.projectId }
    }

    override publicMessage() {
        return `Project ${this.projectId} was not found`
    }
}

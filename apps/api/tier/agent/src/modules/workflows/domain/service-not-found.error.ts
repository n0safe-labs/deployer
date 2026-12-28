import { domainError } from '@n0safe-labs/effect-core'

/** The service named by the workflow does not exist (or is not visible to the caller). */
export class ServiceNotFound extends domainError(
    'ServiceNotFound',
    'not_found'
)<{
    readonly serviceId: string
}>() {
    override publicData() {
        return { serviceId: this.serviceId }
    }

    override publicMessage() {
        return `Service ${this.serviceId} was not found`
    }
}

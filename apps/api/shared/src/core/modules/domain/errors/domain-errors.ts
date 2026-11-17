import { domainError } from '@n0safe-labs/effect-core'

/** A project already owns a domain with the same name. */
export class DomainAlreadyExistsError extends domainError(
    'DomainAlreadyExistsError',
    'conflict'
)<{
    readonly projectId: string
    readonly domain: string
}>() {
    override publicMessage() {
        return `Project '${this.projectId}' already owns domain '${this.domain}'`
    }
}

/** A platform-owned host (the lane apex or `api.`/`web.`/`setup.`/`console.`) cannot be claimed by a tenant (NET-006). */
export class DomainReservedHostError extends domainError(
    'DomainReservedHostError',
    'conflict'
)<{
    readonly domain: string
}>() {
    override publicMessage() {
        return `Domain '${this.domain}' is reserved by the platform and cannot be added`
    }
}

/** An operation requires a verified domain. */
export class DomainNotVerifiedError extends domainError(
    'DomainNotVerifiedError',
    'validation'
)<{
    readonly domain: string
}>() {
    override publicMessage() {
        return `Domain '${this.domain}' is not verified`
    }
}

/** The Traefik side of route sync (config store, file sync, certificates) refused; the cause stays server-side. */
export class DomainRoutingFailure extends domainError(
    'DomainRoutingFailure',
    'dependency_missing'
)<{
    readonly operation: string
}>() {
    override publicMessage() {
        return `Domain routing failed: ${this.operation}`
    }
}

import { domainError } from '@n0safe-labs/effect-core'

/** The named root is not a root group in the caller's project tree. */
export class StatusDomainRootNotFoundError extends domainError(
    'StatusDomainRootNotFoundError',
    'not_found'
)<{ readonly rootId: string }>() {
    override publicMessage(): string {
        return 'That group is not one of the roots this account can read.'
    }
}

/** The domain does not exist on the verified root's page (cross-tenant hidden as 404). */
export class StatusDomainNotFoundError extends domainError(
    'StatusDomainNotFoundError',
    'not_found'
)<{ readonly domainId: string }>() {
    override publicMessage(): string {
        return 'That custom domain does not exist.'
    }
}

/** Hostname cannot be canonicalized to a valid DNS name (400). */
export class StatusDomainHostnameInvalidError extends domainError(
    'StatusDomainHostnameInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/**
 * Another page/organization already claims the canonical hostname.
 * The message never names the owner.
 */
export class StatusDomainHostnameTakenError extends domainError(
    'StatusDomainHostnameTakenError',
    'conflict'
)<{ readonly hostname: string }>() {
    override publicMessage(): string {
        return `The hostname '${this.hostname}' is already claimed by another status page domain.`
    }
}

/** The canonical status page for the root could not be reserved (slug conflict). */
export class StatusDomainPageUnavailableError extends domainError(
    'StatusDomainPageUnavailableError',
    'conflict'
)<{ readonly rootId: string }>() {
    override publicMessage(): string {
        return 'The status page for this root could not be reserved because its slug is already in use. Reload the status page settings and try again.'
    }

    override publicData(): Record<string, unknown> {
        return { code: 'status_page_unavailable', rootId: this.rootId }
    }
}

/** A concurrent write moved the row's rowVersion. */
export class StatusDomainStaleError extends domainError(
    'StatusDomainStaleError',
    'conflict'
)<{ readonly domainId: string }>() {
    override publicMessage(): string {
        return 'This custom domain changed elsewhere. Reload it and try again.'
    }
}

/** Ownership verification must succeed before certificate issuance/install. */
export class StatusDomainNotVerifiedError extends domainError(
    'StatusDomainNotVerifiedError',
    'conflict'
)<{
    readonly hostname: string
    readonly manualPath: string
}>() {
    override publicMessage(): string {
        return `domain_not_verified: verify DNS ownership for ${this.hostname} first; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'domain_not_verified',
            hostname: this.hostname,
            manualPath: this.manualPath,
        }
    }
}

/** The DNS resolver dependency could not answer the lookup. */
export class StatusDomainDnsUnavailableError extends domainError(
    'StatusDomainDnsUnavailableError',
    'dependency_missing'
)<{
    readonly hostname: string
    readonly dependency: string
    readonly manualPath: string
    readonly attemptId: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `dns_unavailable: ${this.dependency} could not be queried for ${this.hostname} (${this.reason}); manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'dns_unavailable',
            dependency: this.dependency,
            manualPath: this.manualPath,
            hostname: this.hostname,
            attemptId: this.attemptId,
        }
    }
}

/** The DNS lookup answered, but the required record is missing or mismatched. */
export class StatusDomainRecordRefusedError extends domainError(
    'StatusDomainRecordRefusedError',
    'conflict'
)<{
    readonly code: 'record_missing' | 'record_mismatch'
    readonly hostname: string
    readonly dependency: 'dns'
    readonly manualPath: string
    readonly attemptId: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `${this.code}: ${this.reason}; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            dependency: this.dependency,
            manualPath: this.manualPath,
            hostname: this.hostname,
            attemptId: this.attemptId,
        }
    }
}

/** No ACME challenge solver capability is wired in this build. */
export class StatusDomainAcmeSolverUnavailableError extends domainError(
    'StatusDomainAcmeSolverUnavailableError',
    'dependency_missing'
)<{
    readonly hostname: string
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage(): string {
        return `acme_solver_unavailable: ${this.dependency} is not available for ${this.hostname}; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'acme_solver_unavailable',
            dependency: this.dependency,
            manualPath: this.manualPath,
            hostname: this.hostname,
        }
    }
}

/** The solver ran but did not issue a certificate. */
export class StatusDomainCertificateFailedError extends domainError(
    'StatusDomainCertificateFailedError',
    'bad_gateway'
)<{
    readonly hostname: string
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `certificate_failed: ${this.reason}; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'certificate_failed',
            dependency: this.dependency,
            manualPath: this.manualPath,
            hostname: this.hostname,
            reason: this.reason,
        }
    }
}

/** The status page behind a custom domain is not published. */
export class StatusDomainPageInactiveError extends domainError(
    'StatusDomainPageInactiveError',
    'conflict'
)<{
    readonly hostname: string
    readonly pageId: string
    readonly manualPath: string
}>() {
    override publicMessage(): string {
        return `status_page_inactive: publish the status page for ${this.hostname} before publishing its custom-domain route; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'status_page_inactive',
            hostname: this.hostname,
            pageId: this.pageId,
            manualPath: this.manualPath,
        }
    }
}

/** A renewal was requested outside the renewal window (or without a certificate). */
export class StatusDomainRenewalNotDueError extends domainError(
    'StatusDomainRenewalNotDueError',
    'conflict'
)<{
    readonly hostname: string
    readonly tlsStatus: string
    readonly nextRenewalAt: string | null
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `renewal_not_due: ${this.reason} for ${this.hostname}${this.nextRenewalAt === null ? '' : ` (next renewal window starts ${this.nextRenewalAt})`}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'renewal_not_due',
            hostname: this.hostname,
            tlsStatus: this.tlsStatus,
            nextRenewalAt: this.nextRenewalAt,
            reason: this.reason,
        }
    }
}

/** No usable previous certificate metadata exists to roll back to. */
export class StatusDomainRollbackImpossibleError extends domainError(
    'StatusDomainRollbackImpossibleError',
    'conflict'
)<{
    readonly hostname: string
    readonly reason: string
    readonly manualPath: string
}>() {
    override publicMessage(): string {
        return `rollback_impossible: ${this.reason} for ${this.hostname}; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'rollback_impossible',
            hostname: this.hostname,
            reason: this.reason,
            manualPath: this.manualPath,
        }
    }
}

/** The ingress route/TLS-lane publication for a verified domain was refused. */
export class StatusDomainRoutePublishError extends domainError(
    'StatusDomainRoutePublishError',
    'dependency_missing'
)<{
    readonly hostname: string
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `route_publish_failed: ${this.dependency} could not publish the route for ${this.hostname} (${this.reason}); manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'route_publish_failed',
            hostname: this.hostname,
            dependency: this.dependency,
            manualPath: this.manualPath,
            reason: this.reason,
        }
    }
}

/**
 * The supplied or solver-returned certificate is unusable: malformed PEM,
 * private key material, expired/not-yet-valid, missing SAN, or SAN mismatch.
 */
export class StatusDomainCertificateInvalidError extends domainError(
    'StatusDomainCertificateInvalidError',
    'validation'
)<{
    readonly hostname: string
    readonly code:
        | 'private_key_rejected'
        | 'certificate_invalid'
        | 'certificate_expired'
        | 'certificate_not_yet_valid'
        | 'certificate_hostname_mismatch'
    readonly reason: string
    readonly manualPath: string
}>() {
    override publicMessage(): string {
        return `${this.code}: ${this.reason}; manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: this.code,
            hostname: this.hostname,
            reason: this.reason,
            manualPath: this.manualPath,
        }
    }
}

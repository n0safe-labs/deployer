/** Tagged domain errors of the domain module (`domainError`): each is an Effect failure with a kind and a client-safe message. */

// Domain errors (project-owned, mesh-wide tenant)
export {
    DomainAlreadyExistsError,
    DomainNotVerifiedError,
    DomainReservedHostError,
    DomainRoutingFailure,
} from './domain-errors'

// Verification errors
export { VerificationAttemptError } from './verification-errors'

// Project domain errors
export {
    ProjectDomainNotFoundError,
    ProjectDomainUpdateError,
    ProjectDomainDeletionError,
} from './project-domain-errors'

// Service domain mapping errors
export {
    ServiceDomainMappingNotFoundError,
    ServiceMappingMismatchError,
    ServiceProjectMismatchError,
    SubdomainConflictError,
    SubdomainNotAllowedError,
    InvalidSubdomainFormatError,
    InvalidBasePathFormatError,
    ServiceDomainMappingUpdateError,
    ServiceDomainMappingDeletionError,
    SetPrimaryDomainError,
} from './service-domain-mapping-errors'
export {
    TlsCertificateInvalid,
    TlsCertificateNotFound,
    TlsCertificateConflict,
} from './tls-certificate-errors'

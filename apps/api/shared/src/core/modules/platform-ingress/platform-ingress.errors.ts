import { domainError } from '@n0safe-labs/effect-core'

/** The cluster settings that hold the ingress lanes could not be read or written; the cause stays server-side. */
export class IngressLanesUnavailable extends domainError(
    'IngressLanesUnavailable',
    'dependency_missing'
)<{ readonly operation: string }>() {
    override publicMessage() {
        return `The ingress lanes could not be ${this.operation}.`
    }
}

/** The routes the platform derived from its tables do not match the contract the ingress publishes (a bug in a source). */
export class PlatformRoutesInvalid extends domainError(
    'PlatformRoutesInvalid',
    'dependency_missing'
)() {
    override publicMessage() {
        return 'The platform routes could not be built.'
    }
}

/** The lanes the operator asked for would publish a hostname twice, or expose a non-public suffix. */
export class IngressLanesInvalid extends domainError(
    'IngressLanesInvalid',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return `Invalid ingress lanes: ${this.reason}`
    }
}

/** Another writer changed the lanes between this one's read and its compare-and-set (NET-049). */
export class IngressLanesConflict extends domainError(
    'IngressLanesConflict',
    'conflict'
)<{ readonly currentRevision: number | null }>() {
    override publicMessage() {
        return 'The ingress lanes changed meanwhile; reload and try again.'
    }
}

/** Another writer changed the TLS settings between this one's read and its compare-and-set. */
export class TlsSettingsConflict extends domainError(
    'TlsSettingsConflict',
    'conflict'
)<{ readonly currentRevision: number | null }>() {
    override publicMessage() {
        return 'The TLS settings changed meanwhile; reload and try again.'
    }
}

/** The operator's TLS policy or ACME settings break a rule; `reason` is written for the client. */
export class TlsSettingsInvalid extends domainError(
    'TlsSettingsInvalid',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** Traefik's shared certificate volume is not mounted where this process can write it. */
export class TlsCertificateVolumeUnavailable extends domainError(
    'TlsCertificateVolumeUnavailable',
    'dependency_missing'
)<{ readonly basePath: string | null }>() {
    override publicMessage() {
        const where =
            this.basePath === null
                ? 'TRAEFIK_CONFIG_BASE_PATH is not set'
                : `TRAEFIK_CONFIG_BASE_PATH (${this.basePath}) is not a mounted directory`
        return `The Traefik shared certificate volume is not available: ${where}. Mount the shared volume or set TRAEFIK_CONFIG_BASE_PATH before applying certificates.`
    }
}

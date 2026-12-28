import { DockerNotFound } from '@deployer/docker'
import { domainError } from '@n0safe-labs/effect-core'

const MAX_CAUSE_LENGTH = 300

/** Whether an engine failure is the engine saying the resource does not exist. */
export function isDockerNotFound(error: unknown): boolean {
    return (
        error instanceof DockerNotFound ||
        (typeof error === 'object' &&
            error !== null &&
            '_tag' in error &&
            error._tag === 'DockerNotFound')
    )
}

const rawCause = (error: unknown): string => {
    if (typeof error === 'string') return error
    if (error instanceof Error) {
        const cause: unknown = error.cause
        if (cause === undefined || cause === error) return error.message
        const inner = rawCause(cause)
        if (inner === '') return error.message
        return error.message === '' || error.message.includes(inner)
            ? error.message || inner
            : `${error.message}: ${inner}`
    }
    if (typeof error === 'object' && error !== null) {
        if ('reason' in error && typeof error.reason === 'string')
            return error.reason
        if ('message' in error && typeof error.message === 'string')
            return error.message
    }
    return String(error)
}

/**
 * One bounded, readable log/detail fragment for an error cause. URL userinfo and
 * password/token/secret/authorization assignments are stripped so a DSN or credential
 * never reaches a log line or health detail.
 */
export function sanitizeFailureCause(
    error: unknown,
    maxLength = MAX_CAUSE_LENGTH
): string {
    const text = rawCause(error)
        .replace(/\s+/g, ' ')
        .replace(
            /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^\s/@]+(?::[^\s/@]*)?@)/g,
            '$1***@'
        )
        .replace(
            /\b(authorization)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+(?:\s+[^\s,;]+)?)/gi,
            '$1=***'
        )
        .replace(
            /\b([a-zA-Z0-9_.-]*(?:password|passwd|token|secret|api[_-]?key))\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s&,;]+)/gi,
            '$1=***'
        )
        .trim()
    if (text.length <= maxLength) return text
    return `${text.slice(0, Math.max(0, maxLength - 3))}...`
}

/**
 * Classify a Docker failure for logs and health details: a missing resource is
 * reported as not-found, anything else as an unavailable engine with its sanitized cause.
 */
export function describeDockerFailure(error: unknown): string {
    if (isDockerNotFound(error)) {
        const resource =
            typeof error === 'object' &&
            error !== null &&
            'resource' in error &&
            typeof error.resource === 'string'
                ? error.resource
                : null
        return resource === null
            ? 'docker resource not found'
            : `${resource} not found`
    }
    const cause = sanitizeFailureCause(error)
    return `Docker engine unavailable: ${cause === '' ? 'unknown error' : cause}`
}

/** The supervised resource cannot run in this deployment (no swarm and not deployment-managed). */
export class SupervisedResourceUnavailable extends domainError(
    'SupervisedResourceUnavailable',
    'dependency_missing'
)<{
    readonly resource: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `${this.resource}: ${this.reason}`
    }
}

/** Convergence finished but the resource is not there: the engine accepted the spec and nothing exists. */
export class SupervisedResourceMissing extends domainError(
    'SupervisedResourceMissing',
    'dependency_missing'
)<{
    readonly resource: string
}>() {
    override publicMessage() {
        return `${this.resource} was not created`
    }
}

/** The resource was converged but has no running task; the engine accepted the spec and nothing runs. */
export class SupervisedResourceNotRunning extends domainError(
    'SupervisedResourceNotRunning',
    'dependency_missing'
)<{
    readonly resource: string
}>() {
    override publicMessage() {
        return `${this.resource} has no running task`
    }
}

/** A `direct` public lane's :80/:443 is already bound on some node. Deterministic: retrying cannot help, the operator frees the port or picks another lane. */
export class EntryPortConflict extends domainError(
    'EntryPortConflict',
    'conflict'
)<{
    readonly port: number
}>() {
    override publicMessage() {
        return `port ${String(this.port)} is already in use on a node`
    }
}

/**
 * A public TLS lane is enabled without a usable ACME contact. Deterministic:
 * retrying cannot help, and Traefik would be handed `undefined`/`admin@example.com`
 * and fail every order (NET-028).
 */
export class AcmeEmailRequired extends domainError(
    'AcmeEmailRequired',
    'validation'
)<{
    readonly email: string | null
}>() {
    override publicMessage() {
        return this.email === null
            ? 'A public TLS lane needs an ACME email (DEFAULT_ADMIN_EMAIL) before certificates can be issued.'
            : `The ACME email "${this.email}" cannot be used: it is malformed or a reserved example domain.`
    }
}

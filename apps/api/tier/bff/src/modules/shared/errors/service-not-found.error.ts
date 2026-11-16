import { domainError } from '@n0safe-labs/effect-core'

/**
 * Raised when a service's own `findById` answers null.
 *
 * ── WHY THIS IS A `domainError` AND NOT A `class ... extends Error` ──────────
 * The request boundary maps a domain error to its oRPC code BY KIND, so declaring
 * `kind: 'not_found'` is what makes the response a 404. A plain `Error` carries no
 * kind, so the boundary treats it as a defect: the client gets a 500 with a
 * correlation id instead of the 404 the front branches on — and every caller has to
 * catch it and rethrow, which is the `try/catch` this removes.
 */
export const ServiceNotFoundError = domainError(
    'ServiceNotFoundError',
    'not_found'
)<{ readonly serviceId: string }>()

/** A refusal that names the id, so the 404 is actionable in a log. */
export function serviceNotFound(serviceId: string) {
    return new ServiceNotFoundError({ serviceId })
}

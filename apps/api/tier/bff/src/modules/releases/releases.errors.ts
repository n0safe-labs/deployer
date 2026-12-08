import { domainError } from '@n0safe-labs/effect-core'

/**
 * The id named no release the runtime knows (or the caller may see).
 *
 * `not_found`, not `validation`: the id is a well-formed UUID, nothing is stored under it, so the
 * page answers 404 instead of drawing an empty release.
 */
export class ReleaseNotFoundError extends domainError(
    'ReleaseNotFoundError',
    'not_found'
)<{ readonly releaseId: string }>() {
    override publicMessage() {
        return 'That deployment does not exist, or you cannot see it.'
    }
}

/** The service to release does not exist, or the caller may not see it. */
export class ReleaseServiceNotFoundError extends domainError(
    'ReleaseServiceNotFoundError',
    'not_found'
)<{ readonly serviceId: string }>() {
    override publicMessage() {
        return 'That service does not exist, or you cannot see it.'
    }
}

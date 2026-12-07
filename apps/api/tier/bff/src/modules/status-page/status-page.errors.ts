import { domainError } from '@n0safe-labs/effect-core'

/**
 * No published page answers this slug.
 *
 * A disabled page, an empty slug and a different slug are the same answer on purpose:
 * a visitor must not be able to tell an unpublished draft from an address that never
 * existed.
 */
export class StatusPageNotFoundError extends domainError(
    'StatusPageNotFoundError',
    'not_found'
)<{ readonly slug: string }>() {
    override publicMessage() {
        return 'That status page is not published.'
    }
}

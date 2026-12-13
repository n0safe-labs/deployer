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

/** The preview named a root this caller cannot read, or no root at all. */
export class StatusPageRootNotFoundError extends domainError(
    'StatusPageRootNotFoundError',
    'not_found'
)<{ readonly rootId: string | null }>() {
    override publicMessage() {
        return 'That group is not one of the roots this account can read.'
    }
}

/**
 * The address itself is unusable.
 *
 * `validation` (400): the grammar or the length is wrong, not the caller's tenure.
 * The server checks this too, because the form's regex is a courtesy, not a rule.
 */
export class StatusPageSlugInvalidError extends domainError(
    'StatusPageSlugInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * Another published page already claims the address.
 *
 * `conflict` (409): the address is well-formed but would make two pages answer one
 * URL (or one of them silently answer 404). The message does not name the other
 * owner, because a slug collision must not disclose another tenant's page.
 */
export class StatusPageSlugTakenError extends domainError(
    'StatusPageSlugTakenError',
    'conflict'
)<{ readonly slug: string }>() {
    override publicMessage() {
        return `The address '${this.slug}' is already published by another status page.`
    }
}

/**
 * A subscription token that matches nothing, matched a spent row, or has lapsed.
 *
 * One refusal for every case on purpose: the public confirm/unsubscribe surface
 * must not become an oracle that tells a caller whether an address is subscribed.
 */
export class StatusPageSubscriptionTokenError extends domainError(
    'StatusPageSubscriptionTokenError',
    'not_found'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return 'That link is no longer valid.'
    }
}

/** The subscribe address itself is unusable for its channel (400). */
export class StatusPageSubscriptionAddressError extends domainError(
    'StatusPageSubscriptionAddressError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** An incident update named neither a persisted incident nor a known key (404). */
export class StatusPageIncidentNotFoundError extends domainError(
    'StatusPageIncidentNotFoundError',
    'not_found'
)<{ readonly incidentId: string | null }>() {
    override publicMessage() {
        return 'That incident is not one of this status page’s incidents.'
    }
}

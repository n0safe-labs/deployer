import { domainError } from '@n0safe-labs/effect-core'

/**
 * A channel was asked to receive no events.
 *
 * `validation`: the API stores "no filter" as an EMPTY list, and an empty list means
 * every event. Passing nothing through would silently subscribe the channel to
 * everything, the opposite of what was asked, so the request is refused instead.
 */
export class IntegrationNoEventsError extends domainError(
    'IntegrationNoEventsError',
    'validation'
)<{ readonly requested: readonly string[] }>() {
    override publicMessage() {
        return 'Choose at least one event the channel should receive. Events nothing emits yet cannot be chosen.'
    }
}

/**
 * The channel named by a test or an update is not one the caller can see.
 *
 * `not_found`: the id is well-formed but no channel with it was in the list the
 * identity service returned, so it was deleted or never existed.
 */
export class IntegrationChannelMissingError extends domainError(
    'IntegrationChannelMissingError',
    'not_found'
)<{ readonly channelId: string }>() {
    override publicMessage() {
        return 'That channel no longer exists. Reload the list and try again.'
    }
}

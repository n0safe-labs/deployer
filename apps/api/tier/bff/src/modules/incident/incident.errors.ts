import { domainError } from '@n0safe-labs/effect-core'

/**
 * The id named an incident that no stored row backs.
 *
 * `not_found`, not `validation`: the id is well-formed (a resource key plus an open
 * time) but the generation it names has been pruned or never existed. The strip then
 * answers 404 instead of rendering an empty timeline, because an incident with no
 * alert is not an incident.
 */
export class IncidentNotFoundError extends domainError(
    'IncidentNotFoundError',
    'not_found'
)<{ readonly incidentId: string }>() {
    override publicMessage() {
        return 'That incident does not exist (or its rows were pruned).'
    }
}

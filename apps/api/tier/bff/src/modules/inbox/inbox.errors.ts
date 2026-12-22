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

/**
 * The incident has no postmortem document yet.
 *
 * `not_found` for the document, not the incident: the incident read is where a page
 * learns whether the document exists, so a caller that asked directly gets a clear
 * 404 instead of a document full of empty fields.
 */
export class IncidentPostmortemNotFoundError extends domainError(
    'IncidentPostmortemNotFoundError',
    'not_found'
)<{ readonly incidentId: string }>() {
    override publicMessage() {
        return 'This incident has no postmortem yet.'
    }
}

/**
 * The incident is already closed, so acknowledging it would claim a live response.
 *
 * `conflict` (409): the id is valid, the generation's state is not. The page hides the
 * button; this refusal is what keeps a stale tab or a direct call honest.
 */
export class IncidentClosedError extends domainError(
    'IncidentClosedError',
    'conflict'
)<{ readonly incidentId: string }>() {
    override publicMessage() {
        return 'This incident is closed; acknowledge an open incident instead.'
    }
}

/** A second document for the same incident is refused; one incident, one postmortem. */
export class IncidentPostmortemExistsError extends domainError(
    'IncidentPostmortemExistsError',
    'conflict'
)<{ readonly incidentId: string }>() {
    override publicMessage() {
        return 'This incident already has a postmortem.'
    }
}

/**
 * The document is not in a state that accepts the action.
 *
 * `conflict` (409): the request is valid, the stored status is not. The message names
 * both so the screen can say why the button is refused rather than only that it failed.
 */
export class IncidentPostmortemStateError extends domainError(
    'IncidentPostmortemStateError',
    'conflict'
)<{ readonly status: string; readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** An approval operation could not be reached or the platform secret is missing. */
export class InboxApprovalRefusedError extends domainError(
    'InboxApprovalRefusedError',
    'forbidden'
)<{ readonly reason: string }>() {
    override publicMessage(): string {
        return this.reason
    }
}

/** A write broke a field rule (too long, empty where required). */
export class IncidentPostmortemInvalidError extends domainError(
    'IncidentPostmortemInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/** Someone else saved first: the version the caller read is no longer current. */
export class IncidentPostmortemStaleError extends domainError(
    'IncidentPostmortemStaleError',
    'conflict'
)<{ readonly expectedRowVersion: number }>() {
    override publicMessage() {
        return 'This postmortem changed since you opened it. Reload it and apply your edit again.'
    }
}

/** The action item is not part of this postmortem (or was deleted). */
export class IncidentPostmortemActionNotFoundError extends domainError(
    'IncidentPostmortemActionNotFoundError',
    'not_found'
)<{ readonly actionId: string }>() {
    override publicMessage() {
        return 'That action item does not exist on this postmortem.'
    }
}

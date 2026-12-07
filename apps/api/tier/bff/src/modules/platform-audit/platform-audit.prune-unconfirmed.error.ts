import { domainError } from '@n0safe-labs/effect-core'

/**
 * A real prune was requested without `confirm: true`.
 *
 * A dry run is the default precisely so a caller cannot delete the audit prefix by forgetting a
 * field. This is `validation` (400): the request is well-formed but did not carry the explicit
 * acknowledgement the operation requires.
 */
export class PlatformAuditPruneUnconfirmedError extends domainError(
    'PlatformAuditPruneUnconfirmedError',
    'validation'
)() {
    override publicMessage() {
        return 'Deleting platform audit events requires confirm: true. Run a dry run first.'
    }
}

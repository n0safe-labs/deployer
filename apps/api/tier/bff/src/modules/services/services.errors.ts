import { domainError } from '@n0safe-labs/effect-core'

/**
 * The revision named in the path is not one this service has.
 *
 * The project service checks the revision belongs to the resource, but the BFF
 * proves it belongs to the SERVICE the path names before forwarding: a revision
 * id copied from another service must read as "not here", not as someone else's
 * history.
 */
export class ServiceRevisionMissingError extends domainError(
    'ServiceRevisionMissingError',
    'not_found'
)<{ readonly serviceId: string; readonly revisionId: string }>() {
    override publicMessage() {
        return 'That revision does not belong to this service.'
    }
}

/** The edited manifest is not valid YAML, or not a deployer manifest. */
export class ServiceManifestInvalidError extends domainError(
    'ServiceManifestInvalidError',
    'validation'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * The manifest diff changed between preview and apply.
 *
 * The project service refuses an `expectedPlanHash` that no longer matches the
 * diff it just computed. The BFF names that refusal as its own conflict so the
 * screen shows one stable sentence ("preview again") instead of the owner's
 * internal wording.
 */
export class ServiceManifestStaleError extends domainError(
    'ServiceManifestStaleError',
    'conflict'
)<{ readonly reason: string }>() {
    override publicMessage() {
        return this.reason
    }
}

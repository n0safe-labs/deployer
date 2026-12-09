import { domainError } from '@n0safe-labs/effect-core'

/**
 * The object-storage backend cannot be used: no endpoint or root credential is
 * configured, the backend is not a kind this service can provision, or an
 * external IAM credential was required and not supplied.
 *
 * A separate tag (kind `dependency_missing`) so a client can tell "the object
 * store is not configured" from "this request is malformed". There is no
 * local-volume fallback and the reason never carries a credential.
 */
export class ObjectStorageUnavailable extends domainError(
    'ObjectStorageUnavailable',
    'dependency_missing'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

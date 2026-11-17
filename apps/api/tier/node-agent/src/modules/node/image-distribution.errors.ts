import { domainError } from '@n0safe-labs/effect-core'

/** A digest that is not `sha256:<64 lowercase hex>`: refused before any file is touched. */
export class ImageDigestInvalid extends domainError(
    'ImageDigestInvalid',
    'validation'
)<{ readonly digest: string }>() {
    override publicMessage() {
        return `'${this.digest}' is not a sha256 image digest`
    }
}

/** The bytes do not hash to the digest they were offered as. They are never stored. */
export class ImageDigestMismatch extends domainError(
    'ImageDigestMismatch',
    'validation'
)<{ readonly digest: string; readonly actual: string }>() {
    override publicMessage() {
        return `The image blob hashes to ${this.actual}, not ${this.digest}; it was refused`
    }
}

/** No node this agent can reach has the blob, or none answered. */
export class ImageUnavailable extends domainError(
    'ImageUnavailable',
    'dependency_missing'
)<{ readonly digest: string }>() {
    override publicMessage() {
        return `No reachable node holds image ${this.digest}`
    }
}

/** A peer asked for a digest it does not hold (or the store could not read it). */
export class ImageBlobNotFound extends domainError(
    'ImageBlobNotFound',
    'not_found'
)<{ readonly digest: string }>() {
    override publicMessage() {
        return `This node does not hold image ${this.digest}`
    }
}

/** The node's blob store could not be read or written. */
export class ImageStoreUnavailable extends domainError(
    'ImageStoreUnavailable',
    'dependency_missing'
)<{ readonly operation: string }>() {
    override publicMessage() {
        return `The node's image store failed during ${this.operation}`
    }
}

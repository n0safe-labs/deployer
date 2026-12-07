import { domainError } from '@n0safe-labs/effect-core'

/**
 * No release manifest was configured, and the requested source cannot be built locally.
 * Matches the `RELEASE_MANIFEST_UNAVAILABLE` code in the release contract.
 */
export class ReleaseManifestUnavailable extends domainError(
    'ReleaseManifestUnavailable',
    'dependency_missing'
)<{
    readonly location: string
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The document is not a valid `ReleaseManifest`/`ChannelIndex`, or its references disagree. */
export class ReleaseManifestInvalid extends domainError(
    'ReleaseManifestInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The manifest signature is missing, unknown, or does not verify. Never falls back to unsigned. */
export class ReleaseSignatureInvalid extends domainError(
    'ReleaseSignatureInvalid',
    'forbidden'
)<{
    readonly reason: string
    readonly keyId?: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** The manifest's artifact source does not match the selected image source. */
export class ReleaseSourceMismatch extends domainError(
    'ReleaseSourceMismatch',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** A channel index went backwards; a stale document is a replay/downgrade signal. */
export class ReleaseChannelStale extends domainError(
    'ReleaseChannelStale',
    'conflict'
)<{
    readonly serial: number
    readonly cachedSerial: number
}>() {
    override publicMessage() {
        return `Channel index serial ${String(this.serial)} is older than the cached serial ${String(this.cachedSerial)}`
    }
}

/** Production selected `local-build` without the air-gapped opt-in. */
export class LocalBuildRefused extends domainError(
    'LocalBuildRefused',
    'forbidden'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** A production image reference is a mutable tag instead of a digest pin. */
export class ImageNotDigestPinned extends domainError(
    'ImageNotDigestPinned',
    'validation'
)<{
    readonly image: string
}>() {
    override publicMessage() {
        return `Image '${this.image}' is not digest-pinned; production runs repository@sha256:… only`
    }
}

/** The running CLI is older than the minimum the release manifest declares. */
export class CliTooOld extends domainError('CliTooOld', 'validation')<{
    readonly cliVersion: string
    readonly minimum: string
}>() {
    override publicMessage() {
        return `CLI ${this.cliVersion} is older than the release minimum ${this.minimum}`
    }
}

export type ReleaseError =
    | ReleaseManifestUnavailable
    | ReleaseManifestInvalid
    | ReleaseSignatureInvalid
    | ReleaseSourceMismatch
    | ReleaseChannelStale
    | LocalBuildRefused
    | ImageNotDigestPinned
    | CliTooOld

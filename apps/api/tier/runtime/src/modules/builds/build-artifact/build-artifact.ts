import { RuntimeInvalid } from '../../../core/runtime.errors'

/**
 * C05 — the artifact's digest decision, as one pure rule.
 *
 * A built image without a digest is a typed FAILURE at `finalize`: a tag does
 * not identify the bytes, so a rollback or replay could not reproduce the
 * release. The rule never rebuilds and never guesses a tag; it records
 * `missing` + the reason and refuses the pipeline. A non-build artifact (a
 * prebuilt image reference, a cache-reused tag) may legitimately carry no
 * digest, and says so without failing.
 */
export type BuildArtifactDigestDecision = {
    readonly digestState: 'recorded' | 'missing'
    readonly digestFailureReason: string | null
    readonly refusal: RuntimeInvalid | null
}

export function missingBuildDigestReason(image: string): string {
    return `The build of ${image} finished but neither the registry publisher nor the Docker engine could report a digest. A tag does not identify the bytes, so the release is refused and the image is NOT rebuilt. Inspect the image manually (docker image inspect ${image} --format '{{json .RepoDigests}}') and configure DEPLOYER_REGISTRY with a credential so the next build is pushed and can be pinned.`
}

export function buildArtifactDigestDecision(input: {
    readonly image: string
    readonly digest: string | null
    /** True when a build produced the image this run (a digest is mandatory). */
    readonly requireDigest: boolean
}): BuildArtifactDigestDecision {
    if (input.digest !== null && input.digest.trim() !== '') {
        return {
            digestState: 'recorded',
            digestFailureReason: null,
            refusal: null,
        }
    }
    const reason = missingBuildDigestReason(input.image)
    return {
        digestState: 'missing',
        digestFailureReason: reason,
        refusal: input.requireDigest ? new RuntimeInvalid({ reason }) : null,
    }
}

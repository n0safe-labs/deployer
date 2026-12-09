/**
 * The compose review gate, evaluated at deployment EXECUTION time.
 *
 * The dashboard once stored the compose review in localStorage and only
 * disabled buttons. That is not enforcement: an API call, a CLI deploy, a
 * webhook, an MCP action, a retry or a cascade never opens that screen. The
 * queue worker runs every one of those paths, so the gate lives here.
 *
 * The decision is pure: the worker reads the service's builder configuration
 * and the `service_compose_reviews` row, evaluates, and refuses with
 * `RuntimeInvalid` before any checkout or build when the plan is not allowed.
 *
 * A review of compose file A does not approve a deployment that now builds file
 * B: `serviceConfigHash` binds the accepted baseline to
 * `{builderId, composeFile, profiles}`.
 */

export type ComposeReviewGateRow = {
    /** The fingerprint of the last snapshot the server read. */
    readonly fingerprint: string
    /** The fingerprint a reviewer accepted. */
    readonly reviewedFingerprint: string
    /** Hash of the service's compose configuration at review time. */
    readonly serviceConfigHash: string
    /** A newer read no reviewer accepted yet. */
    readonly pendingFingerprint: string | null
}

export type ComposeReviewGateInput = {
    /** The queue job type. A rollback redeploys an image that was already approved. */
    readonly jobType: string
    readonly builderId: string | null
    readonly builderConfig: Record<string, unknown> | null | undefined
    /** The review row, or null when the service never recorded one. */
    readonly row: ComposeReviewGateRow | null
}

export type ComposeReviewGateDecision =
    | { readonly allowed: true }
    | { readonly allowed: false; readonly reason: string }

const ALLOWED: ComposeReviewGateDecision = { allowed: true }

function stringField(
    config: Record<string, unknown> | null | undefined,
    key: string
): string | null {
    const value = config?.[key]
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

function stringArrayField(
    config: Record<string, unknown> | null | undefined,
    key: string
): string[] {
    const value = config?.[key]
    if (!Array.isArray(value)) return []
    return value.filter((entry): entry is string => typeof entry === 'string')
}

/**
 * A compose configuration is the builder plus the file it builds and the
 * profiles it activates. Kept byte-for-byte identical to
 * `serviceComposeConfigHash` in svc-project: a reviewed service would otherwise
 * block on a hash neither side can reproduce.
 */
export function serviceComposeConfig(input: {
    builderId: string | null
    builderConfig: Record<string, unknown> | null | undefined
}): {
    builderId: string
    composeFile: string
    profiles: string[]
} {
    const config = input.builderConfig ?? {}
    const composeFile =
        typeof config.composeFile === 'string'
            ? config.composeFile.trim()
            : ''
    const rawProfiles = Array.isArray(config.profiles)
        ? config.profiles
        : Array.isArray(config.composeProfiles)
          ? config.composeProfiles
          : []
    const profiles = [
        ...new Set(
            rawProfiles.filter(
                (profile): profile is string => typeof profile === 'string'
            )
        ),
    ].sort()
    return {
        builderId: input.builderId ?? '',
        composeFile,
        profiles,
    }
}

const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

export function hashText(text: string): string {
    let hash = FNV_OFFSET
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index)
        hash = Math.imul(hash, FNV_PRIME)
    }
    return (hash >>> 0).toString(16).padStart(8, '0')
}

export function serviceComposeConfigHash(input: {
    builderId: string | null
    builderConfig: Record<string, unknown> | null | undefined
}): string {
    return hashText(JSON.stringify(serviceComposeConfig(input)))
}

/**
 * May this deployment run?
 *
 *   - a rollback is exempt: it redeploys an image that was already approved;
 *   - a service that is not a compose service (and does not ask for the review)
 *     is outside the gate, even if an old row exists;
 *   - a compose service needs a row, no pending plan, a read that matches its
 *     reviewed baseline, and a matching configuration hash.
 */
export function evaluateComposeReviewGate(
    input: ComposeReviewGateInput
): ComposeReviewGateDecision {
    if (input.jobType === 'rollback') return ALLOWED

    const composeFile = stringField(input.builderConfig, 'composeFile')
    const reviewRequired =
        input.builderConfig?.composeReviewRequired === true
    // A stale row does not block a service that no longer builds a compose file.
    if (composeFile === null && !reviewRequired) return ALLOWED

    if (input.row === null) {
        return {
            allowed: false,
            reason: reviewRequired
                ? 'This service requires a reviewed compose file, but no review has been recorded. Open the service and review its compose source before deploying.'
                : `This service builds the compose file '${composeFile ?? ''}', but no compose review has been recorded. Open the service and review its compose source before deploying.`,
        }
    }

    if (input.row.pendingFingerprint !== null) {
        return {
            allowed: false,
            reason: 'The compose file changed since it was reviewed and the change is waiting for a person to accept it. Review the compose source on the service page, then deploy again.',
        }
    }

    if (input.row.fingerprint !== input.row.reviewedFingerprint) {
        return {
            allowed: false,
            reason: 'The recorded compose file does not match the baseline a reviewer accepted. Review the compose source on the service page, then deploy again.',
        }
    }

    if (
        composeFile !== null &&
        input.row.serviceConfigHash !== serviceComposeConfigHash(input)
    ) {
        return {
            allowed: false,
            reason: 'The service builds a different compose configuration than the one that was reviewed. Review the compose source on the service page (builder, file and profiles), then deploy again.',
        }
    }

    return ALLOWED
}

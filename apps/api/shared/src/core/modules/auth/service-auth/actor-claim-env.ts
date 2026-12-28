import {
    claimKeyPairFromSecret,
    type ClaimKeyPair,
} from '@deployer/auth/server/actor-claim'

/** Where the actor-claim signing key comes from (`AUTH-057`). Unset means the claim path is off, not broken. */
export const ACTOR_CLAIM_SECRET_ENV = 'ACTOR_CLAIM_SECRET'

/** Production refuses a dev compose placeholder or a short secret; fail closed instead of signing with it. */
const PRODUCTION_CLAIM_SECRET_MIN_LENGTH = 32
const DEV_PLACEHOLDER_CLAIM_SECRET_PREFIX = 'dev-only-'
const DEV_PLACEHOLDER_CLAIM_SECRET_FRAGMENT = 'change-me'

function isDevPlaceholderClaimSecret(secret: string): boolean {
    return (
        secret.startsWith(DEV_PLACEHOLDER_CLAIM_SECRET_PREFIX) ||
        secret.toLowerCase().includes(DEV_PLACEHOLDER_CLAIM_SECRET_FRAGMENT)
    )
}

/**
 * Derive the actor-claim signing key from `ACTOR_CLAIM_SECRET`.
 *
 * Unset or blank disables the claim path (the cookie path remains). In
 * production a known dev placeholder or a value shorter than 32 characters is
 * refused: a shipped compose default must never sign claims in production.
 */
export function actorClaimKeyFromEnv(): ClaimKeyPair | undefined {
    const raw = process.env[ACTOR_CLAIM_SECRET_ENV]
    const secret = raw?.trim()
    if (secret === undefined || secret === '') return undefined
    if (
        process.env.NODE_ENV === 'production' &&
        (isDevPlaceholderClaimSecret(secret) ||
            secret.length < PRODUCTION_CLAIM_SECRET_MIN_LENGTH)
    ) {
        throw new Error(
            `ACTOR_CLAIM_SECRET is a dev placeholder or shorter than ${String(PRODUCTION_CLAIM_SECRET_MIN_LENGTH)} characters; production must set a real random value (the actor-claim path is refused until it is fixed)`
        )
    }
    return claimKeyPairFromSecret(secret)
}

/**
 * The audience this process verifies actor claims for: its service name without one leading `svc-`
 * (`svc-project` → `project`, matching `serviceAuthHeaders('project')`).
 */
export function actorClaimAudienceFromEnv(): string {
    const raw =
        [
            process.env.SERVICE_NAME?.trim(),
            process.env.OTEL_SERVICE_NAME?.trim(),
            process.env.DB_SERVICE?.trim(),
        ].find((value) => value !== undefined && value !== '') ?? ''
    const stripped = raw.startsWith('svc-') ? raw.slice(4) : raw
    return stripped === '' ? 'unknown' : stripped
}

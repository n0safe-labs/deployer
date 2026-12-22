import {
    createPrivateKey,
    createPublicKey,
    generateKeyPairSync,
    sign,
    verify,
} from 'node:crypto'

/**
 * Pure canary-upgrade rules: Ed25519 signing/verification of release targets
 * and pre-authorized rollback authorizations, plus the agent-last wave planner.
 *
 * No I/O, no database and no ports live here. The service signs with the
 * node-local key it persisted and verifies the exact bytes it persisted, so a
 * tampered row (or an expired target/auth) is refused before side effects run.
 */

/** Agent-last semantics: control-plane first, one canary, soak, remaining agents, verify. */
export const CANARY_PHASE_ORDER = [
    'preflight',
    'control_plane',
    'canary_agent',
    'soak',
    'remaining_agents',
    'verify',
] as const

export type CanaryPhase = (typeof CANARY_PHASE_ORDER)[number]

export type CanaryPublicKeyJwk = Record<string, unknown>

export type CanaryReleaseTargetPayload = {
    readonly version: string
    readonly channel: string
    readonly manifestUrl: string
    readonly manifestDigest: string
    readonly agentImage: string
    readonly agentDigest: string
    readonly schemaGlobal: string
    readonly schemaLocal: number
    readonly minAppVersion: string
    readonly previousVersion: string
    readonly rolloutId: string
    readonly issuedAt: string
    readonly expiresAt: string
}

export type SignedCanaryReleaseTarget = CanaryReleaseTargetPayload & {
    readonly signature: string
    readonly keyId: string
    readonly publicKeyJwk: CanaryPublicKeyJwk
}

export type CanaryRollbackAuthorizationPayload = {
    readonly rolloutId: string
    readonly previousVersion: string
    readonly previousTarget: CanaryReleaseTargetPayload
    readonly authorizedAt: string
    readonly expiresAt: string
}

export type SignedCanaryRollbackAuthorization =
    CanaryRollbackAuthorizationPayload & {
        readonly signature: string
        readonly keyId: string
        readonly publicKeyJwk: CanaryPublicKeyJwk
    }

export type CanarySigningKeyMaterial = {
    readonly kid: string
    readonly publicKeyJwk: CanaryPublicKeyJwk
    readonly privateKeyPem: string
}

export type CanaryRolloutWaves = {
    readonly canary: string[]
    readonly remaining: string[]
}

export type CanaryTargetVerification =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly code:
              'RELEASE_TARGET_SIGNATURE_INVALID' | 'RELEASE_TARGET_EXPIRED'
          readonly reason: string
      }

export type CanaryRollbackAuthVerification =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly code: 'ROLLBACK_AUTH_INVALID' | 'ROLLBACK_AUTH_EXPIRED'
          readonly reason: string
      }

export type CanaryRolloutPlanProblemCode =
    'EMPTY_AGENT_SET' | 'DUPLICATE_AGENT_ID' | 'CANARY_NOT_IN_AGENTS'

export type CanaryRolloutPlanValidation =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly code: CanaryRolloutPlanProblemCode
          readonly reason: string
      }

/**
 * Stable JSON serialization (sorted object keys) used as the signing input.
 * The `signature`, `keyId` and `publicKeyJwk` fields are deliberately excluded
 * by the callers before signing/verifying.
 */
function canonicalize(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonicalize)
    if (value !== null && typeof value === 'object') {
        const sorted: Record<string, unknown> = {}
        for (const key of Object.keys(
            value as Record<string, unknown>
        ).sort()) {
            const entry = (value as Record<string, unknown>)[key]
            if (entry !== undefined) sorted[key] = canonicalize(entry)
        }
        return sorted
    }
    return value
}

export function canonicalCanaryJson(value: unknown): string {
    return JSON.stringify(canonicalize(value))
}

const pickReleaseTargetPayload = (
    target: CanaryReleaseTargetPayload
): CanaryReleaseTargetPayload => ({
    version: target.version,
    channel: target.channel,
    manifestUrl: target.manifestUrl,
    manifestDigest: target.manifestDigest,
    agentImage: target.agentImage,
    agentDigest: target.agentDigest,
    schemaGlobal: target.schemaGlobal,
    schemaLocal: target.schemaLocal,
    minAppVersion: target.minAppVersion,
    previousVersion: target.previousVersion,
    rolloutId: target.rolloutId,
    issuedAt: target.issuedAt,
    expiresAt: target.expiresAt,
})

const pickRollbackPayload = (
    auth: CanaryRollbackAuthorizationPayload
): CanaryRollbackAuthorizationPayload => ({
    rolloutId: auth.rolloutId,
    previousVersion: auth.previousVersion,
    previousTarget: pickReleaseTargetPayload(auth.previousTarget),
    authorizedAt: auth.authorizedAt,
    expiresAt: auth.expiresAt,
})

const signCanonical = (value: unknown, privateKeyPem: string): string =>
    sign(
        null,
        Buffer.from(canonicalCanaryJson(value), 'utf8'),
        createPrivateKey(privateKeyPem)
    ).toString('base64url')

const verifyCanonical = (
    value: unknown,
    signature: string,
    publicKeyJwk: CanaryPublicKeyJwk
): boolean => {
    try {
        const key = createPublicKey({
            key: publicKeyJwk as never,
            format: 'jwk',
        })
        return verify(
            null,
            Buffer.from(canonicalCanaryJson(value), 'utf8'),
            key,
            Buffer.from(signature, 'base64url')
        )
    } catch {
        return false
    }
}

/** Create a fresh Ed25519 key pair, encodable as JWK (public) and PKCS8 PEM (private). */
export function createCanarySigningKey(kid: string): CanarySigningKeyMaterial {
    const pair = generateKeyPairSync('ed25519')
    return {
        kid,
        publicKeyJwk: pair.publicKey.export({
            format: 'jwk',
        }) as unknown as CanaryPublicKeyJwk,
        privateKeyPem: pair.privateKey
            .export({ type: 'pkcs8', format: 'pem' })
            .toString(),
    }
}

export function signReleaseTarget(
    payload: CanaryReleaseTargetPayload,
    key: CanarySigningKeyMaterial
): SignedCanaryReleaseTarget {
    const unsigned = pickReleaseTargetPayload(payload)
    return {
        ...unsigned,
        signature: signCanonical(unsigned, key.privateKeyPem),
        keyId: key.kid,
        publicKeyJwk: key.publicKeyJwk,
    }
}

export function verifyReleaseTarget(
    target: SignedCanaryReleaseTarget,
    options: { readonly now?: Date } = {}
): CanaryTargetVerification {
    const unsigned = pickReleaseTargetPayload(target)
    if (!verifyCanonical(unsigned, target.signature, target.publicKeyJwk)) {
        return {
            ok: false,
            code: 'RELEASE_TARGET_SIGNATURE_INVALID',
            reason: 'The signed release target does not verify with its embedded public key.',
        }
    }
    const now = options.now ?? new Date()
    const expiresAt = Date.parse(target.expiresAt)
    if (Number.isNaN(expiresAt) || expiresAt <= now.getTime()) {
        return {
            ok: false,
            code: 'RELEASE_TARGET_EXPIRED',
            reason: `The release target expired at ${target.expiresAt}.`,
        }
    }
    return { ok: true }
}

export function signRollbackAuthorization(
    payload: CanaryRollbackAuthorizationPayload,
    key: CanarySigningKeyMaterial
): SignedCanaryRollbackAuthorization {
    const unsigned = pickRollbackPayload(payload)
    return {
        ...unsigned,
        signature: signCanonical(unsigned, key.privateKeyPem),
        keyId: key.kid,
        publicKeyJwk: key.publicKeyJwk,
    }
}

export function verifyRollbackAuthorization(
    auth: SignedCanaryRollbackAuthorization,
    options: { readonly now?: Date } = {}
): CanaryRollbackAuthVerification {
    const unsigned = pickRollbackPayload(auth)
    if (!verifyCanonical(unsigned, auth.signature, auth.publicKeyJwk)) {
        return {
            ok: false,
            code: 'ROLLBACK_AUTH_INVALID',
            reason: 'The pre-authorized rollback does not verify with its embedded public key.',
        }
    }
    const now = options.now ?? new Date()
    const expiresAt = Date.parse(auth.expiresAt)
    if (Number.isNaN(expiresAt) || expiresAt <= now.getTime()) {
        return {
            ok: false,
            code: 'ROLLBACK_AUTH_EXPIRED',
            reason: `The pre-authorized rollback expired at ${auth.expiresAt}.`,
        }
    }
    return { ok: true }
}

export function validateRolloutPlan(input: {
    readonly agentIds: readonly string[]
    readonly canaryNodeId: string
}): CanaryRolloutPlanValidation {
    if (input.agentIds.length === 0) {
        return {
            ok: false,
            code: 'EMPTY_AGENT_SET',
            reason: 'A canary rollout requires at least one agent.',
        }
    }
    if (input.canaryNodeId.length === 0) {
        return {
            ok: false,
            code: 'CANARY_NOT_IN_AGENTS',
            reason: 'A canary rollout requires a canary node id.',
        }
    }
    const seen = new Set<string>()
    for (const agentId of input.agentIds) {
        if (seen.has(agentId)) {
            return {
                ok: false,
                code: 'DUPLICATE_AGENT_ID',
                reason: `Agent '${agentId}' is listed more than once in the rollout.`,
            }
        }
        seen.add(agentId)
    }
    if (!seen.has(input.canaryNodeId)) {
        return {
            ok: false,
            code: 'CANARY_NOT_IN_AGENTS',
            reason: `Canary node '${input.canaryNodeId}' is not one of the rollout agents.`,
        }
    }
    return { ok: true }
}

/**
 * Plan the waves: exactly one canary (first among agents), then every other
 * agent sorted deterministically. Never more than one canary and never a
 * duplicate id.
 */
export function planRolloutWaves(input: {
    readonly agentIds: readonly string[]
    readonly canaryNodeId: string
}): CanaryRolloutWaves {
    const verdict = validateRolloutPlan(input)
    if (!verdict.ok) throw new Error(verdict.reason)
    return {
        canary: [input.canaryNodeId],
        remaining: input.agentIds
            .filter((agentId) => agentId !== input.canaryNodeId)
            .sort(),
    }
}

/**
 * Assert the persisted event log respects agent-last semantics:
 * control-plane applied before any agent target publish, canary published
 * before the soak, and remaining agents only published after the soak passed.
 */
export function assertAgentLastOrder(
    events: readonly (string | { readonly kind: string })[]
): void {
    const kinds = events.map((event) =>
        typeof event === 'string' ? event : event.kind
    )
    const indexOf = (kind: string): number => kinds.indexOf(kind)

    const controlPlane = indexOf('control_plane_applied')
    const canaryPublished = indexOf('canary_target_published')
    const soakPassed = indexOf('soak_passed')
    const remainingPublished = indexOf('remaining_targets_published')

    if (
        canaryPublished !== -1 &&
        (controlPlane === -1 || controlPlane > canaryPublished)
    ) {
        throw new Error(
            'control_plane_applied must precede canary_target_published'
        )
    }
    if (remainingPublished !== -1) {
        if (canaryPublished === -1 || canaryPublished > remainingPublished) {
            throw new Error(
                'canary_target_published must precede remaining_targets_published'
            )
        }
        if (soakPassed === -1 || soakPassed > remainingPublished) {
            throw new Error(
                'soak_passed must precede remaining_targets_published'
            )
        }
    }
}

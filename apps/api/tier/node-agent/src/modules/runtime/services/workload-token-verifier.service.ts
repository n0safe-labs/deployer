import { createHmac, timingSafeEqual } from 'node:crypto'

import { Clock, Effect } from 'effect'

import { UnixAuthError } from '@deployer/effect-unix'
import type { UnixAuthInput, WorkloadPrincipal } from '@deployer/effect-unix'
import {
    derivePurposeKeyRing,
    type RootSecretRing,
} from '@deployer/shared/core/modules/node-state/purpose-keys'

import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'

import type { AgentStore } from '../../../local/agent-store/agent-store'

/** The one header a workload token may carry: HS256 over the two encoded parts, minted by the deployed runtime. */
const WORKLOAD_TOKEN_ALG = 'HS256'
const WORKLOAD_TOKEN_TYP = 'DEPLOYER-WORKLOAD'
const WORKLOAD_TOKEN_AUD = 'deployer-runtime'

/**
 * The claims this verifier reads out of a token payload.
 *
 * `mintWorkloadToken` (`apps/api/tier/runtime`) is the only producer: `sub` is
 * the service id, `deployment` the deployment id, `project` is `null` on a
 * project-less deployment, and `exp` is epoch seconds. Everything else the
 * payload carries is ignored, never trusted.
 */
type WorkloadTokenClaims = {
    readonly sub: string
    readonly deployment: string
    readonly project: string
    readonly environment: string
    readonly scopes: readonly string[]
    readonly exp: number
}

/**
 * A token split into the parts the checks need: the exact signing input (the
 * encoded header and payload, untouched, because the signature covers those
 * bytes), the decoded presented signature and the typed claims.
 */
type ParsedWorkloadToken = {
    readonly signingInput: string
    readonly signature: Buffer
    readonly claims: WorkloadTokenClaims
}

const unauthenticated = (): UnixAuthError =>
    new UnixAuthError({
        status: 401,
        code: 'UNAUTHENTICATED',
        message: 'A valid workload token is required.',
    })

/** Never prints the secret: the message names the missing node state field only. */
const secretUnavailable = (): UnixAuthError =>
    new UnixAuthError({
        status: 500,
        code: 'WORKLOAD_TOKEN_SECRET_UNAVAILABLE',
        message:
            'The workload runtime door cannot verify tokens: this node has no platform secret.',
    })

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value)

const isStringArray = (value: unknown): value is readonly string[] =>
    Array.isArray(value) &&
    value.every((item: unknown) => typeof item === 'string')

const isUnknownArray = (value: unknown): value is readonly unknown[] =>
    Array.isArray(value)

const isWorkloadTokenHeader = (value: unknown): boolean => {
    if (!isPlainObject(value)) return false
    const { alg, typ } = value
    return alg === WORKLOAD_TOKEN_ALG && typ === WORKLOAD_TOKEN_TYP
}

/** The typed payload, or `undefined` when any required claim is missing or malformed. */
const readWorkloadTokenClaims = (
    value: unknown
): WorkloadTokenClaims | undefined => {
    if (!isPlainObject(value)) return undefined
    const { aud, sub, deployment, project, environment, scopes, iat, exp } =
        value
    if (aud !== WORKLOAD_TOKEN_AUD) return undefined
    if (
        typeof sub !== 'string' ||
        typeof deployment !== 'string' ||
        typeof environment !== 'string'
    ) {
        return undefined
    }
    if (!isFiniteNumber(iat) || !isFiniteNumber(exp)) return undefined
    if (!isStringArray(scopes)) return undefined
    if (
        project !== undefined &&
        project !== null &&
        typeof project !== 'string'
    ) {
        return undefined
    }
    return {
        sub,
        deployment,
        // Absent or null means the deployment carries no project: the principal's field is a string.
        project: typeof project === 'string' ? project : '',
        environment,
        scopes,
        exp,
    }
}

const decodeBase64urlJson = (part: string): unknown =>
    JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown

/**
 * Splits and validates a token, or `undefined` on any malformed part.
 *
 * Every decode is inside one `try/catch`, so a bad base64 part or a bad JSON
 * body is a rejected token, never a thrown defect.
 */
const parseWorkloadToken = (token: string): ParsedWorkloadToken | undefined => {
    try {
        const parts = token.split('.')
        if (parts.length !== 3) return undefined
        const [encodedHeader, encodedPayload, encodedSignature] = parts
        if (
            encodedHeader === undefined ||
            encodedHeader === '' ||
            encodedPayload === undefined ||
            encodedPayload === '' ||
            encodedSignature === undefined ||
            encodedSignature === ''
        ) {
            return undefined
        }
        if (!isWorkloadTokenHeader(decodeBase64urlJson(encodedHeader))) {
            return undefined
        }
        const claims = readWorkloadTokenClaims(
            decodeBase64urlJson(encodedPayload)
        )
        if (claims === undefined) return undefined
        return {
            signingInput: `${encodedHeader}.${encodedPayload}`,
            signature: Buffer.from(encodedSignature, 'base64url'),
            claims,
        }
    } catch {
        return undefined
    }
}

type PlatformSecretConfig = {
    readonly platformSecret?: string | null
    readonly platformSecretGeneration?: unknown
    readonly platformSecretPrevious?: unknown
} | null

const isPositiveInteger = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1

/**
 * The node's accepted platform-secret ring: the current secret first, then the
 * earlier generations still accepted (already ordered newest first). Mirrors
 * `requireSystemActor` / `PlatformSecret.accepted()`: an absent or blank current
 * secret means there is no ring at all, so previous values are not accepted on
 * their own. Non-object, malformed-generation, duplicate and blank previous
 * entries are skipped defensively because the fake/legacy state shape may not
 * have been through schema validation.
 */
const acceptedPlatformSecrets = (
    config: PlatformSecretConfig
): readonly string[] => {
    const current = config?.platformSecret
    if (typeof current !== 'string' || current.trim().length === 0) return []
    const accepted: string[] = [current]
    const previous = config?.platformSecretPrevious
    if (!isUnknownArray(previous)) return accepted
    const currentGeneration = config?.platformSecretGeneration
    const seenGenerations = new Set<number>()
    for (const entry of previous) {
        if (!isPlainObject(entry)) continue
        const entryGeneration = entry.generation
        if (!isPositiveInteger(entryGeneration)) continue
        if (seenGenerations.has(entryGeneration)) continue
        if (
            isPositiveInteger(currentGeneration) &&
            entryGeneration >= currentGeneration
        ) {
            continue
        }
        const value = entry.value
        if (typeof value !== 'string' || value.trim().length === 0) continue
        seenGenerations.add(entryGeneration)
        accepted.push(value)
    }
    return accepted
}

/**
 * The raw root ring as HKDF input, when the state shape is complete enough to
 * derive from. Fake/legacy state may omit the generation or hold blank values;
 * those stay on the raw-root path only instead of turning a valid token into a
 * defect.
 */
const platformSecretRootRing = (
    config: PlatformSecretConfig
): RootSecretRing | undefined => {
    const value = config?.platformSecret
    if (typeof value !== 'string' || value.trim().length === 0) return undefined
    const generation = config?.platformSecretGeneration
    if (!isPositiveInteger(generation)) return undefined
    const previous: { generation: number; value: string }[] = []
    const seenGenerations = new Set<number>()
    const rawPrevious = config?.platformSecretPrevious
    if (isUnknownArray(rawPrevious)) {
        for (const entry of rawPrevious) {
            if (!isPlainObject(entry)) continue
            const entryGeneration = entry.generation
            const entryValue = entry.value
            if (
                !isPositiveInteger(entryGeneration) ||
                entryGeneration >= generation ||
                seenGenerations.has(entryGeneration) ||
                typeof entryValue !== 'string' ||
                entryValue.trim().length === 0
            ) {
                continue
            }
            seenGenerations.add(entryGeneration)
            previous.push({ generation: entryGeneration, value: entryValue })
        }
    }
    return { generation, value, previous }
}

const dedupeSecrets = (values: readonly string[]): readonly string[] => {
    const seen = new Set<string>()
    const unique: string[] = []
    for (const value of values) {
        if (seen.has(value)) continue
        seen.add(value)
        unique.push(value)
    }
    return unique
}

/**
 * Every secret accepted for workload-token verification, in acceptance order:
 * the `workload` purpose-key ring first (current + previous), then the `claim`
 * purpose-key ring (current + previous), then the raw platform root ring
 * (current + previous). `claim` is transitional acceptance because legacy
 * `PlatformSecret` maps to the `claim` purpose in projection v2 and the runtime
 * mint path has not moved to `workload` yet; the raw root is transitional for
 * pre-migration tokens. Remove both after their TTL/rotation drain; `workload`
 * stays first.
 */
const acceptedVerificationSecrets = (
    config: PlatformSecretConfig
): readonly string[] => {
    const accepted = acceptedPlatformSecrets(config)
    if (accepted.length === 0) return accepted
    const rootRing = platformSecretRootRing(config)
    if (rootRing === undefined) return accepted
    const purposeKeys: string[] = []
    for (const purpose of ['workload', 'claim'] as const) {
        const ring = derivePurposeKeyRing(rootRing, purpose)
        purposeKeys.push(ring.current)
        for (const entry of ring.previous) purposeKeys.push(entry.key)
    }
    return dedupeSecrets([...purposeKeys, ...accepted])
}

/** Timing-safe, and a length mismatch is a mismatch: the presented signature never compares equal. */
const signatureMatches = (
    token: ParsedWorkloadToken,
    secret: string
): boolean => {
    try {
        const expected = createHmac('sha256', Buffer.from(secret, 'utf8'))
            .update(token.signingInput)
            .digest()
        return (
            expected.length === token.signature.length &&
            timingSafeEqual(expected, token.signature)
        )
    } catch {
        return false
    }
}

/**
 * Verifies the HS256 workload bearer token the runtime issues for a deployment,
 * replacing the interim token-registry file.
 *
 * Format: `base64url(header).base64url(payload).base64url(signature)`, where
 * the signature is HMAC-SHA256 over the two encoded parts with the accepted key
 * as raw UTF-8 bytes, tried in order: the `workload` purpose-key ring first, then
 * the `claim` purpose-key ring (transitional legacy `PlatformSecret`
 * compatibility), then the raw platform root ring (transitional acceptance for
 * pre-migration tokens; both are removed after TTL/rotation drain). The header
 * must be `{ alg: 'HS256', typ: 'DEPLOYER-WORKLOAD' }` and the payload's `aud`
 * must be `deployer-runtime`. The accepted ring comes from `NodeState` — this
 * node's stored configuration, current secret then earlier generations still
 * accepted — never from the environment or a file, and each compare is
 * timing-safe. Any accepted generation verifies, so a rotation does not
 * invalidate live tokens; a token signed by a retired/unknown value still gets
 * the same 401.
 *
 * Expiry is enforced HERE: the transport trusts `expiresAt` and never checks
 * it, so an expired (or exactly-expired) token must reject at this boundary.
 *
 * Fail-closed, and deliberately uninformative: no token, a malformed token, a
 * bad signature and an expired token are all the same 401 (never say which). A
 * node whose config is unreadable or holds no platform secret is a 500
 * (`WORKLOAD_TOKEN_SECRET_UNAVAILABLE`) — the agent's fault, not the
 * workload's — and `Effect.catch` folds a `state()` failure into that same
 * `UnixAuthError`, so the fail channel stays `UnixAuthError` only.
 *
 * The requirement channel: `verify` returns `Effect<WorkloadPrincipal,
 * UnixAuthError, NodeState | AgentStore | NodeIdentity>`, NOT the shape's
 * `Effect<WorkloadPrincipal, UnixAuthError>` (R = never). There is
 * deliberately no `implements UnixAuthProviderShape`: the gap is closed at
 * runtime, not at the type level — `host.run` executes the auth bridge in the
 * app-wide context, and the global `AgentLocalModule` exports all three into
 * it. Nest's `useClass` wiring is token-based, so the class stays
 * shape-compatible without claiming the shape.
 */
export class WorkloadTokenVerifier {
    verify(
        input: UnixAuthInput
    ): Effect.Effect<
        WorkloadPrincipal,
        UnixAuthError,
        NodeState | AgentStore | NodeIdentity
    > {
        return Effect.gen(function* () {
            // The transport already 401s a missing/malformed Bearer header before
            // `verify` (the token arrives here as `undefined`); guard anyway so
            // this provider fails closed if it is ever wired without it.
            if (input.token === undefined) {
                return yield* Effect.fail(unauthenticated())
            }

            const token = parseWorkloadToken(input.token)
            if (token === undefined) {
                return yield* Effect.fail(unauthenticated())
            }

            const nodeState = yield* NodeState
            const state = yield* nodeState
                .state()
                .pipe(Effect.catch(() => Effect.fail(secretUnavailable())))
            const accepted = acceptedVerificationSecrets(state.config)
            if (accepted.length === 0) {
                return yield* Effect.fail(secretUnavailable())
            }

            // Current secret first, then each still-accepted previous generation
            // in ring order; `some` stops at the first match.
            if (!accepted.some((secret) => signatureMatches(token, secret))) {
                return yield* Effect.fail(unauthenticated())
            }

            // Expiry is the provider's job: `exp` is epoch SECONDS, `Clock` is
            // milliseconds, and the transport never enforces `expiresAt`.
            const now = yield* Clock.currentTimeMillis
            if (token.claims.exp * 1000 <= now) {
                return yield* Effect.fail(unauthenticated())
            }

            const identity = yield* NodeIdentity
            return {
                workloadId: `${token.claims.sub}:${token.claims.deployment}`,
                serviceId: token.claims.sub,
                deploymentId: token.claims.deployment,
                projectId: token.claims.project,
                environment: token.claims.environment,
                node: identity.nodeId,
                scopes: [...token.claims.scopes],
                expiresAt: token.claims.exp * 1000,
            }
        })
    }
}

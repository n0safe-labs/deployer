import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { Clock, Effect } from 'effect'

import { UnixAuthError } from '@deployer/effect-unix'
import type { UnixAuthInput, WorkloadPrincipal } from '@deployer/effect-unix'
import { RUNTIME_SCOPE_CATALOGUE } from '@deployer/runtime-app-contracts'

import { AgentStore } from '../../../local/agent-store/agent-store'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { NodeState } from '../../node/services/node-state/node-state.service'

const WORKLOAD_TOKEN_ALGORITHM = 'HS256'
const WORKLOAD_TOKEN_TYPE = 'DEPLOYER-WORKLOAD'
const WORKLOAD_TOKEN_AUDIENCE = 'deployer-runtime'
const WORKLOAD_TOKEN_VERSION = 1
const WORKLOAD_TOKEN_SCOPES = new Set<string>(RUNTIME_SCOPE_CATALOGUE)
const WORKLOAD_TOKEN_ENVIRONMENT_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** Claims of a workload credential token, verified against the local projection. */
export type WorkloadTokenClaims = {
    readonly aud: 'deployer-runtime'
    readonly v: 1
    readonly jti: string
    readonly gen: number
    readonly org: string
    readonly project: string
    readonly environment: string
    readonly environmentId: string
    readonly service: string
    readonly sub: string
    readonly workload: string
    readonly deployment: string
    readonly node: string
    readonly nodes?: readonly string[]
    readonly scopes: readonly string[]
    readonly iat: number
    readonly exp: number
}

type ParsedWorkloadToken =
    | {
          readonly ok: true
          readonly claims: WorkloadTokenClaims
          readonly signingInput: string
          readonly signature: string
      }
    | { readonly ok: false; readonly reason: 'malformed' | 'unsupported' }

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isNonEmptyString = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0

const isEnvironmentId = (value: unknown): value is string =>
    typeof value === 'string' &&
    WORKLOAD_TOKEN_ENVIRONMENT_ID_PATTERN.test(value)

const isNonNegativeInteger = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0

const decodePartJson = (part: string): unknown => {
    if (!/^[A-Za-z0-9_-]+$/.test(part)) {
        throw new Error('invalid base64url segment')
    }
    return JSON.parse(
        Buffer.from(part, 'base64url').toString('utf8')
    ) as unknown
}

/**
 * Strict compact-token parse: three base64url segments, header exactly
 * `{alg: HS256, typ: DEPLOYER-WORKLOAD}`, frozen payload claims.
 */
function parseWorkloadToken(token: string): ParsedWorkloadToken {
    const parts = token.split('.')
    if (parts.length !== 3) return { ok: false, reason: 'malformed' }
    const [headerPart, payloadPart, signaturePart] = parts
    if (
        headerPart === undefined ||
        payloadPart === undefined ||
        signaturePart === undefined ||
        signaturePart.length === 0
    ) {
        return { ok: false, reason: 'malformed' }
    }

    let header: unknown
    try {
        header = decodePartJson(headerPart)
    } catch {
        return { ok: false, reason: 'malformed' }
    }
    if (!isRecord(header)) return { ok: false, reason: 'malformed' }
    const headerKeys = Object.keys(header).sort()
    if (
        headerKeys.length !== 2 ||
        headerKeys[0] !== 'alg' ||
        headerKeys[1] !== 'typ' ||
        header.alg !== WORKLOAD_TOKEN_ALGORITHM ||
        header.typ !== WORKLOAD_TOKEN_TYPE
    ) {
        return { ok: false, reason: 'unsupported' }
    }

    let payload: unknown
    try {
        payload = decodePartJson(payloadPart)
    } catch {
        return { ok: false, reason: 'malformed' }
    }
    if (!isRecord(payload)) return { ok: false, reason: 'malformed' }

    if (
        payload.aud !== WORKLOAD_TOKEN_AUDIENCE ||
        payload.v !== WORKLOAD_TOKEN_VERSION
    ) {
        return { ok: false, reason: 'unsupported' }
    }
    const scopes = payload.scopes
    if (
        !Array.isArray(scopes) ||
        scopes.some((scope) => typeof scope !== 'string' || scope.length === 0)
    ) {
        return { ok: false, reason: 'malformed' }
    }
    if (scopes.some((scope) => !WORKLOAD_TOKEN_SCOPES.has(scope as string))) {
        return { ok: false, reason: 'unsupported' }
    }
    let nodes: readonly string[] | undefined
    if (payload.nodes !== undefined) {
        if (
            !Array.isArray(payload.nodes) ||
            payload.nodes.length === 0 ||
            payload.nodes.some(
                (node) => typeof node !== 'string' || node.length === 0
            )
        ) {
            return { ok: false, reason: 'malformed' }
        }
        const list = payload.nodes as string[]
        if (new Set(list).size !== list.length) {
            return { ok: false, reason: 'malformed' }
        }
        nodes = list
    }
    if (
        nodes !== undefined &&
        isNonEmptyString(payload.node) &&
        !nodes.includes(payload.node)
    ) {
        return { ok: false, reason: 'malformed' }
    }
    if (
        !isNonEmptyString(payload.jti) ||
        typeof payload.gen !== 'number' ||
        !Number.isInteger(payload.gen) ||
        payload.gen < 1 ||
        !isNonEmptyString(payload.org) ||
        !isNonEmptyString(payload.project) ||
        typeof payload.environment !== 'string' ||
        !isEnvironmentId(payload.environmentId) ||
        !isNonEmptyString(payload.service) ||
        payload.sub !== payload.service ||
        !isNonEmptyString(payload.workload) ||
        !isNonEmptyString(payload.deployment) ||
        !isNonEmptyString(payload.node) ||
        !isNonNegativeInteger(payload.iat) ||
        !isNonNegativeInteger(payload.exp) ||
        payload.exp <= payload.iat
    ) {
        return { ok: false, reason: 'malformed' }
    }

    return {
        ok: true,
        claims: {
            aud: WORKLOAD_TOKEN_AUDIENCE,
            v: WORKLOAD_TOKEN_VERSION,
            jti: payload.jti,
            gen: payload.gen,
            org: payload.org,
            project: payload.project,
            environment: payload.environment,
            environmentId: payload.environmentId,
            service: payload.service,
            sub: payload.sub,
            workload: payload.workload,
            deployment: payload.deployment,
            node: payload.node,
            ...(nodes === undefined ? {} : { nodes }),
            scopes: scopes as readonly string[],
            iat: payload.iat,
            exp: payload.exp,
        },
        signingInput: `${headerPart}.${payloadPart}`,
        signature: signaturePart,
    }
}

const verifyHmacSignature = (
    signingInput: string,
    signaturePart: string,
    secrets: readonly string[]
): boolean => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(signaturePart)) return false
    const signature = Buffer.from(signaturePart, 'base64url')
    if (signature.length !== 32) return false
    let matched = false
    for (const secret of secrets) {
        const expected = createHmac('sha256', Buffer.from(secret, 'utf8'))
            .update(signingInput)
            .digest()
        if (
            expected.length === signature.length &&
            timingSafeEqual(expected, signature)
        ) {
            matched = true
        }
    }
    return matched
}

const sameScopes = (
    left: readonly string[],
    right: readonly string[]
): boolean => {
    if (left.length !== right.length) return false
    const leftSet = new Set(left)
    return right.every((scope) => leftSet.has(scope))
}

const hexHashMatches = (expectedHex: string, presented: Buffer): boolean => {
    if (!/^[0-9a-f]{64}$/.test(expectedHex)) return false
    const expected = Buffer.from(expectedHex, 'hex')
    return (
        expected.length === presented.length &&
        timingSafeEqual(expected, presented)
    )
}

/**
 * Verifies workload bearer tokens against the node-local credential
 * projection synced from the runtime over the admin socket.
 *
 * The token is a compact HS256 JWT signed with the node's platform secret
 * ring (current + previous generations, constant-time compare). Claims are
 * checked against the local SQLite projection by `jti` (credential id),
 * token sha256 hash and immutable metadata, and the credential must be
 * active or retiring inside its overlap window; revoked credentials reject
 * immediately. Expiry is enforced per request via `Clock`.
 *
 * Requirement channel: `AgentStore | NodeState | NodeIdentity`, closed at
 * runtime by the app-wide Effect context and Nest's `useClass` wiring. Failures
 * map to stable distinct `UnixAuthError` codes and never include the token or
 * secret in messages.
 */
export class WorkloadTokenVerifier {
    verify(
        input: UnixAuthInput
    ): Effect.Effect<
        WorkloadPrincipal,
        UnixAuthError,
        AgentStore | NodeState | NodeIdentity
    > {
        const reject = (status: number, code: string, message: string) =>
            Effect.fail(new UnixAuthError({ status, code, message }))
        const storeUnavailable = () =>
            new UnixAuthError({
                status: 500,
                code: 'WORKLOAD_CREDENTIAL_STORE_UNAVAILABLE',
                message:
                    'The node-local workload credential projection is unavailable.',
            })

        const token = input.token
        return Effect.gen(function* () {
            if (token === undefined) {
                return yield* reject(
                    401,
                    'WORKLOAD_TOKEN_MISSING',
                    'A workload bearer token is required.'
                )
            }

            const parsed = parseWorkloadToken(token)
            if (!parsed.ok) {
                return yield* parsed.reason === 'unsupported'
                    ? reject(
                          401,
                          'WORKLOAD_TOKEN_UNSUPPORTED',
                          'The workload token is not supported.'
                      )
                    : reject(
                          401,
                          'WORKLOAD_TOKEN_MALFORMED',
                          'The workload token is malformed.'
                      )
            }
            const claims = parsed.claims

            const nodeState = yield* NodeState
            const state = yield* nodeState
                .state()
                .pipe(Effect.mapError(() => storeUnavailable()))
            const config = state.config
            const currentSecret = config?.platformSecret
            if (
                typeof currentSecret !== 'string' ||
                currentSecret.length === 0
            ) {
                return yield* reject(
                    500,
                    'WORKLOAD_PLATFORM_SECRET_MISSING',
                    'The node has no platform secret to verify workload tokens.'
                )
            }
            const secrets = [
                currentSecret,
                ...(config?.platformSecretPrevious ?? [])
                    .map((entry) => entry.value)
                    .filter(
                        (value): value is string =>
                            typeof value === 'string' && value.length > 0
                    ),
            ]
            if (
                !verifyHmacSignature(
                    parsed.signingInput,
                    parsed.signature,
                    secrets
                )
            ) {
                return yield* reject(
                    401,
                    'WORKLOAD_TOKEN_SIGNATURE_INVALID',
                    'The workload token signature is invalid.'
                )
            }

            const identity = yield* NodeIdentity
            const configuredNodeId = state.config?.nodeId
            const localNodeIds = [
                identity.nodeId,
                ...(typeof configuredNodeId === 'string' &&
                configuredNodeId.length > 0 &&
                configuredNodeId !== identity.nodeId
                    ? [configuredNodeId]
                    : []),
            ]
            const targetNodes = claims.nodes ?? [claims.node]
            if (!targetNodes.some((nodeId) => localNodeIds.includes(nodeId))) {
                return yield* reject(
                    401,
                    'WORKLOAD_TOKEN_WRONG_NODE',
                    'The workload token is bound to another node.'
                )
            }

            const store = yield* AgentStore
            const syncState = yield* store
                .workloadCredentialSyncState()
                .pipe(Effect.mapError(() => storeUnavailable()))
            if (syncState === null) {
                return yield* reject(
                    503,
                    'WORKLOAD_CREDENTIALS_NOT_SYNCED',
                    'No workload credential projection has been synced to this node yet.'
                )
            }

            const credential = yield* store
                .workloadCredential(claims.jti)
                .pipe(Effect.mapError(() => storeUnavailable()))
            if (credential === null) {
                return yield* reject(
                    401,
                    'WORKLOAD_CREDENTIAL_UNKNOWN',
                    'The workload credential is not known on this node.'
                )
            }

            const presentedHash = createHash('sha256')
                .update(token, 'utf8')
                .digest()
            if (!hexHashMatches(credential.tokenHash, presentedHash)) {
                return yield* reject(
                    401,
                    'WORKLOAD_CREDENTIAL_HASH_MISMATCH',
                    'The workload credential does not match the synced credential.'
                )
            }

            if (
                !localNodeIds.includes(credential.nodeId) ||
                !targetNodes.includes(credential.nodeId)
            ) {
                return yield* reject(
                    401,
                    'WORKLOAD_TOKEN_WRONG_NODE',
                    'The workload token is bound to another node.'
                )
            }
            if (credential.deploymentId !== claims.deployment) {
                return yield* reject(
                    401,
                    'WORKLOAD_TOKEN_WRONG_DEPLOYMENT',
                    'The workload token is bound to another deployment.'
                )
            }
            if (
                credential.credentialId !== claims.jti ||
                credential.organizationId !== claims.org ||
                credential.projectId !== claims.project ||
                credential.workloadId !== claims.workload ||
                credential.serviceId !== claims.service ||
                credential.environment !== claims.environment ||
                credential.generation !== claims.gen ||
                !sameScopes(credential.scopes, claims.scopes)
            ) {
                return yield* reject(
                    401,
                    'WORKLOAD_TOKEN_CLAIMS_MISMATCH',
                    'The workload token claims do not match the synced credential.'
                )
            }

            if (
                credential.status === 'revoked' ||
                credential.revokedAt !== null
            ) {
                return yield* reject(
                    401,
                    'WORKLOAD_CREDENTIAL_REVOKED',
                    'The workload credential has been revoked.'
                )
            }

            const now = yield* Clock.currentTimeMillis
            const expiresAt = Math.min(credential.expiresAt, claims.exp * 1_000)
            if (expiresAt <= now) {
                return yield* reject(
                    401,
                    'WORKLOAD_TOKEN_EXPIRED',
                    'The workload token has expired.'
                )
            }
            if (
                credential.status === 'retiring' &&
                (credential.overlapExpiresAt === null ||
                    credential.overlapExpiresAt <= now)
            ) {
                return yield* reject(
                    401,
                    'WORKLOAD_CREDENTIAL_RETIRED',
                    'The workload credential rotation overlap has expired.'
                )
            }

            const principal: WorkloadPrincipal & {
                readonly gen: number
                readonly exp: number
                readonly jti: string
                readonly aud: string
                readonly nodes: readonly string[]
            } = {
                workloadId: credential.workloadId,
                serviceId: credential.serviceId,
                deploymentId: credential.deploymentId,
                projectId: credential.projectId,
                environment: credential.environment,
                organizationId: credential.organizationId,
                environmentId: claims.environmentId,
                node: credential.nodeId,
                scopes: [...claims.scopes],
                expiresAt,
                gen: claims.gen,
                exp: claims.exp,
                jti: claims.jti,
                aud: claims.aud,
                nodes: claims.nodes ?? [claims.node],
            }
            return principal
        })
    }
}

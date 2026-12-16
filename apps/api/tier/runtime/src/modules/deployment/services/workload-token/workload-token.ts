import { createHash, createHmac } from 'node:crypto'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

/**
 * Frozen workload credential format (F01).
 *
 * The token is a compact `header.payload.signature` string, each part
 * base64url, signed HMAC-SHA256 with the platform secret's raw UTF-8 key
 * bytes. The payload field order is part of the format: the signature covers
 * the encoded bytes, so a reordered payload is a different token.
 *
 * Claims:
 * `aud` (deployer-runtime), `v` (1), `jti` (credential id), `gen` (rotation
 * generation), `org` (organization id), `project`, `environment`,
 * `environmentId` (environment UUID, emitted when provided), `service`
 * (`sub` mirrors it), `workload`, `deployment`, `node` (agent node id),
 * `scopes`, `iat`, `exp`.
 */
export type WorkloadTokenClaims = {
    readonly aud: 'deployer-runtime'
    readonly v: 1
    readonly jti: string
    readonly gen: number
    readonly org: string
    readonly project: string
    readonly environment: string
    readonly environmentId?: string
    readonly service: string
    readonly sub: string
    readonly workload: string
    readonly deployment: string
    /** Primary (compatibility) node id. For multi-node tokens this is the first sorted target. */
    readonly node: string
    /** Sorted target node set for multi-node credentials; omitted on legacy single-node mints. */
    readonly nodes?: readonly string[]
    readonly scopes: readonly WorkloadTokenScope[]
    readonly iat: number
    readonly exp: number
}

/** The deployment identity a token is minted FOR; the helper stamps the rest. */
export type WorkloadTokenClaimsInput = {
    readonly credentialId: string
    readonly generation: number
    readonly organizationId: string
    readonly projectId: string
    readonly environment: string
    readonly environmentId?: string | null
    readonly serviceId: string
    readonly workloadId: string
    readonly deploymentId: string
    readonly nodeId: string
    /** Explicit target node set; when present `nodes` carries the sorted unique set. */
    readonly nodeIds?: readonly string[]
    readonly scopes?: readonly string[]
}

export const WORKLOAD_TOKEN_ALGORITHM = 'HS256'
export const WORKLOAD_TOKEN_TYPE = 'DEPLOYER-WORKLOAD'
export const WORKLOAD_TOKEN_AUDIENCE = 'deployer-runtime'
export const WORKLOAD_TOKEN_VERSION = 1

/**
 * Seven days, in seconds (the `exp - iat` span of every minted token).
 * A redeploy mints a fresh token, so a long-lived workload is re-keyed on
 * every release while a leaked token stays a bounded compromise window.
 */
export const WORKLOAD_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60

/** Rotation overlap cap: a retiring credential is accepted at most this long. */
export const WORKLOAD_TOKEN_ROTATION_OVERLAP_SECONDS = 72 * 60 * 60

/**
 * The read-only scope catalogue. Mutating scopes are not granted by default
 * and none exist yet; adding one is an explicit policy decision here plus a
 * handler that enforces it.
 */
export const WORKLOAD_TOKEN_SCOPES = [
    'identity',
    'discovery',
    'config.read',
    'flags.read',
    'logs.read',
] as const
export type WorkloadTokenScope = (typeof WORKLOAD_TOKEN_SCOPES)[number]
export const WORKLOAD_TOKEN_SCOPE_CATALOGUE: readonly WorkloadTokenScope[] =
    WORKLOAD_TOKEN_SCOPES
export const DEFAULT_WORKLOAD_TOKEN_SCOPES: readonly WorkloadTokenScope[] =
    WORKLOAD_TOKEN_SCOPES

const isWorkloadTokenScope = (value: string): value is WorkloadTokenScope =>
    (WORKLOAD_TOKEN_SCOPES as readonly string[]).includes(value)

export const WORKLOAD_TOKEN_ENVIRONMENT_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isWorkloadTokenEnvironmentId(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        WORKLOAD_TOKEN_ENVIRONMENT_ID_PATTERN.test(value)
    )
}

export class WorkloadTokenInvalidScopeError extends RuntimeInvalid {
    constructor(requested: string) {
        super({
            reason: `Unknown workload token scope '${requested}'.`,
        })
    }
}

export function normalizeWorkloadTokenScopes(
    requested?: readonly string[]
): readonly WorkloadTokenScope[] {
    if (requested === undefined) return [...DEFAULT_WORKLOAD_TOKEN_SCOPES]
    const scopes: WorkloadTokenScope[] = []
    for (const scope of requested) {
        if (!isWorkloadTokenScope(scope)) {
            throw new WorkloadTokenInvalidScopeError(scope)
        }
        if (!scopes.includes(scope)) scopes.push(scope)
    }
    return scopes
}

/**
 * Raised when a token cannot be minted. The only current cause is a
 * missing platform secret — and that fails the DEPLOYMENT loudly rather
 * than deploying a workload with no token (or, worse, a token signed with
 * an empty key). No token, no silent skip.
 */
export class WorkloadTokenMintError extends RuntimeInvalid {
    constructor() {
        super({
            reason:
                'Cannot mint a workload runtime token: the platform secret is missing. ' +
                'Refusing to start a workload without its scoped runtime identity.',
        })
    }
}

/**
 * Raised when a workload token cannot be bound to its environment because the
 * deployment has no valid environment UUID. Fail-closed: the attempt must not
 * launch without an environment-scoped runtime identity.
 */
export class WorkloadTokenIdentityError extends RuntimeInvalid {
    constructor(reason: string) {
        super({ reason })
    }
}

const WORKLOAD_TOKEN_HEADER = {
    alg: WORKLOAD_TOKEN_ALGORITHM,
    typ: WORKLOAD_TOKEN_TYPE,
} as const

function base64urlJson(value: unknown): string {
    return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

export function buildWorkloadToken(
    secret: string | null,
    claims: WorkloadTokenClaimsInput,
    nowSeconds: number = Math.floor(Date.now() / 1000)
): { readonly token: string; readonly claims: WorkloadTokenClaims } {
    if (secret === null || secret.length === 0) {
        throw new WorkloadTokenMintError()
    }
    if (!Number.isInteger(claims.generation) || claims.generation < 1) {
        throw new RuntimeInvalid({
            reason: 'Workload token generation must be a positive integer.',
        })
    }

    const environmentId = claims.environmentId ?? null
    if (
        environmentId !== null &&
        !isWorkloadTokenEnvironmentId(environmentId)
    ) {
        throw new WorkloadTokenIdentityError(
            'Cannot mint a workload runtime token: the deployment environment id is not a valid UUID. ' +
                'Refusing to start a workload without its scoped runtime identity.'
        )
    }

    const scopes = normalizeWorkloadTokenScopes(claims.scopes)
    const nodes =
        claims.nodeIds === undefined
            ? null
            : [...new Set(claims.nodeIds.filter((id) => id.length > 0))].sort()
    if (nodes !== null && nodes.length === 0) {
        throw new WorkloadTokenIdentityError(
            'Cannot mint a workload runtime token: the target node set is empty.'
        )
    }
    const payload: WorkloadTokenClaims = {
        aud: WORKLOAD_TOKEN_AUDIENCE,
        v: WORKLOAD_TOKEN_VERSION,
        jti: claims.credentialId,
        gen: claims.generation,
        org: claims.organizationId,
        project: claims.projectId,
        environment: claims.environment,
        ...(environmentId === null ? {} : { environmentId }),
        service: claims.serviceId,
        sub: claims.serviceId,
        workload: claims.workloadId,
        deployment: claims.deploymentId,
        node: nodes === null ? claims.nodeId : (nodes[0] ?? claims.nodeId),
        ...(nodes === null ? {} : { nodes }),
        scopes,
        iat: nowSeconds,
        exp: nowSeconds + WORKLOAD_TOKEN_TTL_SECONDS,
    }

    const signingInput = `${base64urlJson(WORKLOAD_TOKEN_HEADER)}.${base64urlJson(payload)}`
    const signature = createHmac('sha256', Buffer.from(secret, 'utf8'))
        .update(signingInput)
        .digest('base64url')

    return {
        token: `${signingInput}.${signature}`,
        claims: payload,
    }
}

/**
 * Mint a workload's runtime-door token. Fail-closed: a `null`/empty secret
 * throws {@link WorkloadTokenMintError}.
 */
export function mintWorkloadToken(
    secret: string | null,
    claims: WorkloadTokenClaimsInput,
    nowSeconds: number = Math.floor(Date.now() / 1000)
): string {
    return buildWorkloadToken(secret, claims, nowSeconds).token
}

/** sha256 hex of the credential bytes. The plaintext is never persisted. */
export function hashWorkloadToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

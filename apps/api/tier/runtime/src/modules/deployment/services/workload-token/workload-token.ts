import { createHash, createHmac } from 'node:crypto'

import {
    RUNTIME_SCOPE_CATALOGUE,
    runtimeProcedureRegistry,
} from '@deployer/runtime-app-contracts'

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
 * The shared runtime scope catalogue (all 30 scopes). Mutating scopes such as
 * `secrets.write` are valid when explicitly requested or granted by policy,
 * but only scopes a shipped procedure actually requires are minted by default.
 */
export const WORKLOAD_TOKEN_SCOPES = RUNTIME_SCOPE_CATALOGUE
export type WorkloadTokenScope = (typeof WORKLOAD_TOKEN_SCOPES)[number]
export const WORKLOAD_TOKEN_SCOPE_CATALOGUE: readonly WorkloadTokenScope[] =
    WORKLOAD_TOKEN_SCOPES

const isWorkloadTokenScope = (value: string): value is WorkloadTokenScope =>
    (WORKLOAD_TOKEN_SCOPES as readonly string[]).includes(value)

type ScopeFeatureRequirements = ReadonlyMap<
    WorkloadTokenScope,
    readonly (string | null)[]
>

const SCOPE_FEATURE_REQUIREMENTS: ScopeFeatureRequirements = (() => {
    const requirements = new Map<WorkloadTokenScope, Set<string | null>>()
    for (const procedure of runtimeProcedureRegistry) {
        const scope = procedure.scope
        if (typeof scope !== 'string' || !isWorkloadTokenScope(scope)) continue
        const features = requirements.get(scope) ?? new Set<string | null>()
        features.add(procedure.feature)
        requirements.set(scope, features)
    }
    const frozen = new Map<WorkloadTokenScope, readonly (string | null)[]>()
    for (const [scope, features] of requirements) {
        frozen.set(scope, [...features])
    }
    return frozen
})()

/**
 * Scopes that are shipped procedures but stay opt-in through the workload
 * capability policy: never minted by default even though a procedure requires
 * them. `secrets.write` requires both an explicit scope allow and the
 * `secrets` feature in the policy (fail closed).
 */
const POLICY_ONLY_WORKLOAD_TOKEN_SCOPES: readonly WorkloadTokenScope[] = [
    'secrets.write',
]

const POLICY_ONLY_SCOPE_SET = new Set<WorkloadTokenScope>(
    POLICY_ONLY_WORKLOAD_TOKEN_SCOPES
)

const SHIPPED_WORKLOAD_TOKEN_SCOPES: readonly WorkloadTokenScope[] =
    WORKLOAD_TOKEN_SCOPES.filter(
        (scope) =>
            SCOPE_FEATURE_REQUIREMENTS.has(scope) &&
            !POLICY_ONLY_SCOPE_SET.has(scope)
    )

/** Scopes derived from shipped procedures (currently all except secrets.write). */
export const DEFAULT_WORKLOAD_TOKEN_SCOPES: readonly WorkloadTokenScope[] =
    SHIPPED_WORKLOAD_TOKEN_SCOPES

export type WorkloadTokenPolicyScopeInput = {
    readonly allowedFeatures?: readonly string[]
    readonly allowedScopes?: readonly string[]
}

/**
 * Derive the scopes a deployed workload token may carry from the effective
 * capability policy. No policy means the shipped default set. A supplied
 * policy fails closed: scopes must be in `allowedScopes` and at least one
 * procedure requiring the scope must have a null feature or a feature in
 * `allowedFeatures`. Unknown catalogue entries are ignored.
 */
export function deriveDeployedWorkloadTokenScopes(
    policy?: WorkloadTokenPolicyScopeInput | null
): readonly WorkloadTokenScope[] {
    if (policy === undefined || policy === null) {
        return [...DEFAULT_WORKLOAD_TOKEN_SCOPES]
    }
    const allowedScopes = new Set<WorkloadTokenScope>()
    if (Array.isArray(policy.allowedScopes)) {
        for (const scope of policy.allowedScopes) {
            if (typeof scope === 'string' && isWorkloadTokenScope(scope)) {
                allowedScopes.add(scope)
            }
        }
    }
    const allowedFeatures = new Set<string>()
    if (Array.isArray(policy.allowedFeatures)) {
        for (const feature of policy.allowedFeatures) {
            if (typeof feature === 'string') allowedFeatures.add(feature)
        }
    }
    return WORKLOAD_TOKEN_SCOPES.filter((scope) => {
        if (POLICY_ONLY_SCOPE_SET.has(scope)) {
            return allowedScopes.has(scope) && allowedFeatures.has('secrets')
        }
        if (!SHIPPED_WORKLOAD_TOKEN_SCOPES.includes(scope)) return false
        if (!allowedScopes.has(scope)) return false
        const required = SCOPE_FEATURE_REQUIREMENTS.get(scope)
        if (required === undefined) return false
        if (required.includes(null)) return true
        return required.some(
            (feature) => feature !== null && allowedFeatures.has(feature)
        )
    })
}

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

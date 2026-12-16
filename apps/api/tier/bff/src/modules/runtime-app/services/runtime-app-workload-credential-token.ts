import { createHash, createHmac } from 'node:crypto'

const WORKLOAD_TOKEN_HEADER = {
    alg: 'HS256',
    typ: 'DEPLOYER-WORKLOAD',
} as const
const WORKLOAD_TOKEN_AUDIENCE = 'deployer-runtime'
const WORKLOAD_TOKEN_VERSION = 1
const WORKLOAD_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60
const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export type BffWorkloadTokenClaims = {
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
    readonly nodes: readonly string[]
    readonly scopes: readonly string[]
    readonly iat: number
    readonly exp: number
}

export type BuildBffWorkloadTokenInput = {
    readonly credentialId: string
    readonly generation: number
    readonly organizationId: string
    readonly projectId: string
    readonly environment: string
    readonly environmentId: string
    readonly serviceId: string
    readonly workloadId: string
    readonly deploymentId: string
    readonly targetNodeIds: readonly string[]
    readonly scopes: readonly string[]
}

const base64urlJson = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')

/** sha256 hex of the credential bytes; the plaintext is never persisted. */
export function hashBffWorkloadToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

/**
 * Mint a workload token with the same frozen HS256 claims format the runtime
 * and node-agent verifier use, including the sorted multi-node `nodes` claim.
 */
export function buildBffWorkloadToken(
    secret: string | null,
    input: BuildBffWorkloadTokenInput,
    nowSeconds: number = Math.floor(Date.now() / 1_000)
): { readonly token: string; readonly claims: BffWorkloadTokenClaims } {
    if (secret === null || secret.length === 0) {
        throw new Error('the platform secret is missing')
    }
    if (!Number.isInteger(input.generation) || input.generation < 1) {
        throw new Error('workload token generation must be a positive integer')
    }
    if (!UUID_PATTERN.test(input.environmentId)) {
        throw new Error('the credential environment id is not a valid UUID')
    }
    const nodes = [
        ...new Set(
            input.targetNodeIds
                .map((nodeId) => nodeId.trim())
                .filter((nodeId) => nodeId.length > 0)
        ),
    ].sort()
    if (nodes.length === 0) {
        throw new Error('the target node set is empty')
    }
    const payload: BffWorkloadTokenClaims = {
        aud: WORKLOAD_TOKEN_AUDIENCE,
        v: WORKLOAD_TOKEN_VERSION,
        jti: input.credentialId,
        gen: input.generation,
        org: input.organizationId,
        project: input.projectId,
        environment: input.environment,
        environmentId: input.environmentId,
        service: input.serviceId,
        sub: input.serviceId,
        workload: input.workloadId,
        deployment: input.deploymentId,
        node: nodes[0] ?? '',
        nodes,
        scopes: [...input.scopes],
        iat: nowSeconds,
        exp: nowSeconds + WORKLOAD_TOKEN_TTL_SECONDS,
    }
    const signingInput = `${base64urlJson(WORKLOAD_TOKEN_HEADER)}.${base64urlJson(payload)}`
    const signature = createHmac('sha256', Buffer.from(secret, 'utf8'))
        .update(signingInput)
        .digest('base64url')
    return { token: `${signingInput}.${signature}`, claims: payload }
}

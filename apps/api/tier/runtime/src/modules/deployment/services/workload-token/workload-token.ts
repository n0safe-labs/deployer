import { createHmac } from 'node:crypto'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

/**
 * The claims a workload token carries, in the exact JSON field order the
 * token is minted with (`aud, sub, deployment, project, environment, scopes,
 * iat, exp`). The order is part of the format: the signature covers the
 * encoded bytes, so a reordered payload is a different token.
 */
export type WorkloadTokenClaims = {
    readonly aud: 'deployer-runtime'
    readonly sub: string
    readonly deployment: string
    readonly project: string | null
    readonly environment: string
    readonly scopes: readonly string[]
    readonly iat: number
    readonly exp: number
}

/** The deployment identity a token is minted FOR; the helper stamps the rest. */
export type WorkloadTokenClaimsInput = {
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string | null
    readonly environment: string
}

/**
 * Seven days, in seconds (the `exp - iat` span of every minted token).
 *
 * Why a week: a redeploy mints a fresh token, so a long-lived workload is
 * re-keyed on every release — but a token that must survive until the next
 * redeploy still needs a bounded lifetime, because a leaked token is a
 * bounded compromise window only while its expiry is. Seven days bounds
 * that window; nothing here assumes it is alive forever.
 */
export const WORKLOAD_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60

/**
 * Raised when a token cannot be minted. The only current cause is a
 * missing workload purpose secret — and that fails the DEPLOYMENT loudly
 * rather than deploying a workload with no token (or, worse, a token signed
 * with an empty key). No token, no silent skip.
 */
export class WorkloadTokenMintError extends RuntimeInvalid {
    constructor() {
        super({
            reason:
                'Cannot mint a workload runtime token: the workload purpose secret is missing. ' +
                'Refusing to start a workload without its scoped runtime identity.',
        })
    }
}

const WORKLOAD_TOKEN_HEADER = {
    alg: 'HS256',
    typ: 'DEPLOYER-WORKLOAD',
} as const

function base64urlJson(value: unknown): string {
    return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

/**
 * Mint a workload's runtime-door token: a compact `header.payload.signature`
 * string, each part base64url, signed HMAC-SHA256 with the workload purpose
 * secret as the raw UTF-8 key bytes.
 *
 * Fail-closed: a `null`/empty secret throws {@link WorkloadTokenMintError}
 * so the deployment fails instead of starting a workload that carries no
 * (or a trivially forgeable) identity.
 */
export function mintWorkloadToken(
    secret: string | null,
    claims: WorkloadTokenClaimsInput,
    nowSeconds: number = Math.floor(Date.now() / 1000)
): string {
    if (secret === null || secret.length === 0) {
        throw new WorkloadTokenMintError()
    }

    const payload: WorkloadTokenClaims = {
        aud: 'deployer-runtime',
        sub: claims.serviceId,
        deployment: claims.deploymentId,
        project: claims.projectId,
        environment: claims.environment,
        scopes: [
            'identity',
            'discovery',
            'logs.read',
            'metrics.read',
            'config.read',
            'flags.read',
            'jobs.read',
            'jobs.run',
        ],
        iat: nowSeconds,
        exp: nowSeconds + WORKLOAD_TOKEN_TTL_SECONDS,
    }

    const signingInput = `${base64urlJson(WORKLOAD_TOKEN_HEADER)}.${base64urlJson(payload)}`
    const signature = createHmac('sha256', Buffer.from(secret, 'utf8'))
        .update(signingInput)
        .digest('base64url')

    return `${signingInput}.${signature}`
}

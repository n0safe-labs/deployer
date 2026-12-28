import { createHmac } from 'node:crypto'

import {
    mintWorkloadToken,
    WORKLOAD_TOKEN_TTL_SECONDS,
    type WorkloadTokenClaimsInput,
} from '../../../api/tier/runtime/src/modules/deployment/services/workload-token/workload-token'

/** The claims every runtime-door fixture in this app uses. */
export const WORKLOAD_CLAIMS = {
    serviceId: 'svc-worker',
    deploymentId: 'dep-e2e',
    projectId: 'proj-e2e',
    environment: 'production',
} as const satisfies WorkloadTokenClaimsInput

export const FULL_WORKLOAD_SCOPES = [
    'identity',
    'discovery',
    'logs.read',
    'metrics.read',
    'config.read',
    'flags.read',
    'jobs.read',
    'jobs.run',
] as const

export const LIMITED_WORKLOAD_SCOPES = [
    'identity',
    'discovery',
    'metrics.read',
] as const

const HEADER = {
    alg: 'HS256',
    typ: 'DEPLOYER-WORKLOAD',
} as const

const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')

/**
 * The real production minter: tokens that must pass the runtime door's
 * verifier and carry every scope are always minted with this function.
 */
export function mintFullWorkloadToken(
    secret: string,
    nowSeconds?: number
): string {
    return mintWorkloadToken(secret, WORKLOAD_CLAIMS, nowSeconds)
}

/**
 * TEST-ONLY no-logs minter.
 *
 * The production `mintWorkloadToken` has no scope parameter, so the conformance
 * and 403 fixtures need a token in the exact same header/payload format with
 * `logs.read` removed. Keep the key order (`aud, sub, deployment, project,
 * environment, scopes, iat, exp`) and the HS256/raw-UTF-8-secret signing here;
 * never teach production minting to emit a reduced scope set.
 */
export function mintLimitedWorkloadToken(
    secret: string,
    claims: WorkloadTokenClaimsInput = WORKLOAD_CLAIMS,
    nowSeconds: number = Math.floor(Date.now() / 1000)
): string {
    if (secret.length === 0) throw new Error('secret must not be empty')

    const payload = {
        aud: 'deployer-runtime',
        sub: claims.serviceId,
        deployment: claims.deploymentId,
        project: claims.projectId,
        environment: claims.environment,
        scopes: LIMITED_WORKLOAD_SCOPES,
        iat: nowSeconds,
        exp: nowSeconds + WORKLOAD_TOKEN_TTL_SECONDS,
    }
    const signingInput = `${encode(HEADER)}.${encode(payload)}`
    const signature = createHmac('sha256', Buffer.from(secret, 'utf8'))
        .update(signingInput)
        .digest('base64url')
    return `${signingInput}.${signature}`
}

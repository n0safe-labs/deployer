import { createHmac, timingSafeEqual } from 'node:crypto'

import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts, runtimeScopeSchema } from '../meta/protocol'

export {
    GATEWAY_EXCHANGE_SCOPE,
    GATEWAY_FEATURE,
    GATEWAY_FEATURE_SCOPES,
    GATEWAY_PROCEDURE_REGISTRY_ADDITIONS,
    GATEWAY_READ_SCOPE,
    GATEWAY_REVOKE_SCOPE,
} from './registry'

export const GATEWAY_NODE_ASSERTION_HEADER = 'x-deployer-gateway-node-assertion'
export const GATEWAY_NODE_ASSERTION_KIND = 'gateway-node-assertion' as const
export const GATEWAY_NODE_ASSERTION_AUDIENCE = 'runtime' as const
export const GATEWAY_NODE_ASSERTION_TTL_SECONDS = 60
export const GATEWAY_NODE_ASSERTION_MAX_TTL_SECONDS = 120
export const GATEWAY_NODE_ASSERTION_KEY_PURPOSE =
    'deployer:gateway-node-assertion:v1'

const MAX_FUTURE_SKEW_SECONDS = 5

export const runtimeGatewayTokenExchangeInputSchema = z
    .object({
        audience: z.string().min(1).max(200).optional(),
        scopes: z.array(runtimeScopeSchema).max(64).optional(),
        ttlSeconds: z.number().int().min(60).max(3600).default(900),
        nonce: z.string().min(1).max(200).optional(),
    })
    .strict()

export type RuntimeGatewayTokenExchangeInput = z.input<
    typeof runtimeGatewayTokenExchangeInputSchema
>

const runtimeGatewayPrincipalFields = {
    principalKind: z.enum(['workload', 'app_instance']),
    workloadId: z.string().nullable(),
    serviceId: z.string().nullable(),
    deploymentId: z.string().nullable(),
    appInstanceId: z.string().nullable(),
    appInstanceLabel: z.string().nullable(),
    organizationId: z.string().nullable(),
    nodeId: z.string(),
    audience: z.string(),
    scopes: z.array(runtimeScopeSchema),
    issuedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    jti: z.string(),
}

export const runtimeGatewayTokenExchangeSchema = z.object({
    sessionId: z.string(),
    token: z.string(),
    tokenType: z.literal('Bearer'),
    ...runtimeGatewayPrincipalFields,
})

export type RuntimeGatewayTokenExchange = z.infer<
    typeof runtimeGatewayTokenExchangeSchema
>

export const runtimeGatewaySessionSchema = z.object({
    sessionId: z.string(),
    ...runtimeGatewayPrincipalFields,
    revokedAt: z.iso.datetime().nullable(),
})

export type RuntimeGatewaySession = z.infer<typeof runtimeGatewaySessionSchema>

export const runtimeGatewayRevokeInputSchema = z
    .object({
        sessionId: z.uuid().optional(),
        jti: z.string().min(1).max(200).optional(),
        all: z.boolean().optional(),
    })
    .strict()

export type RuntimeGatewayRevokeInput = z.input<
    typeof runtimeGatewayRevokeInputSchema
>

export const runtimeGatewayRevokeSchema = z.object({
    revoked: z.number().int().nonnegative(),
    revokedAt: z.iso.datetime(),
    sessionIds: z.array(z.string()),
})

export type RuntimeGatewayRevoke = z.infer<typeof runtimeGatewayRevokeSchema>

export const gatewayNodeAssertionClaimsSchema = z.object({
    v: z.literal(1),
    kind: z.literal(GATEWAY_NODE_ASSERTION_KIND),
    aud: z.literal(GATEWAY_NODE_ASSERTION_AUDIENCE),
    nodeId: z.string().min(1).max(200),
    requestId: z.string().min(1).max(200),
    jti: z.string().min(1).max(200),
    iat: z.number().int().nonnegative(),
    exp: z.number().int(),
})

export type GatewayNodeAssertionClaims = z.infer<
    typeof gatewayNodeAssertionClaimsSchema
>

export type GatewayNodeAssertionInput = {
    readonly nodeId: string
    readonly requestId: string
    readonly jti: string
    readonly iat?: number
    readonly ttlSeconds?: number
}

export type GatewayNodeAssertionVerifyFailureReason =
    'malformed' | 'signature_invalid' | 'wrong_audience' | 'expired'

export type GatewayNodeAssertionVerifyResult =
    | { readonly ok: true; readonly claims: GatewayNodeAssertionClaims }
    | {
          readonly ok: false
          readonly reason: GatewayNodeAssertionVerifyFailureReason
      }

const gatewayNodeAssertionUnverifiedClaimsSchema =
    gatewayNodeAssertionClaimsSchema.extend({
        aud: z.string().min(1).max(200),
    })

const deriveGatewayNodeAssertionKey = (secret: string): Buffer =>
    createHmac('sha256', secret)
        .update(GATEWAY_NODE_ASSERTION_KEY_PURPOSE)
        .digest()

const signGatewayNodeAssertionPayload = (
    payload: string,
    secret: string
): string =>
    createHmac('sha256', deriveGatewayNodeAssertionKey(secret))
        .update(payload)
        .digest('base64url')

/** Sign a short-lived node-agent gateway assertion as `payload.signature`. */
export function signGatewayNodeAssertion(
    secret: string,
    input: GatewayNodeAssertionInput,
    nowSeconds: number = Math.floor(Date.now() / 1000)
): string {
    if (typeof secret !== 'string' || secret.trim() === '') {
        throw new Error('Gateway node assertion secret must not be empty')
    }
    const iat = Math.floor(input.iat ?? nowSeconds)
    const ttl = Math.min(
        Math.max(
            1,
            Math.floor(input.ttlSeconds ?? GATEWAY_NODE_ASSERTION_TTL_SECONDS)
        ),
        GATEWAY_NODE_ASSERTION_MAX_TTL_SECONDS
    )
    const claims = gatewayNodeAssertionClaimsSchema.parse({
        v: 1,
        kind: GATEWAY_NODE_ASSERTION_KIND,
        aud: GATEWAY_NODE_ASSERTION_AUDIENCE,
        nodeId: input.nodeId,
        requestId: input.requestId,
        jti: input.jti,
        iat,
        exp: iat + ttl,
    })
    const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString(
        'base64url'
    )
    return `${payload}.${signGatewayNodeAssertionPayload(payload, secret)}`
}

/**
 * Verify a node-agent gateway assertion against one or more rotating secrets.
 * Fail-closed: every failure has a typed reason and never echoes the token.
 */
export function verifyGatewayNodeAssertion(
    header: string,
    secrets: string | readonly string[],
    nowSeconds: number = Math.floor(Date.now() / 1000)
): GatewayNodeAssertionVerifyResult {
    const parts = typeof header === 'string' ? header.split('.') : []
    if (parts.length !== 2) return { ok: false, reason: 'malformed' }
    const payload = parts[0] ?? ''
    const signature = parts[1] ?? ''
    if (payload === '' || signature === '') {
        return { ok: false, reason: 'malformed' }
    }

    const candidates = typeof secrets === 'string' ? [secrets] : secrets
    const actualSignature = Buffer.from(signature, 'utf8')
    let signerFound = false
    for (const secret of candidates) {
        if (typeof secret !== 'string' || secret.trim() === '') continue
        const expected = Buffer.from(
            signGatewayNodeAssertionPayload(payload, secret),
            'utf8'
        )
        if (
            expected.length === actualSignature.length &&
            timingSafeEqual(expected, actualSignature)
        ) {
            signerFound = true
            break
        }
    }
    if (!signerFound) return { ok: false, reason: 'signature_invalid' }

    let decoded: unknown
    try {
        decoded = JSON.parse(
            Buffer.from(payload, 'base64url').toString('utf8')
        ) as unknown
    } catch {
        return { ok: false, reason: 'malformed' }
    }
    const parsed = gatewayNodeAssertionUnverifiedClaimsSchema.safeParse(decoded)
    if (!parsed.success) return { ok: false, reason: 'malformed' }
    const claims = parsed.data

    if (claims.aud !== GATEWAY_NODE_ASSERTION_AUDIENCE) {
        return { ok: false, reason: 'wrong_audience' }
    }

    const now = Math.floor(nowSeconds)
    if (
        claims.exp <= now ||
        claims.exp <= claims.iat ||
        claims.exp - claims.iat > GATEWAY_NODE_ASSERTION_MAX_TTL_SECONDS ||
        claims.iat > now + MAX_FUTURE_SKEW_SECONDS
    ) {
        return { ok: false, reason: 'expired' }
    }

    const strict = gatewayNodeAssertionClaimsSchema.safeParse(claims)
    if (!strict.success) return { ok: false, reason: 'malformed' }
    return { ok: true, claims: strict.data }
}

export const runtimeGatewayAppInstanceVerifyInputSchema = z
    .object({
        token: z.string().min(1).max(512),
    })
    .strict()

export type RuntimeGatewayAppInstanceVerifyInput = z.infer<
    typeof runtimeGatewayAppInstanceVerifyInputSchema
>

export const runtimeGatewayAppInstanceVerifySchema = z.discriminatedUnion(
    'ok',
    [
        z.object({
            ok: z.literal(true),
            appInstanceId: z.uuid(),
            label: z.string(),
            kind: z.enum(['managed', 'external']),
            scopes: z.array(z.string()),
            tokenGeneration: z.number().int().min(1),
            expiresAt: z.iso.datetime(),
        }),
        z.object({
            ok: z.literal(false),
            reason: z.string(),
        }),
    ]
)

export type RuntimeGatewayAppInstanceVerify = z.infer<
    typeof runtimeGatewayAppInstanceVerifySchema
>

export const runtimeGatewayTokenExchangeContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/gateway/token',
})
    .input((b) => b.body(runtimeGatewayTokenExchangeInputSchema))
    .output(runtimeGatewayTokenExchangeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeGatewaySessionContract = standard
    .zod(runtimeGatewaySessionSchema, 'runtimeGatewaySession')
    .list()
    .path('/v1/gateway/session')
    .input((b) => b.query(z.object({})))
    .output(runtimeGatewaySessionSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeGatewayRevokeContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/gateway/revoke',
})
    .input((b) => b.body(runtimeGatewayRevokeInputSchema))
    .output(runtimeGatewayRevokeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

/** Domain-app helper route on runtime-tier (called by the gateway server). */
export const runtimeGatewayAppInstanceVerifyContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/gateway/app-instance/verify',
})
    .input((b) => b.body(runtimeGatewayAppInstanceVerifyInputSchema))
    .output(runtimeGatewayAppInstanceVerifySchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeGatewayDomainVerifyContract =
    runtimeGatewayAppInstanceVerifyContract

export const runtimeGatewayContract = oc.router({
    tokenExchange: runtimeGatewayTokenExchangeContract,
    session: runtimeGatewaySessionContract,
    revoke: runtimeGatewayRevokeContract,
})

export type RuntimeGatewayContract = typeof runtimeGatewayContract

import { createHmac, timingSafeEqual } from 'node:crypto'

import { Clock, Context, Effect } from 'effect'

import { Unauthenticated } from '@deployer/nest-effect'

import { PurposeSecrets } from '../node-state/purpose-secrets'

import { WorkloadSecretUnavailable } from './workload-secret-unavailable'

import type { WorkloadPrincipal } from './workload-principal'

const WORKLOAD_TOKEN_ALG = 'HS256'
const WORKLOAD_TOKEN_TYP = 'DEPLOYER-WORKLOAD'
const WORKLOAD_TOKEN_AUD = 'deployer-runtime'
const BASE64URL_PART = /^[A-Za-z0-9_-]+$/

type WorkloadTokenClaims = {
    readonly sub: string
    readonly deployment: string
    readonly project: string
    readonly environment: string
    readonly scopes: readonly string[]
    readonly exp: number
}

type ParsedWorkloadToken = {
    readonly signingInput: string
    readonly signature: Buffer
    readonly claims: WorkloadTokenClaims
}

export type WorkloadAuthError = Unauthenticated | WorkloadSecretUnavailable

export type WorkloadTokenVerifierShape = {
    readonly verify: (
        token: string
    ) => Effect.Effect<WorkloadPrincipal, WorkloadAuthError, PurposeSecrets>
}

const unauthenticated = (): Unauthenticated =>
    new Unauthenticated({
        reason: 'A valid workload token is required.',
    })

const secretUnavailable = (): WorkloadSecretUnavailable =>
    new WorkloadSecretUnavailable({})

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value)

const isStringArray = (value: unknown): value is readonly string[] =>
    Array.isArray(value) &&
    value.every((item: unknown) => typeof item === 'string')

const isWorkloadTokenHeader = (value: unknown): boolean => {
    if (!isPlainObject(value)) return false
    return value.alg === WORKLOAD_TOKEN_ALG && value.typ === WORKLOAD_TOKEN_TYP
}

const readWorkloadTokenClaims = (
    value: unknown
): WorkloadTokenClaims | undefined => {
    if (!isPlainObject(value)) return undefined
    const { aud, sub, deployment, project, environment, scopes, iat, exp } =
        value
    if (aud !== WORKLOAD_TOKEN_AUD) return undefined
    if (
        typeof sub !== 'string' ||
        sub.length === 0 ||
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
        project: typeof project === 'string' ? project : '',
        environment,
        scopes,
        exp,
    }
}

const decodeBase64urlJson = (part: string): unknown =>
    JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown

const parseWorkloadToken = (token: string): ParsedWorkloadToken | undefined => {
    try {
        const parts = token.split('.')
        if (parts.length !== 3) return undefined
        const [encodedHeader, encodedPayload, encodedSignature] = parts
        if (
            encodedHeader === undefined ||
            encodedPayload === undefined ||
            encodedSignature === undefined ||
            !BASE64URL_PART.test(encodedHeader) ||
            !BASE64URL_PART.test(encodedPayload) ||
            !BASE64URL_PART.test(encodedSignature)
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

/** Deduplicates accepted secrets preserving acceptance order and skips unusable blanks. */
export function mergeAcceptedWorkloadSecrets(
    workload: readonly string[],
    claim: readonly string[]
): readonly string[] {
    const seen = new Set<string>()
    const accepted: string[] = []
    for (const value of [...workload, ...claim]) {
        if (typeof value !== 'string' || value.trim().length === 0) continue
        if (seen.has(value)) continue
        seen.add(value)
        accepted.push(value)
    }
    return accepted
}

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

const principalFromClaims = (
    claims: WorkloadTokenClaims
): WorkloadPrincipal => ({
    workloadId: `${claims.sub}:${claims.deployment}`,
    serviceId: claims.sub,
    deploymentId: claims.deployment,
    projectId: claims.project,
    environment: claims.environment,
    scopes: [...claims.scopes],
    expiresAt: claims.exp * 1000,
})

const verifyParsedWorkloadToken = (
    token: ParsedWorkloadToken,
    secrets: readonly string[],
    nowMs: number
): WorkloadPrincipal | null => {
    if (secrets.length === 0) return null
    if (!secrets.some((secret) => signatureMatches(token, secret))) return null
    if (token.claims.exp * 1000 <= nowMs) return null
    return principalFromClaims(token.claims)
}

/**
 * Pure workload token verifier: parses the compact HS256 token, tries every
 * accepted secret in order, then enforces the expiry boundary. Returns `null`
 * for any invalid, expired, malformed or wrong-signer token.
 */
export function verifyWorkloadToken(
    token: string,
    secrets: readonly string[],
    nowMs: number
): WorkloadPrincipal | null {
    const parsed = parseWorkloadToken(token)
    if (parsed === undefined) return null
    return verifyParsedWorkloadToken(parsed, secrets, nowMs)
}

const acceptedSecrets = (): Effect.Effect<
    readonly string[],
    WorkloadSecretUnavailable,
    PurposeSecrets
> =>
    Effect.gen(function* () {
        const secrets = yield* PurposeSecrets
        const workload = yield* secrets.accepted('workload')
        const claim = yield* secrets.accepted('claim')
        return mergeAcceptedWorkloadSecrets(workload, claim)
    }).pipe(Effect.catchCause(() => Effect.fail(secretUnavailable())))

export class WorkloadTokenVerifier extends Context.Service<
    WorkloadTokenVerifier,
    WorkloadTokenVerifierShape
>()('workload-auth/WorkloadTokenVerifier') {
    static readonly live = class WorkloadTokenVerifierImpl implements WorkloadTokenVerifierShape {
        verify(
            token: string
        ): Effect.Effect<WorkloadPrincipal, WorkloadAuthError, PurposeSecrets> {
            return Effect.gen(function* () {
                if (typeof token !== 'string' || token.length === 0) {
                    return yield* Effect.fail(unauthenticated())
                }
                const parsed = parseWorkloadToken(token)
                if (parsed === undefined) {
                    return yield* Effect.fail(unauthenticated())
                }
                const secrets = yield* acceptedSecrets()
                if (secrets.length === 0) {
                    return yield* Effect.fail(secretUnavailable())
                }
                const nowMs = yield* Clock.currentTimeMillis
                const principal = verifyParsedWorkloadToken(
                    parsed,
                    secrets,
                    nowMs
                )
                if (principal === null) {
                    return yield* Effect.fail(unauthenticated())
                }
                return principal
            })
        }
    }
}

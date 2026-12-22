import {
    createHash,
    createHmac,
    randomBytes,
    randomUUID,
    timingSafeEqual,
} from 'node:crypto'

import { Context, Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type {
    RuntimeStepUpAction,
    RuntimeStepUpIssueInput,
    RuntimeStepUpProof,
} from '@deployer/runtime-app-contracts/modules/platform-secret-bindings/index'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    RuntimeAppPlatformSecretBindingsRepository,
    type RuntimeAppPlatformSecretBindingsRepositoryShape,
} from './runtime-app.platform-secret-bindings.repository'

export const RUNTIME_STEP_UP_DEFAULT_TTL_SECONDS = 60
export const RUNTIME_STEP_UP_MAX_TTL_SECONDS = 300
export const RUNTIME_STEP_UP_PROOF_VERSION = 'v1' as const

const PLATFORM_SECRET_UNAVAILABLE_DETAILS = {
    dependency: 'platform-secret',
    manualPath: 'Configure the platform secret ring',
} as const

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const NONCE_PATTERN = /^[0-9a-f]{32}$/
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{20,128}$/

export type RuntimeAppStepUpErrorCode =
    | 'INVALID_ARGUMENT'
    | 'PERMISSION_DENIED'
    | 'CONFLICT'
    | 'FAILED_PRECONDITION'
    | 'UNAVAILABLE'

/** Typed step-up failure; never carries a raw proof or platform secret. */
export class RuntimeAppStepUpError extends Error {
    constructor(
        readonly statusCode: number,
        readonly code: RuntimeAppStepUpErrorCode,
        readonly reason: string,
        message: string,
        readonly details: Record<string, unknown> = {}
    ) {
        super(message)
        this.name = 'RuntimeAppStepUpError'
    }
}

export const stepUpScopeForAction = (
    action: RuntimeStepUpAction
): 'secrets.read' | 'secrets.write' =>
    action === 'secret.bind' || action === 'secret.write'
        ? 'secrets.write'
        : 'secrets.read'

/** Bind a proof to one stable workload principal and deployment. */
export function stepUpPrincipalHash(claims: WorkloadAssertionClaims): string {
    return createHash('sha256')
        .update(
            `${claims.organizationId}|${claims.projectId}|${claims.serviceId}|${claims.deploymentId}|${claims.sub}`,
            'utf8'
        )
        .digest('hex')
}

export type StepUpProofSigningInput = {
    readonly proofId: string
    readonly nonce: string
    readonly principalHash: string
    readonly action: RuntimeStepUpAction
    readonly resourceRef: string
    readonly expiresAt: Date
}

export function stepUpSigningInput(input: StepUpProofSigningInput): string {
    return `${RUNTIME_STEP_UP_PROOF_VERSION}.${input.proofId}.${input.nonce}.${input.principalHash}.${input.action}.${input.resourceRef}.${input.expiresAt.toISOString()}`
}

const hmacBase64url = (secret: string, payload: string): string =>
    createHmac('sha256', secret).update(payload).digest('base64url')

const sha256Hex = (value: string): string =>
    createHash('sha256').update(value, 'utf8').digest('hex')

function timingSafeEqualText(left: string, right: string): boolean {
    const leftBuffer = Buffer.from(left, 'utf8')
    const rightBuffer = Buffer.from(right, 'utf8')
    if (leftBuffer.length !== rightBuffer.length) return false
    return timingSafeEqual(leftBuffer, rightBuffer)
}

export type ParsedStepUpProof = {
    readonly proofId: string
    readonly nonce: string
    readonly signature: string
}

/** Parse the unverified `v1.<proofId>.<nonce>.<hmac>` envelope. */
export function parseStepUpProof(proof: string): ParsedStepUpProof | null {
    if (typeof proof !== 'string' || proof.length === 0) return null
    const parts = proof.split('.')
    if (parts.length !== 4) return null
    const [version, proofId, nonce, signature] = parts
    if (
        version !== RUNTIME_STEP_UP_PROOF_VERSION ||
        proofId === undefined ||
        nonce === undefined ||
        signature === undefined ||
        !UUID_PATTERN.test(proofId) ||
        !NONCE_PATTERN.test(nonce) ||
        !SIGNATURE_PATTERN.test(signature)
    ) {
        return null
    }
    return { proofId, nonce, signature }
}

export function resolveStepUpTtlSeconds(explicit?: number): number {
    const raw =
        explicit ??
        Number(
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime step-up TTL knob, not a build input
            process.env.RUNTIME_STEP_UP_PROOF_TTL_SECONDS ?? Number.NaN
        )
    if (!Number.isFinite(raw) || raw <= 0) {
        return RUNTIME_STEP_UP_DEFAULT_TTL_SECONDS
    }
    return Math.min(
        RUNTIME_STEP_UP_MAX_TTL_SECONDS,
        Math.max(1, Math.floor(raw))
    )
}

export type RuntimeStepUpVerification = {
    readonly proofId: string
    readonly action: RuntimeStepUpAction
    readonly resourceRef: string
    readonly verifiedAt: Date
}

export type RuntimeStepUpVerifyInput = {
    readonly proof: string
    readonly action: RuntimeStepUpAction
    readonly resourceRef: string
}

export type RuntimeAppStepUpServiceOptions = {
    readonly now?: () => Date
    readonly ttlSeconds?: number
}

export type RuntimeAppStepUpServiceShape = {
    readonly issue: (
        claims: WorkloadAssertionClaims,
        input: RuntimeStepUpIssueInput
    ) => Effect.Effect<
        RuntimeStepUpProof,
        RuntimeAppStepUpError,
        RuntimeAppPlatformSecretBindingsRepository | PlatformSecret
    >
    readonly verifyAndConsume: (
        claims: WorkloadAssertionClaims,
        input: RuntimeStepUpVerifyInput
    ) => Effect.Effect<
        RuntimeStepUpVerification,
        RuntimeAppStepUpError,
        RuntimeAppPlatformSecretBindingsRepository | PlatformSecret
    >
}

function attemptStore<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppStepUpError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof RuntimeAppStepUpError
                ? cause
                : new RuntimeAppStepUpError(
                      503,
                      'UNAVAILABLE',
                      'store_unavailable',
                      'Runtime step-up store is unavailable'
                  ),
    })
}

type StepUpAuditParams = {
    readonly action: 'step_up.issue' | 'step_up.verify'
    readonly outcome: 'allowed' | 'denied' | 'failed'
    readonly resourceId: string | null
    readonly reason?: string | null
    readonly metadata?: Record<string, unknown> | null
}

function stepUpAuditEvent(
    claims: WorkloadAssertionClaims,
    now: Date,
    params: StepUpAuditParams
): RuntimeAppAuditEventInsert {
    return {
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        action: params.action,
        resourceType: 'step_up_proof',
        resourceId: params.resourceId,
        outcome: params.outcome,
        reason: params.reason ?? null,
        requestId: claims.requestId,
        traceparent: claims.traceparent,
        leaseId: null,
        metadata: params.metadata ?? null,
        createdAt: now,
    }
}

function failAudited(
    repository: RuntimeAppPlatformSecretBindingsRepositoryShape,
    claims: WorkloadAssertionClaims,
    now: Date,
    params: Omit<StepUpAuditParams, 'outcome'> & {
        readonly outcome: 'denied' | 'failed'
    },
    error: RuntimeAppStepUpError
): Effect.Effect<never, RuntimeAppStepUpError> {
    return Effect.gen(function* () {
        yield* Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                await repository.recordAudit(
                    stepUpAuditEvent(claims, now, {
                        ...params,
                        reason: error.reason,
                    })
                )
            },
            catch: () => undefined,
        }).pipe(Effect.catch(() => Effect.succeed(undefined)))
        return yield* Effect.fail(error)
    })
}

/**
 * Single-use workload step-up proofs: issued for one principal, action and
 * resource, verified against the platform-secret ring, persisted as a token
 * hash and consumed atomically. Raw proofs are never stored, logged or
 * audited.
 */
export class RuntimeAppStepUpService extends Context.Service<
    RuntimeAppStepUpService,
    RuntimeAppStepUpServiceShape
>()('runtime/RuntimeAppStepUpService') {
    static readonly live = class RuntimeAppStepUpServiceImpl implements RuntimeAppStepUpServiceShape {
        private readonly now: () => Date
        private readonly ttlSeconds: number

        constructor(options: RuntimeAppStepUpServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
            this.ttlSeconds = resolveStepUpTtlSeconds(options.ttlSeconds)
        }

        issue(
            claims: WorkloadAssertionClaims,
            input: RuntimeStepUpIssueInput
        ): ReturnType<RuntimeAppStepUpServiceShape['issue']> {
            return Effect.gen({ self: this }, function* () {
                const repository =
                    yield* RuntimeAppPlatformSecretBindingsRepository
                const now = this.now()
                const requiredScope = stepUpScopeForAction(input.action)
                if (!claims.scopes.includes(requiredScope)) {
                    return yield* failAudited(
                        repository,
                        claims,
                        now,
                        {
                            action: 'step_up.issue',
                            outcome: 'denied',
                            resourceId: null,
                            metadata: {
                                action: input.action,
                                requiredScope,
                            },
                        },
                        new RuntimeAppStepUpError(
                            403,
                            'PERMISSION_DENIED',
                            'scope_missing',
                            `Workload token lacks required scope: ${requiredScope}`,
                            { scope: requiredScope }
                        )
                    )
                }
                const resourceRef = input.resourceRef.trim()
                if (resourceRef.length === 0) {
                    return yield* failAudited(
                        repository,
                        claims,
                        now,
                        {
                            action: 'step_up.issue',
                            outcome: 'failed',
                            resourceId: null,
                        },
                        new RuntimeAppStepUpError(
                            400,
                            'INVALID_ARGUMENT',
                            'invalid_resource_ref',
                            'A step-up resource ref is required'
                        )
                    )
                }

                const platformSecret = yield* PlatformSecret
                const signingKey = yield* platformSecret
                    .get()
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (
                    typeof signingKey !== 'string' ||
                    signingKey.trim().length === 0
                ) {
                    return yield* failAudited(
                        repository,
                        claims,
                        now,
                        {
                            action: 'step_up.issue',
                            outcome: 'failed',
                            resourceId: null,
                            metadata: { dependency: 'platform-secret' },
                        },
                        new RuntimeAppStepUpError(
                            503,
                            'UNAVAILABLE',
                            'step_up_unavailable',
                            'Step-up proof service is unavailable',
                            {
                                ...PLATFORM_SECRET_UNAVAILABLE_DETAILS,
                            }
                        )
                    )
                }

                const proofId = randomUUID()
                const nonce = randomBytes(16).toString('hex')
                const principalHash = stepUpPrincipalHash(claims)
                const expiresAt = new Date(
                    now.getTime() + this.ttlSeconds * 1_000
                )
                const signingInput = stepUpSigningInput({
                    proofId,
                    nonce,
                    principalHash,
                    action: input.action,
                    resourceRef,
                    expiresAt,
                })
                const signature = hmacBase64url(signingKey, signingInput)
                const proof = `v1.${proofId}.${nonce}.${signature}`
                const tokenHash = sha256Hex(proof)

                yield* attemptStore(() =>
                    repository.insertStepUpProof({
                        id: proofId,
                        organizationId: claims.organizationId,
                        projectId: claims.projectId,
                        environmentId: claims.environmentId,
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        workloadId: claims.sub,
                        credentialJti: claims.jti,
                        principalHash,
                        action: input.action,
                        resourceRef,
                        tokenHash,
                        nonce,
                        status: 'issued',
                        issuedAt: now,
                        expiresAt,
                        metadata: {},
                    })
                )
                yield* attemptStore(() =>
                    repository.recordAudit(
                        stepUpAuditEvent(claims, now, {
                            action: 'step_up.issue',
                            outcome: 'allowed',
                            resourceId: proofId,
                            metadata: {
                                action: input.action,
                                resourceRef,
                                expiresAt: expiresAt.toISOString(),
                            },
                        })
                    )
                )
                return {
                    proof,
                    proofId,
                    nonce,
                    action: input.action,
                    resourceRef,
                    issuedAt: now.toISOString(),
                    expiresAt: expiresAt.toISOString(),
                }
            })
        }

        verifyAndConsume(
            claims: WorkloadAssertionClaims,
            input: RuntimeStepUpVerifyInput
        ): ReturnType<RuntimeAppStepUpServiceShape['verifyAndConsume']> {
            return Effect.gen({ self: this }, function* () {
                const repository =
                    yield* RuntimeAppPlatformSecretBindingsRepository
                const now = this.now()
                const fail = (
                    outcome: 'denied' | 'failed',
                    resourceId: string | null,
                    error: RuntimeAppStepUpError,
                    metadata: Record<string, unknown> | null = null
                ) =>
                    failAudited(
                        repository,
                        claims,
                        now,
                        {
                            action: 'step_up.verify',
                            outcome,
                            resourceId,
                            metadata,
                        },
                        error
                    )

                const parsed = parseStepUpProof(input.proof)
                if (parsed === null) {
                    return yield* fail(
                        'denied',
                        null,
                        new RuntimeAppStepUpError(
                            403,
                            'PERMISSION_DENIED',
                            'step_up_invalid',
                            'Step-up proof is invalid'
                        )
                    )
                }
                const tokenHash = sha256Hex(input.proof)
                const row = yield* attemptStore(() =>
                    repository.findStepUpProofByTokenHash(tokenHash)
                )
                if (row === null) {
                    return yield* fail(
                        'denied',
                        null,
                        new RuntimeAppStepUpError(
                            403,
                            'PERMISSION_DENIED',
                            'step_up_invalid',
                            'Step-up proof is invalid'
                        )
                    )
                }
                if (row.id !== parsed.proofId || row.nonce !== parsed.nonce) {
                    return yield* fail(
                        'denied',
                        row.id,
                        new RuntimeAppStepUpError(
                            403,
                            'PERMISSION_DENIED',
                            'step_up_invalid',
                            'Step-up proof is invalid'
                        )
                    )
                }
                if (row.status === 'used') {
                    return yield* fail(
                        'denied',
                        row.id,
                        new RuntimeAppStepUpError(
                            409,
                            'CONFLICT',
                            'step_up_replayed',
                            'Step-up proof has already been used'
                        )
                    )
                }
                if (row.status !== 'issued') {
                    return yield* fail(
                        'denied',
                        row.id,
                        new RuntimeAppStepUpError(
                            403,
                            'PERMISSION_DENIED',
                            'step_up_invalid',
                            'Step-up proof is invalid'
                        )
                    )
                }
                if (row.expiresAt.getTime() <= now.getTime()) {
                    return yield* fail(
                        'denied',
                        row.id,
                        new RuntimeAppStepUpError(
                            412,
                            'FAILED_PRECONDITION',
                            'step_up_expired',
                            'Step-up proof has expired'
                        )
                    )
                }
                const principalHash = stepUpPrincipalHash(claims)
                if (row.principalHash !== principalHash) {
                    return yield* fail(
                        'denied',
                        row.id,
                        new RuntimeAppStepUpError(
                            403,
                            'PERMISSION_DENIED',
                            'step_up_wrong_principal',
                            'Step-up proof was issued for a different workload principal'
                        )
                    )
                }
                if (
                    row.action !== input.action ||
                    row.resourceRef !== input.resourceRef
                ) {
                    return yield* fail(
                        'denied',
                        row.id,
                        new RuntimeAppStepUpError(
                            403,
                            'PERMISSION_DENIED',
                            'step_up_action_mismatch',
                            'Step-up proof does not cover this action and resource'
                        )
                    )
                }

                const platformSecret = yield* PlatformSecret
                const accepted = yield* platformSecret
                    .accepted()
                    .pipe(
                        Effect.catch(() =>
                            Effect.succeed([] as readonly string[])
                        )
                    )
                const usableSecrets = accepted.filter(
                    (value): value is string =>
                        typeof value === 'string' && value.trim().length > 0
                )
                if (usableSecrets.length === 0) {
                    return yield* fail(
                        'failed',
                        row.id,
                        new RuntimeAppStepUpError(
                            503,
                            'UNAVAILABLE',
                            'step_up_unavailable',
                            'Step-up proof verification is unavailable',
                            {
                                ...PLATFORM_SECRET_UNAVAILABLE_DETAILS,
                            }
                        ),
                        { dependency: 'platform-secret' }
                    )
                }
                const signingInput = stepUpSigningInput({
                    proofId: row.id,
                    nonce: row.nonce,
                    principalHash: row.principalHash,
                    action: row.action,
                    resourceRef: row.resourceRef,
                    expiresAt: row.expiresAt,
                })
                const signatureValid = usableSecrets.some((secret) =>
                    timingSafeEqualText(
                        hmacBase64url(secret, signingInput),
                        parsed.signature
                    )
                )
                if (!signatureValid) {
                    return yield* fail(
                        'denied',
                        row.id,
                        new RuntimeAppStepUpError(
                            403,
                            'PERMISSION_DENIED',
                            'step_up_invalid',
                            'Step-up proof signature is invalid'
                        )
                    )
                }

                const consumed = yield* attemptStore(() =>
                    repository.consumeStepUpProof({ id: row.id, now })
                )
                if (!consumed) {
                    return yield* fail(
                        'denied',
                        row.id,
                        new RuntimeAppStepUpError(
                            409,
                            'CONFLICT',
                            'step_up_replayed',
                            'Step-up proof has already been used or expired'
                        )
                    )
                }
                yield* attemptStore(() =>
                    repository.recordAudit(
                        stepUpAuditEvent(claims, now, {
                            action: 'step_up.verify',
                            outcome: 'allowed',
                            resourceId: row.id,
                            metadata: {
                                action: row.action,
                                resourceRef: row.resourceRef,
                                usedAt: now.toISOString(),
                            },
                        })
                    )
                )
                return {
                    proofId: row.id,
                    action: row.action,
                    resourceRef: row.resourceRef,
                    verifiedAt: now,
                }
            })
        }
    }
}

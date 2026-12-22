import { randomUUID, timingSafeEqual } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import {
    PEER_ASSERTION_MAX_TTL_SECONDS,
    PEER_ASSERTION_TTL_SECONDS,
    derivePeerKeyMaterial,
    hashPeerKeyMaterial,
    parsePeerAssertionClaims,
    signPeerAssertion,
    verifyPeerAssertion,
    type PeerAssertionMintInput,
    type PeerAssertionMintOutput,
    type PeerAssertionVerifyInput,
    type PeerAssertionVerifyOutput,
} from '@deployer/runtime-app-contracts/modules/peer/index'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import type {
    RuntimeAppPeerGrantRow,
    RuntimeAppPeerKeyRow,
} from '@deployer/schema/global/runtime/runtime-app-peer'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    RuntimeAppPeerRepository,
    type RuntimeAppPeerRepositoryShape,
} from './runtime-app.peer.repository'

export type RuntimeAppPeerErrorCode =
    | 'INVALID_ARGUMENT'
    | 'UNAUTHENTICATED'
    | 'PERMISSION_DENIED'
    | 'FAILED_PRECONDITION'
    | 'UNAVAILABLE'

export class RuntimeAppPeerError extends Error {
    constructor(
        readonly statusCode: number,
        readonly code: RuntimeAppPeerErrorCode,
        readonly reason: string,
        message: string,
        readonly details: Record<string, unknown> = {}
    ) {
        super(message)
        this.name = 'RuntimeAppPeerError'
    }
}

export type RuntimeAppPeerServiceShape = {
    readonly mint: (
        claims: WorkloadAssertionClaims,
        input: PeerAssertionMintInput
    ) => Effect.Effect<
        PeerAssertionMintOutput,
        RuntimeAppPeerError,
        RuntimeAppPeerRepository | PlatformSecret
    >
    readonly verify: (
        claims: WorkloadAssertionClaims,
        input: PeerAssertionVerifyInput
    ) => Effect.Effect<
        PeerAssertionVerifyOutput,
        RuntimeAppPeerError,
        RuntimeAppPeerRepository | PlatformSecret
    >
}

export type RuntimeAppPeerServiceOptions = {
    readonly now?: () => Date
}

const AUDIT_ASSERT = 'auth.peer.assert'
const AUDIT_VERIFY = 'auth.peer.verify'

const invalid = (reason: string, message: string) =>
    new RuntimeAppPeerError(400, 'INVALID_ARGUMENT', reason, message)
const unauthenticated = (reason: string, message: string) =>
    new RuntimeAppPeerError(401, 'UNAUTHENTICATED', reason, message)
const forbidden = (reason: string, message: string) =>
    new RuntimeAppPeerError(403, 'PERMISSION_DENIED', reason, message)
const unavailable = (reason: string, message: string) =>
    new RuntimeAppPeerError(503, 'UNAVAILABLE', reason, message)

const storeUnavailable = () =>
    unavailable(
        'peer_store_unavailable',
        'The peer authorization store is unavailable'
    )

function usableSecrets(secrets: readonly string[]): string[] {
    return secrets.filter(
        (secret): secret is string =>
            typeof secret === 'string' && secret.trim().length > 0
    )
}

function sameHash(left: string, right: string): boolean {
    const a = Buffer.from(left, 'utf8')
    const b = Buffer.from(right, 'utf8')
    return a.length === b.length && timingSafeEqual(a, b)
}

function auditEvent(input: {
    readonly claims: WorkloadAssertionClaims
    readonly action: string
    readonly outcome: 'allowed' | 'denied'
    readonly reason?: string
    readonly resourceId: string | null
    readonly metadata?: Record<string, unknown>
}): RuntimeAppAuditEventInsert {
    return {
        organizationId: input.claims.organizationId,
        projectId: input.claims.projectId,
        environmentId: input.claims.environmentId,
        environment: input.claims.environment,
        serviceId: input.claims.serviceId,
        deploymentId: input.claims.deploymentId,
        workloadId: input.claims.sub,
        action: input.action,
        resourceType: 'peer_assertion',
        resourceId: input.resourceId,
        outcome: input.outcome,
        reason: input.reason ?? null,
        requestId: input.claims.requestId,
        traceparent: input.claims.traceparent,
        metadata: input.metadata ?? null,
    }
}

/**
 * Peer workload authorization: grant validation, deterministic key
 * provisioning, assertion mint and fail-closed verification. Every outcome is
 * audited without storing assertions or key material.
 */
export class RuntimeAppPeerService extends Context.Service<
    RuntimeAppPeerService,
    RuntimeAppPeerServiceShape
>()('runtime/RuntimeAppPeerService') {
    static readonly live = class RuntimeAppPeerServiceImpl implements RuntimeAppPeerServiceShape {
        private readonly now: () => Date

        constructor(options: RuntimeAppPeerServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
        }

        private db<A>(
            operation: () => Promise<A>
        ): Effect.Effect<A, RuntimeAppPeerError> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await operation()
                    signal.throwIfAborted()
                    return result
                },
                catch: () => storeUnavailable(),
            })
        }

        private recordAudit(
            repository: RuntimeAppPeerRepositoryShape,
            event: RuntimeAppAuditEventInsert
        ): Effect.Effect<void> {
            return Effect.promise(() =>
                repository.recordAudit(event).catch(() => undefined)
            )
        }

        private fail(
            repository: RuntimeAppPeerRepositoryShape,
            claims: WorkloadAssertionClaims,
            action: string,
            error: RuntimeAppPeerError,
            resourceId: string | null
        ): Effect.Effect<never, RuntimeAppPeerError> {
            return Effect.gen({ self: this }, function* () {
                yield* this.recordAudit(
                    repository,
                    auditEvent({
                        claims,
                        action,
                        outcome: 'denied',
                        reason: error.reason,
                        resourceId,
                        metadata: { statusCode: error.statusCode },
                    })
                )
                return yield* Effect.fail(error)
            })
        }

        mint(
            claims: WorkloadAssertionClaims,
            input: PeerAssertionMintInput
        ): ReturnType<RuntimeAppPeerServiceShape['mint']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppPeerRepository
                const now = this.now()
                const nowSeconds = Math.floor(now.getTime() / 1000)

                const deny = (error: RuntimeAppPeerError) =>
                    this.fail(
                        repository,
                        claims,
                        AUDIT_ASSERT,
                        error,
                        input.targetServiceId
                    )

                if (input.targetServiceId === claims.serviceId) {
                    return yield* deny(
                        forbidden(
                            'source_target_conflict',
                            'A service cannot mint a peer assertion for itself'
                        )
                    )
                }
                if (!Array.isArray(input.scopes) || input.scopes.length === 0) {
                    return yield* deny(
                        invalid(
                            'scopes_required',
                            'At least one peer scope is required'
                        )
                    )
                }
                const ttlSeconds = Math.min(
                    Math.max(
                        1,
                        Math.floor(
                            input.ttlSeconds ?? PEER_ASSERTION_TTL_SECONDS
                        )
                    ),
                    PEER_ASSERTION_MAX_TTL_SECONDS
                )
                const scopes = [...new Set(input.scopes)]
                const requestedScopes = scopes

                const grant = yield* this
                    .db(() =>
                        repository.findGrant({
                            organizationId: claims.organizationId,
                            projectId: claims.projectId,
                            environmentId: claims.environmentId,
                            sourceServiceId: claims.serviceId,
                            targetServiceId: input.targetServiceId,
                        })
                    )
                    .pipe(Effect.catch((error) => deny(error)))
                if (grant === null) {
                    return yield* deny(
                        forbidden(
                            'grant_missing',
                            'No peer grant permits this source and target service'
                        )
                    )
                }
                const grantProblem = checkGrant(grant, now)
                if (grantProblem !== null) {
                    return yield* deny(
                        forbidden(
                            grantProblem,
                            `Peer grant is not usable (${grantProblem})`
                        )
                    )
                }

                const audiences = yield* this
                    .db(() => repository.grantAudiences(grant.id))
                    .pipe(Effect.catch((error) => deny(error)))
                if (!audiences.includes(input.audience)) {
                    return yield* deny(
                        forbidden(
                            'wrong_audience',
                            'The requested audience is not allowed by this peer grant'
                        )
                    )
                }
                const allowedScopes = new Set(grant.allowedScopes)
                if (
                    requestedScopes.length === 0 ||
                    requestedScopes.some((scope) => !allowedScopes.has(scope))
                ) {
                    return yield* deny(
                        forbidden(
                            'scope_not_granted',
                            'A requested peer scope is not granted'
                        )
                    )
                }

                const platformSecret = yield* PlatformSecret
                const accepted = usableSecrets(
                    yield* platformSecret
                        .accepted()
                        .pipe(Effect.catch(() => Effect.succeed([])))
                )
                if (accepted.length === 0) {
                    return yield* deny(
                        unavailable(
                            'platform_secret_unavailable',
                            'The platform secret ring is unavailable'
                        )
                    )
                }

                const keys = yield* this
                    .db(() => repository.keysForGrant(grant.id))
                    .pipe(Effect.catch((error) => deny(error)))
                let selected: {
                    readonly key: RuntimeAppPeerKeyRow
                    readonly material: string
                } | null = null
                for (const key of keys) {
                    if (key.status !== 'active') continue
                    const algorithm: string = key.algorithm
                    if (algorithm !== 'hmac-sha256') continue
                    if (key.notBefore.getTime() > now.getTime()) continue
                    if (
                        key.expiresAt !== null &&
                        key.expiresAt.getTime() <= now.getTime()
                    ) {
                        continue
                    }
                    for (const secret of accepted) {
                        const material = derivePeerKeyMaterial(
                            secret,
                            key.keyId,
                            key.generation
                        )
                        if (
                            sameHash(hashPeerKeyMaterial(material), key.keyHash)
                        ) {
                            selected = { key, material }
                            break
                        }
                    }
                    if (selected !== null) break
                }

                if (selected === null) {
                    const generation =
                        keys.reduce(
                            (max, key) => Math.max(max, key.generation),
                            0
                        ) + 1
                    const keyId = `pk_${randomUUID()}`
                    const material = derivePeerKeyMaterial(
                        accepted[0] ?? '',
                        keyId,
                        generation
                    )
                    const inserted = yield* this
                        .db(() =>
                            repository.insertKey({
                                organizationId: grant.organizationId,
                                grantId: grant.id,
                                sourceServiceId: grant.sourceServiceId,
                                targetServiceId: grant.targetServiceId,
                                keyId,
                                keyHash: hashPeerKeyMaterial(material),
                                algorithm: 'hmac-sha256',
                                status: 'active',
                                generation,
                                notBefore: now,
                                expiresAt: null,
                                metadata: null,
                                createdAt: now,
                                updatedAt: now,
                            })
                        )
                        .pipe(Effect.catch((error) => deny(error)))
                    selected = { key: inserted, material }
                }

                const jti = randomUUID()
                let assertion: string
                try {
                    assertion = signPeerAssertion(
                        selected.material,
                        {
                            aud: input.audience,
                            sourceServiceId: claims.serviceId,
                            targetServiceId: input.targetServiceId,
                            organizationId: claims.organizationId,
                            projectId: claims.projectId,
                            environmentId: claims.environmentId,
                            environment: claims.environment,
                            deploymentId: claims.deploymentId,
                            workloadId: claims.sub,
                            scopes,
                            jti,
                            requestId: claims.requestId,
                            traceparent: claims.traceparent,
                            keyId: selected.key.keyId,
                            keyGeneration: selected.key.generation,
                            ttlSeconds,
                        },
                        nowSeconds
                    )
                } catch {
                    return yield* deny(
                        unavailable(
                            'assertion_signing_failed',
                            'The peer assertion could not be signed'
                        )
                    )
                }

                const expiresAt = new Date(
                    (nowSeconds + ttlSeconds) * 1000
                ).toISOString()
                yield* this.recordAudit(
                    repository,
                    auditEvent({
                        claims,
                        action: AUDIT_ASSERT,
                        outcome: 'allowed',
                        resourceId: grant.id,
                        metadata: {
                            sourceServiceId: claims.serviceId,
                            targetServiceId: input.targetServiceId,
                            audience: input.audience,
                            scopes,
                            keyId: selected.key.keyId,
                            keyGeneration: selected.key.generation,
                            jti,
                        },
                    })
                )
                return {
                    assertion,
                    tokenType: 'Bearer' as const,
                    audience: input.audience,
                    sourceServiceId: claims.serviceId,
                    targetServiceId: input.targetServiceId,
                    expiresAt,
                    keyId: selected.key.keyId,
                    keyGeneration: selected.key.generation,
                }
            })
        }

        verify(
            claims: WorkloadAssertionClaims,
            input: PeerAssertionVerifyInput
        ): ReturnType<RuntimeAppPeerServiceShape['verify']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppPeerRepository
                const now = this.now()
                const nowSeconds = Math.floor(now.getTime() / 1000)
                const deny = (
                    error: RuntimeAppPeerError,
                    resourceId: string | null = null
                ) =>
                    this.fail(
                        repository,
                        claims,
                        AUDIT_VERIFY,
                        error,
                        resourceId
                    )

                const parsed = parsePeerAssertionClaims(input.assertion)
                if (parsed === null) {
                    return yield* deny(
                        unauthenticated(
                            'malformed',
                            'Peer assertion is malformed'
                        )
                    )
                }

                const key = yield* this
                    .db(() =>
                        repository.findKeyByKeyId(
                            claims.organizationId,
                            parsed.keyId
                        )
                    )
                    .pipe(Effect.catch((error) => deny(error)))
                if (key === null) {
                    return yield* deny(
                        unauthenticated(
                            'key_unknown',
                            'Peer assertion key is unknown'
                        ),
                        parsed.targetServiceId
                    )
                }
                if (key.status === 'revoked') {
                    return yield* deny(
                        unauthenticated(
                            'key_revoked',
                            'Peer assertion key is revoked'
                        ),
                        key.grantId
                    )
                }
                if (key.status === 'retired') {
                    return yield* deny(
                        unauthenticated(
                            'key_retired',
                            'Peer assertion key is retired'
                        ),
                        key.grantId
                    )
                }
                const algorithm: string = key.algorithm
                if (algorithm !== 'hmac-sha256') {
                    return yield* deny(
                        unauthenticated(
                            'key_unknown',
                            'Peer assertion key algorithm is unsupported'
                        ),
                        key.grantId
                    )
                }
                if (key.notBefore.getTime() > now.getTime()) {
                    return yield* deny(
                        unauthenticated(
                            'key_not_yet_valid',
                            'Peer assertion key is not yet valid'
                        ),
                        key.grantId
                    )
                }
                if (
                    key.expiresAt !== null &&
                    key.expiresAt.getTime() <= now.getTime()
                ) {
                    return yield* deny(
                        unauthenticated(
                            'key_expired',
                            'Peer assertion key is expired'
                        ),
                        key.grantId
                    )
                }

                const platformSecret = yield* PlatformSecret
                const accepted = usableSecrets(
                    yield* platformSecret
                        .accepted()
                        .pipe(Effect.catch(() => Effect.succeed([])))
                )
                if (accepted.length === 0) {
                    return yield* deny(
                        unavailable(
                            'platform_secret_unavailable',
                            'The platform secret ring is unavailable'
                        ),
                        key.grantId
                    )
                }
                const candidateSecrets: string[] = []
                for (const secret of accepted) {
                    const material = derivePeerKeyMaterial(
                        secret,
                        key.keyId,
                        key.generation
                    )
                    if (sameHash(hashPeerKeyMaterial(material), key.keyHash)) {
                        candidateSecrets.push(material)
                    }
                }
                if (candidateSecrets.length === 0) {
                    return yield* deny(
                        unavailable(
                            'peer_key_unavailable',
                            'The peer signing key cannot be derived from the platform secret ring'
                        ),
                        key.grantId
                    )
                }

                const verified = verifyPeerAssertion(
                    input.assertion,
                    candidateSecrets,
                    {
                        audiences: [input.audience],
                        nowSeconds,
                    }
                )
                if (!verified.ok) {
                    if (verified.reason === 'wrong_audience') {
                        return yield* deny(
                            forbidden(
                                'wrong_audience',
                                'Peer assertion audience does not match the verifier audience'
                            ),
                            key.grantId
                        )
                    }
                    return yield* deny(
                        unauthenticated(
                            verified.reason,
                            `Peer assertion rejected (${verified.reason})`
                        ),
                        key.grantId
                    )
                }
                const assertionClaims = verified.claims

                if (assertionClaims.keyGeneration !== key.generation) {
                    return yield* deny(
                        unauthenticated(
                            'key_generation_mismatch',
                            'Peer assertion key generation does not match the stored key'
                        ),
                        key.grantId
                    )
                }

                if (assertionClaims.aud !== input.audience) {
                    return yield* deny(
                        forbidden(
                            'wrong_audience',
                            'Peer assertion audience does not match the verifier audience'
                        ),
                        key.grantId
                    )
                }
                if (
                    assertionClaims.sourceServiceId ===
                    assertionClaims.targetServiceId
                ) {
                    return yield* deny(
                        forbidden(
                            'source_target_conflict',
                            'Peer assertion source and target services must differ'
                        ),
                        key.grantId
                    )
                }
                if (assertionClaims.targetServiceId !== claims.serviceId) {
                    return yield* deny(
                        forbidden(
                            'target_mismatch',
                            'Peer assertion target service does not match this service'
                        ),
                        key.grantId
                    )
                }

                const grant = yield* this
                    .db(() =>
                        repository.findGrantById(
                            key.organizationId,
                            key.grantId
                        )
                    )
                    .pipe(Effect.catch((error) => deny(error)))
                if (grant === null) {
                    return yield* deny(
                        forbidden(
                            'grant_missing',
                            'Peer assertion grant no longer exists'
                        ),
                        key.grantId
                    )
                }
                const grantProblem = checkGrant(grant, now)
                if (grantProblem === 'grant_revoked') {
                    return yield* deny(
                        forbidden('grant_revoked', 'Peer grant is revoked'),
                        grant.id
                    )
                }
                if (grantProblem === 'grant_disabled') {
                    return yield* deny(
                        forbidden('grant_disabled', 'Peer grant is disabled'),
                        grant.id
                    )
                }
                if (grantProblem === 'grant_expired') {
                    return yield* deny(
                        forbidden('grant_expired', 'Peer grant is expired'),
                        grant.id
                    )
                }

                if (assertionClaims.sourceServiceId !== grant.sourceServiceId) {
                    return yield* deny(
                        forbidden(
                            'source_mismatch',
                            'Peer assertion source service does not match the grant'
                        ),
                        grant.id
                    )
                }
                if (
                    assertionClaims.sourceServiceId !== key.sourceServiceId ||
                    key.sourceServiceId !== grant.sourceServiceId
                ) {
                    return yield* deny(
                        forbidden(
                            'source_mismatch',
                            'Peer assertion source service does not match the key'
                        ),
                        grant.id
                    )
                }
                if (
                    assertionClaims.targetServiceId !== grant.targetServiceId ||
                    assertionClaims.targetServiceId !== key.targetServiceId
                ) {
                    return yield* deny(
                        forbidden(
                            'target_mismatch',
                            'Peer assertion target service does not match the key/grant'
                        ),
                        grant.id
                    )
                }
                if (
                    assertionClaims.organizationId !== grant.organizationId ||
                    assertionClaims.organizationId !== key.organizationId ||
                    key.organizationId !== grant.organizationId
                ) {
                    return yield* deny(
                        forbidden(
                            'identity_mismatch',
                            'Peer assertion tenant does not match the grant'
                        ),
                        grant.id
                    )
                }
                if (claims.organizationId !== assertionClaims.organizationId) {
                    return yield* deny(
                        forbidden(
                            'identity_mismatch',
                            'Verifier tenant does not match the peer assertion'
                        ),
                        grant.id
                    )
                }
                if (
                    grant.projectId !== null &&
                    grant.projectId !== assertionClaims.projectId
                ) {
                    return yield* deny(
                        forbidden(
                            'identity_mismatch',
                            'Peer assertion project does not match the grant'
                        ),
                        grant.id
                    )
                }
                if (
                    grant.environmentId !== null &&
                    grant.environmentId !== assertionClaims.environmentId
                ) {
                    return yield* deny(
                        forbidden(
                            'identity_mismatch',
                            'Peer assertion environment does not match the grant'
                        ),
                        grant.id
                    )
                }

                const audiences = yield* this
                    .db(() => repository.grantAudiences(grant.id))
                    .pipe(Effect.catch((error) => deny(error)))
                if (!audiences.includes(assertionClaims.aud)) {
                    return yield* deny(
                        forbidden(
                            'wrong_audience',
                            'Peer assertion audience is not allowed by the grant'
                        ),
                        grant.id
                    )
                }
                const allowedScopes = new Set(grant.allowedScopes)
                if (
                    assertionClaims.scopes.length === 0 ||
                    assertionClaims.scopes.some(
                        (scope) => !allowedScopes.has(scope)
                    )
                ) {
                    return yield* deny(
                        forbidden(
                            'scope_not_granted',
                            'Peer assertion carries a scope not granted'
                        ),
                        grant.id
                    )
                }

                const revoked = yield* this
                    .db(() =>
                        repository.isRevoked({
                            organizationId: assertionClaims.organizationId,
                            grantId: grant.id,
                            keyId: assertionClaims.keyId,
                            jti: assertionClaims.jti,
                            sourceServiceId: assertionClaims.sourceServiceId,
                            targetServiceId: assertionClaims.targetServiceId,
                            deploymentId: assertionClaims.deploymentId,
                        })
                    )
                    .pipe(Effect.catch((error) => deny(error)))
                if (revoked) {
                    return yield* deny(
                        forbidden(
                            'assertion_revoked',
                            'Peer assertion or grant is revoked'
                        ),
                        grant.id
                    )
                }

                yield* this.recordAudit(
                    repository,
                    auditEvent({
                        claims,
                        action: AUDIT_VERIFY,
                        outcome: 'allowed',
                        resourceId: grant.id,
                        metadata: {
                            sourceServiceId: assertionClaims.sourceServiceId,
                            targetServiceId: assertionClaims.targetServiceId,
                            audience: assertionClaims.aud,
                            scopes: assertionClaims.scopes,
                            keyId: assertionClaims.keyId,
                            keyGeneration: assertionClaims.keyGeneration,
                            jti: assertionClaims.jti,
                        },
                    })
                )
                return {
                    verified: true as const,
                    audience: assertionClaims.aud,
                    sourceServiceId: assertionClaims.sourceServiceId,
                    targetServiceId: assertionClaims.targetServiceId,
                    organizationId: assertionClaims.organizationId,
                    projectId: assertionClaims.projectId,
                    environmentId: assertionClaims.environmentId,
                    environment: assertionClaims.environment,
                    deploymentId: assertionClaims.deploymentId,
                    workloadId: assertionClaims.workloadId,
                    scopes: assertionClaims.scopes,
                    keyId: assertionClaims.keyId,
                    keyGeneration: assertionClaims.keyGeneration,
                    jti: assertionClaims.jti,
                    requestId: assertionClaims.requestId,
                    traceparent: assertionClaims.traceparent,
                    issuedAt: new Date(
                        assertionClaims.iat * 1000
                    ).toISOString(),
                    expiresAt: new Date(
                        assertionClaims.exp * 1000
                    ).toISOString(),
                }
            })
        }
    }
}

function checkGrant(
    grant: RuntimeAppPeerGrantRow,
    now: Date
): 'grant_revoked' | 'grant_disabled' | 'grant_expired' | null {
    if (grant.status === 'revoked') return 'grant_revoked'
    if (!grant.enabled) return 'grant_disabled'
    if (
        grant.expiresAt !== null &&
        grant.expiresAt.getTime() <= now.getTime()
    ) {
        return 'grant_expired'
    }
    return null
}

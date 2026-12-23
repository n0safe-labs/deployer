import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import type {
    ClusterSpec,
    ClusterSpecRevision,
    GetSpecQuery,
    IssueJoinCodeInput,
    IssuedJoinCode,
    JoinCodeCapabilitySummary,
    JoinCodePreview,
    ListRevisionsQuery,
    RedeemJoinCodeInput,
    RedeemJoinCodeResult,
    ReviseSpecInput,
    RevokeJoinCodeInput,
    SignedJoinCodePayload,
} from '@deployer/fleet-contracts/modules/cluster-setup/schemas'
import type {
    ClusterJoinCapabilityRow,
    ClusterSetupSigningKeyRow,
    ClusterSpecRevisionRow,
} from '@deployer/schema/global/fleet/cluster-setup'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '../../core/database/fleet-db'

import {
    ClusterSetupConflictError,
    ClusterSetupDependencyError,
    ClusterSetupRefusedError,
    ClusterSetupValidationError,
    CLUSTER_SETUP_MANUAL_PATH,
} from './cluster-setup.errors'
import { ClusterSetupRepository } from './cluster-setup.repository'
import {
    DEFAULT_JOIN_CODE_TTL_MS,
    MAX_JOIN_CODE_TTL_MS,
    generateSigningKeyPair,
    hashJoinCode,
    isValidJoinCodeTtl,
    roleCapAllowedByPolicy,
    signJoinCode,
    signSpecRevision,
    specHashOf,
    verifyJoinCode,
} from './cluster-setup.rules'

type ClusterSetupEnv =
    ClusterSetupRepository | CurrentActor | FleetDb | DatabasePort

export type ClusterSetupServiceShape = {
    readonly getSpec: (
        query?: GetSpecQuery
    ) => Effect.Effect<
        ClusterSpecRevision,
        StorageFailure | ClusterSetupRefusedError,
        ClusterSetupEnv
    >
    readonly reviseSpec: (
        input: ReviseSpecInput
    ) => Effect.Effect<
        ClusterSpecRevision,
        | StorageFailure
        | ClusterSetupConflictError
        | ClusterSetupDependencyError
        | ClusterSetupRefusedError,
        ClusterSetupEnv
    >
    readonly listRevisions: (
        query?: ListRevisionsQuery
    ) => Effect.Effect<ClusterSpecRevision[], StorageFailure, ClusterSetupEnv>
    readonly issueJoinCode: (
        input: IssueJoinCodeInput
    ) => Effect.Effect<
        IssuedJoinCode,
        | StorageFailure
        | ClusterSetupRefusedError
        | ClusterSetupDependencyError
        | ClusterSetupValidationError,
        ClusterSetupEnv
    >
    readonly previewJoinCode: (input: {
        readonly code: string
    }) => Effect.Effect<JoinCodePreview, StorageFailure, ClusterSetupEnv>
    readonly redeemJoinCode: (
        input: RedeemJoinCodeInput
    ) => Effect.Effect<
        RedeemJoinCodeResult,
        StorageFailure | ClusterSetupRefusedError,
        ClusterSetupEnv
    >
    readonly revokeJoinCode: (
        input: RevokeJoinCodeInput
    ) => Effect.Effect<
        JoinCodeCapabilitySummary,
        StorageFailure | ClusterSetupRefusedError | ClusterSetupConflictError,
        ClusterSetupEnv
    >
}

function iso(value: Date): string {
    return value.toISOString()
}

function isoOrNull(value: Date | null): string | null {
    return value === null ? null : value.toISOString()
}

function specOfRow(row: ClusterSpecRevisionRow): ClusterSpec {
    return {
        clusterId: row.clusterId,
        name: row.name,
        founderAddrs: [...row.founderAddrs],
        databaseMode: row.databaseMode,
        dashboardEnabled: row.dashboardEnabled,
        rolePolicy: {
            allowManagerJoins: row.rolePolicy.allowManagerJoins,
        },
    }
}

function revisionOfRow(row: ClusterSpecRevisionRow): ClusterSpecRevision {
    return {
        clusterId: row.clusterId,
        revision: row.revision,
        spec: specOfRow(row),
        specHash: row.specHash,
        signedAt: iso(row.signedAt),
        signature: row.signature,
    }
}

function summaryOfRow(
    row: ClusterJoinCapabilityRow
): JoinCodeCapabilitySummary {
    return {
        jti: row.jti,
        clusterId: row.clusterId,
        specRevision: row.specRevision,
        roleCap: row.roleCap,
        status: row.status,
        expiresAt: iso(row.expiresAt),
        usedAt: isoOrNull(row.usedAt),
        usedByNodeId: row.usedByNodeId,
        issuedBy: row.issuedBy,
        createdAt: iso(row.createdAt),
    }
}

function refusal(
    code: string,
    reason: string,
    dependency = 'cluster-spec'
): ClusterSetupRefusedError {
    return new ClusterSetupRefusedError({
        code,
        reason,
        dependency,
        manualPath: CLUSTER_SETUP_MANUAL_PATH,
    })
}

function capabilityFailureCode(
    capability: ClusterJoinCapabilityRow,
    now: Date
): string | null {
    if (capability.status === 'used') return 'join_code_used'
    if (capability.status === 'revoked') return 'join_code_revoked'
    if (
        capability.status === 'expired' ||
        now.getTime() >= capability.expiresAt.getTime()
    ) {
        return 'join_code_expired'
    }
    return null
}

function capabilityFailureReason(code: string, now: Date): string {
    switch (code) {
        case 'join_code_used':
            return 'That join code was already redeemed; join codes are one-time.'
        case 'join_code_revoked':
            return 'That join code was revoked.'
        case 'join_code_expired':
            return `That join code expired at ${now.toISOString()}.`
        case 'join_code_not_found':
            return 'That join code was not issued by this cluster.'
        case 'join_code_role_exceeds_spec':
            return 'That join code grants a manager role the current cluster spec does not allow.'
        default:
            return `That join code was refused (${code}).`
    }
}

function invalidPreview(reasonCode: string): JoinCodePreview {
    return { valid: false, reasonCode, preview: null }
}

/**
 * I06 F1 — platform cluster setup service.
 *
 * Platform-scoped (no tenant organization): the cluster spec is the platform's
 * single cluster document and the controller gates reads/mutations with the
 * cluster capability + operator role. Actor ids for spec revisions and join
 * code issuance come from `CurrentActor`, never from input. Raw join codes are
 * returned once to the caller and never persisted or logged; only their
 * SHA-256 token hashes are stored.
 */
class ClusterSetupServiceImpl implements ClusterSetupServiceShape {
    constructor(private readonly now: () => Date = () => new Date()) {}

    private actorId(): Effect.Effect<string, never, CurrentActor> {
        return Effect.gen(function* () {
            const actor = yield* CurrentActor
            return actor.id
        })
    }

    private activeSigningKey(): Effect.Effect<
        ClusterSetupSigningKeyRow,
        StorageFailure | ClusterSetupDependencyError,
        ClusterSetupRepository | FleetDb | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* ClusterSetupRepository
            const key = yield* repo.getOrCreateActiveSigningKey(() => ({
                kid: randomUUID(),
                algorithm: 'Ed25519',
                ...generateSigningKeyPair(),
            }))
            if (
                key.privateKeyPem.trim().length === 0 ||
                Object.keys(key.publicKeyJwk).length === 0
            ) {
                return yield* Effect.fail(
                    new ClusterSetupDependencyError({
                        code: 'signing_key_unavailable',
                        dependency: 'cluster-signing-key',
                        reason: 'No usable cluster setup signing key is available.',
                        manualPath: CLUSTER_SETUP_MANUAL_PATH,
                    })
                )
            }
            return key
        })
    }

    private signRevisionHash(
        specHash: string,
        key: ClusterSetupSigningKeyRow
    ): Effect.Effect<string, ClusterSetupDependencyError> {
        return Effect.try({
            try: () => signSpecRevision(specHash, key.privateKeyPem),
            catch: () =>
                new ClusterSetupDependencyError({
                    code: 'signing_key_unavailable',
                    dependency: 'cluster-signing-key',
                    reason: 'The cluster setup signing key could not sign the spec revision.',
                    manualPath: CLUSTER_SETUP_MANUAL_PATH,
                }),
        })
    }

    private signJoinToken(
        payload: SignedJoinCodePayload,
        key: ClusterSetupSigningKeyRow
    ): Effect.Effect<string, ClusterSetupDependencyError> {
        return Effect.try({
            try: () => signJoinCode(payload, key.privateKeyPem),
            catch: () =>
                new ClusterSetupDependencyError({
                    code: 'signing_key_unavailable',
                    dependency: 'cluster-signing-key',
                    reason: 'The cluster setup signing key could not sign the join code.',
                    manualPath: CLUSTER_SETUP_MANUAL_PATH,
                }),
        })
    }

    getSpec(
        query: GetSpecQuery = {}
    ): ReturnType<ClusterSetupServiceShape['getSpec']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* ClusterSetupRepository
            const clusterId = query.clusterId ?? 'default'
            const row = yield* repo.latestSpecRevision(clusterId)
            if (row === null) {
                return yield* Effect.fail(
                    refusal(
                        'cluster_spec_missing',
                        `No cluster spec has been saved for cluster '${clusterId}'.`,
                        'cluster-spec'
                    )
                )
            }
            return revisionOfRow(row)
        })
    }

    reviseSpec(
        input: ReviseSpecInput
    ): ReturnType<ClusterSetupServiceShape['reviseSpec']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* ClusterSetupRepository
            const actorId = yield* this.actorId()
            const requestedClusterId = input.clusterId ?? 'default'
            const latest = yield* repo.latestSpecRevision(requestedClusterId)
            if (input.expectedRevision !== undefined) {
                if (latest?.revision !== input.expectedRevision) {
                    return yield* Effect.fail(
                        new ClusterSetupConflictError({
                            code: 'cluster_spec_conflict',
                            reason:
                                latest === null
                                    ? `Expected spec revision ${String(input.expectedRevision)}, but no cluster spec exists yet.`
                                    : `Expected spec revision ${String(input.expectedRevision)}, but the current revision is ${String(latest.revision)}.`,
                            currentRevision: latest?.revision ?? null,
                        })
                    )
                }
            }
            const clusterId = input.clusterId ?? latest?.clusterId ?? 'default'
            const spec: ClusterSpec = {
                clusterId,
                name: input.name,
                founderAddrs: [...input.founderAddrs],
                databaseMode: input.databaseMode,
                dashboardEnabled: input.dashboardEnabled,
                rolePolicy: {
                    allowManagerJoins: input.rolePolicy.allowManagerJoins,
                },
            }
            const revision = latest === null ? 1 : latest.revision + 1
            const specHash = specHashOf(spec)
            const key = yield* this.activeSigningKey()
            const signature = yield* this.signRevisionHash(specHash, key)
            const signedAt = this.now()
            const row = yield* repo.insertSpecRevision({
                clusterId: spec.clusterId,
                revision,
                name: spec.name,
                founderAddrs: spec.founderAddrs,
                databaseMode: spec.databaseMode,
                dashboardEnabled: spec.dashboardEnabled,
                rolePolicy: spec.rolePolicy,
                specHash,
                signature,
                signedAt,
                createdBy: actorId,
            })
            return revisionOfRow(row)
        })
    }

    listRevisions(
        query: ListRevisionsQuery = {}
    ): ReturnType<ClusterSetupServiceShape['listRevisions']> {
        return Effect.gen(function* () {
            const repo = yield* ClusterSetupRepository
            const clusterId = query.clusterId ?? 'default'
            const limit = Math.min(200, Math.max(1, query.limit ?? 50))
            const rows = yield* repo.listSpecRevisions(clusterId, limit)
            return rows.map(revisionOfRow)
        })
    }

    issueJoinCode(
        input: IssueJoinCodeInput
    ): ReturnType<ClusterSetupServiceShape['issueJoinCode']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* ClusterSetupRepository
            const ttlMs = input.ttlMs ?? DEFAULT_JOIN_CODE_TTL_MS
            if (!isValidJoinCodeTtl(ttlMs)) {
                return yield* Effect.fail(
                    new ClusterSetupValidationError({
                        reason: `Join code ttlMs must be a positive integer no greater than ${String(MAX_JOIN_CODE_TTL_MS)}.`,
                    })
                )
            }
            const clusterId = input.clusterId ?? 'default'
            const spec = yield* repo.latestSpecRevision(clusterId)
            if (spec === null) {
                return yield* Effect.fail(
                    refusal(
                        'cluster_spec_missing',
                        `No cluster spec has been saved for cluster '${clusterId}'.`,
                        'cluster-spec'
                    )
                )
            }
            if (!roleCapAllowedByPolicy(input.roleCap, spec.rolePolicy)) {
                return yield* Effect.fail(
                    refusal(
                        'role_cap_exceeded',
                        `The current cluster spec does not allow manager joins; issue a worker join code instead.`,
                        'role-policy'
                    )
                )
            }
            const actorId = yield* this.actorId()
            const key = yield* this.activeSigningKey()
            const issuedAt = this.now()
            const expiresAt = new Date(issuedAt.getTime() + ttlMs)
            const jti = randomUUID()
            const payload: SignedJoinCodePayload = {
                v: 1,
                kind: 'deployer.join',
                clusterId: spec.clusterId,
                clusterName: spec.name,
                specRevision: spec.revision,
                founderAddrs: [...spec.founderAddrs],
                roleCap: input.roleCap,
                jti,
                issuedAt: iso(issuedAt),
                expiresAt: iso(expiresAt),
                databaseMode: spec.databaseMode,
                dashboardEnabled: spec.dashboardEnabled,
                publicKeyJwk: { ...key.publicKeyJwk },
            }
            const code = yield* this.signJoinToken(payload, key)
            const tokenHash = hashJoinCode(code)
            yield* repo.insertCapability({
                jti,
                clusterId: spec.clusterId,
                specRevision: spec.revision,
                roleCap: input.roleCap,
                founderAddrs: [...spec.founderAddrs],
                tokenHash,
                status: 'issued',
                expiresAt,
                issuedBy: actorId,
                metadata: {
                    kid: key.kid,
                    algorithm: key.algorithm,
                },
            })
            return {
                code,
                jti,
                clusterId: spec.clusterId,
                specRevision: spec.revision,
                roleCap: input.roleCap,
                expiresAt: iso(expiresAt),
            }
        })
    }

    previewJoinCode(input: {
        readonly code: string
    }): ReturnType<ClusterSetupServiceShape['previewJoinCode']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* ClusterSetupRepository
            const now = this.now()
            const verified = verifyJoinCode(input.code, { now })
            if (!verified.ok) return invalidPreview(verified.reasonCode)
            const payload = verified.payload
            const tokenHash = hashJoinCode(input.code)
            const capability = yield* repo.findCapabilityByTokenHash(tokenHash)
            if (capability === null)
                return invalidPreview('join_code_not_found')
            if (
                capability.jti !== payload.jti ||
                capability.clusterId !== payload.clusterId ||
                capability.specRevision !== payload.specRevision ||
                capability.roleCap !== payload.roleCap
            ) {
                return invalidPreview('join_code_not_found')
            }
            const failedCode = capabilityFailureCode(capability, now)
            if (failedCode !== null) return invalidPreview(failedCode)
            const spec = yield* repo.latestSpecRevision(capability.clusterId)
            if (spec === null) return invalidPreview('cluster_spec_missing')
            if (!roleCapAllowedByPolicy(capability.roleCap, spec.rolePolicy)) {
                return invalidPreview('join_code_role_exceeds_spec')
            }
            return {
                valid: true,
                reasonCode: null,
                preview: {
                    clusterId: payload.clusterId,
                    clusterName: payload.clusterName,
                    specRevision: payload.specRevision,
                    founderAddrs: [...payload.founderAddrs],
                    roleCap: payload.roleCap,
                    expiresAt: payload.expiresAt,
                    databaseMode: payload.databaseMode,
                    dashboardEnabled: payload.dashboardEnabled,
                },
            }
        })
    }

    redeemJoinCode(
        input: RedeemJoinCodeInput
    ): ReturnType<ClusterSetupServiceShape['redeemJoinCode']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* ClusterSetupRepository
            const now = this.now()
            const verified = verifyJoinCode(input.code, { now })
            if (!verified.ok) {
                return yield* Effect.fail(
                    refusal(
                        verified.reasonCode,
                        `That join code could not be redeemed (${verified.reasonCode}).`,
                        'cluster-join-code'
                    )
                )
            }
            const payload = verified.payload
            const tokenHash = hashJoinCode(input.code)
            const capability = yield* repo.findCapabilityByTokenHash(tokenHash)
            if (capability === null) {
                return yield* Effect.fail(
                    refusal(
                        'join_code_not_found',
                        capabilityFailureReason('join_code_not_found', now),
                        'cluster-join-code'
                    )
                )
            }
            if (
                capability.jti !== payload.jti ||
                capability.clusterId !== payload.clusterId ||
                capability.specRevision !== payload.specRevision ||
                capability.roleCap !== payload.roleCap
            ) {
                return yield* Effect.fail(
                    refusal(
                        'join_code_not_found',
                        capabilityFailureReason('join_code_not_found', now),
                        'cluster-join-code'
                    )
                )
            }
            const failedCode = capabilityFailureCode(capability, now)
            if (failedCode !== null) {
                return yield* Effect.fail(
                    refusal(
                        failedCode,
                        capabilityFailureReason(failedCode, now),
                        'cluster-join-code'
                    )
                )
            }
            const currentSpec = yield* repo.latestSpecRevision(
                capability.clusterId
            )
            if (currentSpec === null) {
                return yield* Effect.fail(
                    refusal(
                        'cluster_spec_missing',
                        `No cluster spec has been saved for cluster '${capability.clusterId}'.`,
                        'cluster-spec'
                    )
                )
            }
            if (
                !roleCapAllowedByPolicy(
                    capability.roleCap,
                    currentSpec.rolePolicy
                )
            ) {
                return yield* Effect.fail(
                    refusal(
                        'join_code_role_exceeds_spec',
                        capabilityFailureReason(
                            'join_code_role_exceeds_spec',
                            now
                        ),
                        'role-policy'
                    )
                )
            }
            const redeemNow = this.now()
            const reverified = verifyJoinCode(input.code, { now: redeemNow })
            if (!reverified.ok) {
                return yield* Effect.fail(
                    refusal(
                        reverified.reasonCode,
                        reverified.reasonCode === 'join_code_expired'
                            ? capabilityFailureReason(
                                  reverified.reasonCode,
                                  redeemNow
                              )
                            : `That join code could not be redeemed (${reverified.reasonCode}).`,
                        'cluster-join-code'
                    )
                )
            }
            const expiredCode = capabilityFailureCode(capability, redeemNow)
            if (expiredCode !== null) {
                return yield* Effect.fail(
                    refusal(
                        expiredCode,
                        capabilityFailureReason(expiredCode, redeemNow),
                        'cluster-join-code'
                    )
                )
            }
            const consumed = yield* repo.markCapabilityUsed({
                jti: capability.jti,
                tokenHash,
                nodeId: input.nodeId,
                now: redeemNow,
            })
            if (consumed === null) {
                const racedNow = this.now()
                const raced = yield* repo.findCapabilityByTokenHash(tokenHash)
                if (raced === null) {
                    return yield* Effect.fail(
                        refusal(
                            'join_code_not_found',
                            capabilityFailureReason(
                                'join_code_not_found',
                                racedNow
                            ),
                            'cluster-join-code'
                        )
                    )
                }
                const racedCode = capabilityFailureCode(raced, racedNow)
                if (racedCode !== null) {
                    return yield* Effect.fail(
                        refusal(
                            racedCode,
                            capabilityFailureReason(racedCode, racedNow),
                            'cluster-join-code'
                        )
                    )
                }
                return yield* Effect.fail(
                    refusal(
                        'join_code_not_found',
                        capabilityFailureReason(
                            'join_code_not_found',
                            racedNow
                        ),
                        'cluster-join-code'
                    )
                )
            }
            return {
                clusterId: currentSpec.clusterId,
                specRevision: currentSpec.revision,
                roleCap: capability.roleCap,
                spec: specOfRow(currentSpec),
            }
        })
    }

    revokeJoinCode(
        input: RevokeJoinCodeInput
    ): ReturnType<ClusterSetupServiceShape['revokeJoinCode']> {
        return Effect.gen({ self: this }, function* () {
            const repo = yield* ClusterSetupRepository
            const now = this.now()
            const existing = yield* repo.findCapabilityByJti(input.jti)
            if (existing === null) {
                return yield* Effect.fail(
                    refusal(
                        'join_code_not_found',
                        capabilityFailureReason('join_code_not_found', now),
                        'cluster-join-code'
                    )
                )
            }
            const existingCode = capabilityFailureCode(existing, now)
            if (existingCode !== null) {
                return yield* Effect.fail(
                    new ClusterSetupConflictError({
                        code: existingCode,
                        reason: capabilityFailureReason(existingCode, now),
                        currentRevision: null,
                    })
                )
            }
            const revokeNow = this.now()
            const boundaryCode = capabilityFailureCode(existing, revokeNow)
            if (boundaryCode !== null) {
                return yield* Effect.fail(
                    new ClusterSetupConflictError({
                        code: boundaryCode,
                        reason: capabilityFailureReason(
                            boundaryCode,
                            revokeNow
                        ),
                        currentRevision: null,
                    })
                )
            }
            const revoked = yield* repo.markCapabilityRevoked({
                jti: input.jti,
                now: revokeNow,
            })
            if (revoked !== null) return summaryOfRow(revoked)
            const racedNow = this.now()
            const raced = yield* repo.findCapabilityByJti(input.jti)
            if (raced === null) {
                return yield* Effect.fail(
                    refusal(
                        'join_code_not_found',
                        capabilityFailureReason(
                            'join_code_not_found',
                            racedNow
                        ),
                        'cluster-join-code'
                    )
                )
            }
            const code =
                capabilityFailureCode(raced, racedNow) ??
                (raced.status === 'issued'
                    ? 'join_code_used'
                    : 'join_code_revoked')
            return yield* Effect.fail(
                new ClusterSetupConflictError({
                    code,
                    reason: capabilityFailureReason(code, racedNow),
                    currentRevision: null,
                })
            )
        })
    }
}

export class ClusterSetupService extends Context.Service<
    ClusterSetupService,
    ClusterSetupServiceShape
>()('fleet/ClusterSetupService') {
    static readonly live = ClusterSetupServiceImpl
}

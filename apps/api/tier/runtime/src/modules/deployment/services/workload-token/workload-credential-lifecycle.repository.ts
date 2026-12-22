import { and, asc, desc, eq, isNull, lte, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { projects } from '@deployer/schema/global/project/deployment'
import {
    runtimeCapabilityPolicies,
    type RuntimeCapabilityPolicyRow,
} from '@deployer/schema/global/runtime/capability-policy'
import {
    workloadCredentialEvents,
    workloadCredentialNodeSyncs,
    workloadCredentialsLifecycle,
    type WorkloadCredentialLifecycleRow,
} from '@deployer/schema/global/runtime/workload-credential-lifecycle'

import {
    RuntimeDb,
    type RuntimeDatabasePort,
} from '../../../../core/database/runtime-db'
import { effectivePolicy } from '../../../runtime-app/runtime-app.model'
import { DEFAULT_WORKLOAD_TOKEN_SCOPES } from './workload-token'

import {
    WorkloadCredentialLifecycleConflictError,
    WorkloadCredentialLifecycleNotFoundError,
    WorkloadCredentialTargetError,
} from './workload-credential-lifecycle.errors'
import {
    nextLifecycleGeneration,
    normalizeTargetNodeIds,
    retireActiveCredentials,
    type WorkloadCredentialEventDraft,
    type WorkloadCredentialLifecycleProjection,
    type WorkloadCredentialNodeSyncDraft,
} from './workload-credential-lifecycle.policy'
import {
    WorkloadCredentialStoreError,
    WorkloadCredentialSyncError,
} from './workload-token.errors'
import {
    deriveDeployedWorkloadTokenScopes,
    hashWorkloadToken,
    type WorkloadTokenClaims,
    type WorkloadTokenScope,
} from './workload-token'
import { MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS } from './workload-token.policy'

type WorkloadCredentialDb = RuntimeDb | RuntimeDatabasePort

export type IssueLifecycleCredentialInput = {
    readonly credentialId: string
    readonly projectId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly environmentId: string
    readonly workloadId: string
    readonly targetNodeIds: readonly string[]
    readonly nowMs: number
    readonly overlapMs?: number
    readonly createdBy?: string | null
    readonly rotationReason?: string | null
    readonly auditRequestId?: string | null
    readonly mint: (input: {
        readonly generation: number
        readonly organizationId: string
        readonly scopes?: readonly WorkloadTokenScope[]
    }) => { readonly token: string; readonly claims: WorkloadTokenClaims }
}

export type RotateLifecycleCredentialInput = {
    readonly sourceCredentialId: string
    readonly newCredentialId: string
    readonly nowMs: number
    readonly overlapMs?: number
    readonly actor?: string | null
    readonly reason?: string | null
    readonly auditRequestId?: string | null
    readonly targetNodeIds?: readonly string[]
    readonly mint: (input: {
        readonly generation: number
        readonly organizationId: string
        readonly credential: WorkloadCredentialLifecycleProjection
        readonly scopes?: readonly WorkloadTokenScope[]
    }) => { readonly token: string; readonly claims: WorkloadTokenClaims }
}

export type RevokeLifecycleCredentialInput = {
    readonly credentialId: string
    readonly nowMs: number
    readonly actor?: string | null
    readonly reason?: string | null
    readonly auditRequestId?: string | null
}

export type ListDueForRenewalInput = {
    readonly nowMs: number
    readonly leadMs: number
    readonly limit?: number
}

export type IssuedLifecycleCredentialRecord = {
    readonly token: string
    readonly claims: WorkloadTokenClaims
    readonly credential: WorkloadCredentialLifecycleProjection
    readonly credentials: readonly WorkloadCredentialLifecycleProjection[]
    readonly priorCredential: WorkloadCredentialLifecycleProjection | null
}

export type RotatedLifecycleCredentialRecord = {
    readonly token: string
    readonly claims: WorkloadTokenClaims
    readonly credential: WorkloadCredentialLifecycleProjection
    readonly credentials: readonly WorkloadCredentialLifecycleProjection[]
    readonly priorCredential: WorkloadCredentialLifecycleProjection
}

export type RevokedLifecycleCredentialRecord = {
    readonly credential: WorkloadCredentialLifecycleProjection
    readonly credentials: readonly WorkloadCredentialLifecycleProjection[]
}

export type WorkloadCredentialLifecycleRepositoryShape = {
    issue(
        input: IssueLifecycleCredentialInput
    ): Effect.Effect<
        IssuedLifecycleCredentialRecord,
        WorkloadCredentialStoreError,
        WorkloadCredentialDb
    >
    rotate(
        input: RotateLifecycleCredentialInput
    ): Effect.Effect<
        RotatedLifecycleCredentialRecord,
        | WorkloadCredentialStoreError
        | WorkloadCredentialLifecycleNotFoundError
        | WorkloadCredentialLifecycleConflictError
        | WorkloadCredentialTargetError,
        WorkloadCredentialDb
    >
    revoke(
        input: RevokeLifecycleCredentialInput
    ): Effect.Effect<
        RevokedLifecycleCredentialRecord,
        WorkloadCredentialStoreError | WorkloadCredentialLifecycleNotFoundError,
        WorkloadCredentialDb
    >
    findById(
        credentialId: string
    ): Effect.Effect<
        WorkloadCredentialLifecycleProjection | null,
        WorkloadCredentialStoreError,
        WorkloadCredentialDb
    >
    listByWorkload(
        workloadId: string
    ): Effect.Effect<
        readonly WorkloadCredentialLifecycleProjection[],
        WorkloadCredentialStoreError,
        WorkloadCredentialDb
    >
    listDueForRenewal(
        input: ListDueForRenewalInput
    ): Effect.Effect<
        readonly WorkloadCredentialLifecycleProjection[],
        WorkloadCredentialStoreError,
        WorkloadCredentialDb
    >
    recordNodeSync(
        input: WorkloadCredentialNodeSyncDraft
    ): Effect.Effect<void, WorkloadCredentialStoreError, WorkloadCredentialDb>
    recordEvent(
        input: WorkloadCredentialEventDraft
    ): Effect.Effect<void, WorkloadCredentialStoreError, WorkloadCredentialDb>
}

export function rowToLifecycleProjection(
    row: WorkloadCredentialLifecycleRow
): WorkloadCredentialLifecycleProjection {
    const targetNodeIds = normalizeTargetNodeIds(row.targetNodeIds)
    return {
        credentialId: row.credentialId,
        tokenHash: row.tokenHash,
        organizationId: row.organizationId,
        projectId: row.projectId,
        workloadId: row.workloadId,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment,
        environmentId: row.environmentId,
        nodeId: row.nodeId,
        targetNodeIds: targetNodeIds.length > 0 ? targetNodeIds : [row.nodeId],
        scopes: [...row.scopes],
        status: row.status,
        generation: row.generation,
        issuedAt: row.issuedAt.getTime(),
        expiresAt: row.expiresAt.getTime(),
        rotatedFrom: row.rotatedFrom,
        overlapExpiresAt: row.overlapExpiresAt?.getTime() ?? null,
        revokedAt: row.revokedAt?.getTime() ?? null,
        renewedAt: row.renewedAt?.getTime() ?? null,
        rotationReason: row.rotationReason,
        revokedBy: row.revokedBy,
        revokeReason: row.revokeReason,
        auditRequestId: row.auditRequestId,
    }
}

function describeCause(cause: unknown): string {
    const root =
        typeof cause === 'object' &&
        cause !== null &&
        'cause' in cause &&
        cause.cause !== undefined
            ? cause.cause
            : cause
    if (root instanceof Error && root.message.length > 0) return root.message
    return typeof root === 'string' ? root : 'database unavailable'
}

function requireTargetNodes(ids: readonly string[]): readonly string[] {
    const normalized = normalizeTargetNodeIds(ids)
    if (normalized.length === 0) {
        throw new WorkloadCredentialTargetError({
            reason: 'the target node set must contain at least one node id',
        })
    }
    return normalized
}

/**
 * Resolve the effective policy for an organization's persisted capability
 * rows and derive the scopes the workload token may carry. No matching row
 * yields the shipped default scopes; a matching row fails closed for empty
 * allowed scopes/features.
 */
export function resolveWorkloadCredentialScopes(input: {
    readonly organizationId: string
    readonly projectId: string
    readonly deploymentId: string
    readonly serviceId: string
    readonly environment: string
    readonly environmentId: string | null
    readonly policyRows: readonly RuntimeCapabilityPolicyRow[]
}): readonly WorkloadTokenScope[] {
    const claims: WorkloadAssertionClaims = {
        v: 1,
        kind: 'workload-delegation',
        aud: 'runtime',
        sub: `deployment:${input.deploymentId}`,
        serviceId: input.serviceId,
        deploymentId: input.deploymentId,
        node: 'policy-resolution',
        projectId: input.projectId,
        organizationId: input.organizationId,
        environment: input.environment,
        environmentId:
            input.environmentId ?? '00000000-0000-4000-8000-000000000000',
        scopes: [],
        act: 'node-agent',
        jti: 'workload-credential-policy',
        requestId: 'workload-credential-policy',
        traceparent: null,
        iat: 0,
        exp: 0,
    }
    const applicableRows = input.policyRows.filter(
        (row) =>
            (row.organizationId === undefined ||
                row.organizationId === input.organizationId) &&
            ((row.scopeKind === 'organization' &&
                row.scopeRef === input.organizationId) ||
                (row.scopeKind === 'project' &&
                    (row.projectId === input.projectId ||
                        (row.projectId == null &&
                            row.scopeRef === input.projectId))) ||
                (row.scopeKind === 'deployment' &&
                    (row.deploymentId === input.deploymentId ||
                        (row.deploymentId == null &&
                            row.scopeRef === input.deploymentId))))
    )
    if (applicableRows.length === 0) return [...DEFAULT_WORKLOAD_TOKEN_SCOPES]
    const policy = effectivePolicy({ claims, rows: applicableRows })
    return deriveDeployedWorkloadTokenScopes({
        allowedFeatures: policy.allowedFeatures,
        allowedScopes: policy.allowedScopes,
    })
}

const projectionToUpdate = (
    credential: WorkloadCredentialLifecycleProjection,
    nowMs: number
) => ({
    status: credential.status,
    overlapExpiresAt:
        credential.overlapExpiresAt === null
            ? null
            : new Date(credential.overlapExpiresAt),
    updatedAt: new Date(nowMs),
})

/**
 * Postgres-backed multi-node credential lifecycle store. Token plaintext is
 * never persisted; only sha256 hashes and claims metadata. Every row carries
 * the explicit sorted `target_node_ids` set and the audit metadata columns.
 */
export class WorkloadCredentialLifecycleRepository implements WorkloadCredentialLifecycleRepositoryShape {
    issue(
        input: IssueLifecycleCredentialInput
    ): ReturnType<WorkloadCredentialLifecycleRepositoryShape['issue']> {
        return Effect.gen(function* () {
            const targetNodeIds = requireTargetNodes(input.targetNodeIds)
            const database = yield* RuntimeDb
            const outcome = yield* database
                .transaction(
                    database.use(async (tx) => {
                        const [project] = await tx
                            .select({ organizationId: projects.organizationId })
                            .from(projects)
                            .where(eq(projects.id, input.projectId))
                            .limit(1)
                        if (project === undefined) {
                            throw new Error(
                                `project '${input.projectId}' has no organization`
                            )
                        }
                        const policyRows = await tx
                            .select()
                            .from(runtimeCapabilityPolicies)
                            .where(
                                eq(
                                    runtimeCapabilityPolicies.organizationId,
                                    project.organizationId
                                )
                            )
                        const scopes = resolveWorkloadCredentialScopes({
                            organizationId: project.organizationId,
                            projectId: input.projectId,
                            deploymentId: input.deploymentId,
                            serviceId: input.serviceId,
                            environment: input.environment,
                            environmentId: input.environmentId,
                            policyRows,
                        })
                        const existingRows = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                eq(
                                    workloadCredentialsLifecycle.workloadId,
                                    input.workloadId
                                )
                            )
                        const existing = existingRows.map(
                            rowToLifecycleProjection
                        )
                        const active = existing
                            .filter((row) => row.status === 'active')
                            .sort(
                                (left, right) =>
                                    right.generation - left.generation ||
                                    right.issuedAt - left.issuedAt ||
                                    left.credentialId.localeCompare(
                                        right.credentialId
                                    )
                            )
                        const prior = active[0] ?? null
                        const generation = nextLifecycleGeneration(existing)
                        const minted = input.mint({
                            generation,
                            organizationId: project.organizationId,
                            scopes,
                        })
                        const tokenHash = hashWorkloadToken(minted.token)
                        const now = new Date(input.nowMs)
                        const retired = retireActiveCredentials(
                            existing,
                            input.nowMs,
                            input.overlapMs ??
                                MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS
                        )
                        for (const credential of retired) {
                            if (credential.status !== 'retiring') continue
                            await tx
                                .update(workloadCredentialsLifecycle)
                                .set(
                                    projectionToUpdate(credential, input.nowMs)
                                )
                                .where(
                                    eq(
                                        workloadCredentialsLifecycle.credentialId,
                                        credential.credentialId
                                    )
                                )
                        }
                        await tx.insert(workloadCredentialsLifecycle).values({
                            credentialId: input.credentialId,
                            tokenHash,
                            organizationId: project.organizationId,
                            projectId: input.projectId,
                            workloadId: input.workloadId,
                            serviceId: input.serviceId,
                            deploymentId: input.deploymentId,
                            environment: input.environment,
                            environmentId: input.environmentId,
                            nodeId: targetNodeIds[0] ?? '',
                            targetNodeIds,
                            scopes: [...minted.claims.scopes],
                            status: 'active',
                            generation,
                            issuedAt: new Date(minted.claims.iat * 1_000),
                            expiresAt: new Date(minted.claims.exp * 1_000),
                            rotatedFrom: prior?.credentialId ?? null,
                            overlapExpiresAt: null,
                            revokedAt: null,
                            renewedAt: null,
                            rotationReason: input.rotationReason ?? null,
                            revokedBy: null,
                            revokeReason: null,
                            auditRequestId: input.auditRequestId ?? null,
                            createdBy: input.createdBy ?? null,
                            createdAt: now,
                            updatedAt: now,
                        })
                        const rows = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                eq(
                                    workloadCredentialsLifecycle.workloadId,
                                    input.workloadId
                                )
                            )
                        const credentials = rows.map(rowToLifecycleProjection)
                        const credential = credentials.find(
                            (entry) => entry.credentialId === input.credentialId
                        )
                        if (credential === undefined) {
                            throw new Error(
                                'the issued workload credential was not persisted'
                            )
                        }
                        return { minted, credential, credentials, prior }
                    })
                )
                .pipe(
                    Effect.mapError((cause) => {
                        if (
                            cause instanceof WorkloadCredentialTargetError ||
                            cause instanceof WorkloadCredentialSyncError ||
                            cause instanceof WorkloadCredentialStoreError
                        ) {
                            return cause
                        }
                        return new WorkloadCredentialStoreError({
                            operation: 'issue',
                            reason: describeCause(cause),
                        })
                    })
                )
            return {
                token: outcome.minted.token,
                claims: outcome.minted.claims,
                credential: outcome.credential,
                credentials: outcome.credentials,
                priorCredential: outcome.prior,
            }
        }) as ReturnType<WorkloadCredentialLifecycleRepositoryShape['issue']>
    }

    rotate(
        input: RotateLifecycleCredentialInput
    ): ReturnType<WorkloadCredentialLifecycleRepositoryShape['rotate']> {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            const outcome = yield* database
                .transaction(
                    database.use(async (tx) => {
                        const [sourceRow] = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                eq(
                                    workloadCredentialsLifecycle.credentialId,
                                    input.sourceCredentialId
                                )
                            )
                            .limit(1)
                        if (sourceRow === undefined) {
                            return { kind: 'missing' as const }
                        }
                        const source = rowToLifecycleProjection(sourceRow)
                        if (source.status === 'revoked') {
                            return { kind: 'revoked' as const }
                        }
                        const policyRows = await tx
                            .select()
                            .from(runtimeCapabilityPolicies)
                            .where(
                                eq(
                                    runtimeCapabilityPolicies.organizationId,
                                    source.organizationId
                                )
                            )
                        const scopes = resolveWorkloadCredentialScopes({
                            organizationId: source.organizationId,
                            projectId: source.projectId,
                            deploymentId: source.deploymentId,
                            serviceId: source.serviceId,
                            environment: source.environment,
                            environmentId: source.environmentId,
                            policyRows,
                        })
                        const workloadRows = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                eq(
                                    workloadCredentialsLifecycle.workloadId,
                                    source.workloadId
                                )
                            )
                        const existing = workloadRows.map(
                            rowToLifecycleProjection
                        )
                        const generation = nextLifecycleGeneration(existing)
                        const targetNodeIds = requireTargetNodes(
                            input.targetNodeIds ?? source.targetNodeIds
                        )
                        const minted = input.mint({
                            generation,
                            organizationId: source.organizationId,
                            credential: source,
                            scopes,
                        })
                        const tokenHash = hashWorkloadToken(minted.token)
                        const now = new Date(input.nowMs)
                        const retired = retireActiveCredentials(
                            existing,
                            input.nowMs,
                            input.overlapMs ??
                                MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS
                        )
                        for (const credential of retired) {
                            if (credential.status !== 'retiring') continue
                            await tx
                                .update(workloadCredentialsLifecycle)
                                .set({
                                    ...projectionToUpdate(
                                        credential,
                                        input.nowMs
                                    ),
                                    updatedAt: now,
                                })
                                .where(
                                    eq(
                                        workloadCredentialsLifecycle.credentialId,
                                        credential.credentialId
                                    )
                                )
                        }
                        const priorActive = existing
                            .filter((row) => row.status === 'active')
                            .sort(
                                (left, right) =>
                                    right.generation - left.generation ||
                                    right.issuedAt - left.issuedAt
                            )[0]
                        await tx.insert(workloadCredentialsLifecycle).values({
                            credentialId: input.newCredentialId,
                            tokenHash,
                            organizationId: source.organizationId,
                            projectId: source.projectId,
                            workloadId: source.workloadId,
                            serviceId: source.serviceId,
                            deploymentId: source.deploymentId,
                            environment: source.environment,
                            environmentId: source.environmentId,
                            nodeId: targetNodeIds[0] ?? source.nodeId,
                            targetNodeIds,
                            scopes: [...minted.claims.scopes],
                            status: 'active',
                            generation,
                            issuedAt: new Date(minted.claims.iat * 1_000),
                            expiresAt: new Date(minted.claims.exp * 1_000),
                            rotatedFrom:
                                priorActive?.credentialId ??
                                input.sourceCredentialId,
                            overlapExpiresAt: null,
                            revokedAt: null,
                            renewedAt: now,
                            rotationReason: input.reason ?? null,
                            revokedBy: null,
                            revokeReason: null,
                            auditRequestId: input.auditRequestId ?? null,
                            createdBy: input.actor ?? null,
                            createdAt: now,
                            updatedAt: now,
                        })
                        const rows = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                eq(
                                    workloadCredentialsLifecycle.workloadId,
                                    source.workloadId
                                )
                            )
                        const credentials = rows.map(rowToLifecycleProjection)
                        const credential = credentials.find(
                            (entry) =>
                                entry.credentialId === input.newCredentialId
                        )
                        if (credential === undefined) {
                            throw new Error(
                                'the renewed workload credential was not persisted'
                            )
                        }
                        return {
                            kind: 'rotated' as const,
                            minted,
                            credential,
                            credentials,
                            priorCredential: source,
                        }
                    })
                )
                .pipe(
                    Effect.mapError((cause) => {
                        if (
                            cause instanceof
                                WorkloadCredentialLifecycleNotFoundError ||
                            cause instanceof
                                WorkloadCredentialLifecycleConflictError ||
                            cause instanceof WorkloadCredentialTargetError ||
                            cause instanceof WorkloadCredentialSyncError ||
                            cause instanceof WorkloadCredentialStoreError
                        ) {
                            return cause
                        }
                        return new WorkloadCredentialStoreError({
                            operation: 'rotate',
                            reason: describeCause(cause),
                        })
                    })
                )
            if (outcome.kind === 'missing') {
                return yield* Effect.fail(
                    new WorkloadCredentialLifecycleNotFoundError({
                        credentialId: input.sourceCredentialId,
                    })
                )
            }
            if (outcome.kind === 'revoked') {
                return yield* Effect.fail(
                    new WorkloadCredentialLifecycleConflictError({
                        credentialId: input.sourceCredentialId,
                        reason: 'the credential is revoked',
                    })
                )
            }
            return {
                token: outcome.minted.token,
                claims: outcome.minted.claims,
                credential: outcome.credential,
                credentials: outcome.credentials,
                priorCredential: outcome.priorCredential,
            }
        }) as ReturnType<WorkloadCredentialLifecycleRepositoryShape['rotate']>
    }

    revoke(
        input: RevokeLifecycleCredentialInput
    ): ReturnType<WorkloadCredentialLifecycleRepositoryShape['revoke']> {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            const outcome = yield* database
                .transaction(
                    database.use(async (tx) => {
                        const [row] = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                eq(
                                    workloadCredentialsLifecycle.credentialId,
                                    input.credentialId
                                )
                            )
                            .limit(1)
                        if (row === undefined) {
                            return { kind: 'missing' as const }
                        }
                        const current = rowToLifecycleProjection(row)
                        const now = new Date(input.nowMs)
                        if (current.status !== 'revoked') {
                            await tx
                                .update(workloadCredentialsLifecycle)
                                .set({
                                    status: 'revoked',
                                    revokedAt: now,
                                    revokedBy: input.actor ?? null,
                                    revokeReason: input.reason ?? null,
                                    auditRequestId:
                                        input.auditRequestId ?? null,
                                    updatedAt: now,
                                })
                                .where(
                                    eq(
                                        workloadCredentialsLifecycle.credentialId,
                                        input.credentialId
                                    )
                                )
                        }
                        const rows = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                eq(
                                    workloadCredentialsLifecycle.workloadId,
                                    current.workloadId
                                )
                            )
                        const credentials = rows.map(rowToLifecycleProjection)
                        const credential = credentials.find(
                            (entry) => entry.credentialId === input.credentialId
                        )
                        return {
                            kind: 'revoked' as const,
                            credential: credential ?? current,
                            credentials,
                        }
                    })
                )
                .pipe(
                    Effect.mapError((cause) =>
                        cause instanceof WorkloadCredentialStoreError
                            ? cause
                            : new WorkloadCredentialStoreError({
                                  operation: 'revoke',
                                  reason: describeCause(cause),
                              })
                    )
                )
            if (outcome.kind === 'missing') {
                return yield* Effect.fail(
                    new WorkloadCredentialLifecycleNotFoundError({
                        credentialId: input.credentialId,
                    })
                )
            }
            return {
                credential: outcome.credential,
                credentials: outcome.credentials,
            }
        }) as ReturnType<WorkloadCredentialLifecycleRepositoryShape['revoke']>
    }

    findById(
        credentialId: string
    ): ReturnType<WorkloadCredentialLifecycleRepositoryShape['findById']> {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            const [row] = yield* database.use((db) =>
                db
                    .select()
                    .from(workloadCredentialsLifecycle)
                    .where(
                        eq(
                            workloadCredentialsLifecycle.credentialId,
                            credentialId
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : rowToLifecycleProjection(row)
        }).pipe(
            Effect.mapError(
                (cause) =>
                    new WorkloadCredentialStoreError({
                        operation: 'findById',
                        reason: describeCause(cause),
                    })
            )
        ) as ReturnType<WorkloadCredentialLifecycleRepositoryShape['findById']>
    }

    listByWorkload(
        workloadId: string
    ): ReturnType<
        WorkloadCredentialLifecycleRepositoryShape['listByWorkload']
    > {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            const rows = yield* database.use((db) =>
                db
                    .select()
                    .from(workloadCredentialsLifecycle)
                    .where(
                        eq(workloadCredentialsLifecycle.workloadId, workloadId)
                    )
            )
            return rows.map(rowToLifecycleProjection)
        }).pipe(
            Effect.mapError(
                (cause) =>
                    new WorkloadCredentialStoreError({
                        operation: 'listByWorkload',
                        reason: describeCause(cause),
                    })
            )
        ) as ReturnType<
            WorkloadCredentialLifecycleRepositoryShape['listByWorkload']
        >
    }

    listDueForRenewal(
        input: ListDueForRenewalInput
    ): ReturnType<
        WorkloadCredentialLifecycleRepositoryShape['listDueForRenewal']
    > {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            const rawLimit = input.limit ?? 50
            const limit = Number.isFinite(rawLimit)
                ? Math.max(1, Math.trunc(rawLimit))
                : 50
            const leadMs =
                Number.isFinite(input.leadMs) && input.leadMs >= 0
                    ? input.leadMs
                    : 0
            const deadline = new Date(input.nowMs + leadMs)
            const rows = yield* database.use((db) =>
                db
                    .select()
                    .from(workloadCredentialsLifecycle)
                    .where(
                        and(
                            eq(workloadCredentialsLifecycle.status, 'active'),
                            isNull(workloadCredentialsLifecycle.revokedAt),
                            lte(
                                workloadCredentialsLifecycle.expiresAt,
                                deadline
                            )
                        )
                    )
                    .orderBy(asc(workloadCredentialsLifecycle.expiresAt))
                    .limit(limit)
            )
            return rows.map(rowToLifecycleProjection)
        }).pipe(
            Effect.mapError(
                (cause) =>
                    new WorkloadCredentialStoreError({
                        operation: 'listDueForRenewal',
                        reason: describeCause(cause),
                    })
            )
        ) as ReturnType<
            WorkloadCredentialLifecycleRepositoryShape['listDueForRenewal']
        >
    }

    recordNodeSync(
        input: WorkloadCredentialNodeSyncDraft
    ): ReturnType<
        WorkloadCredentialLifecycleRepositoryShape['recordNodeSync']
    > {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            yield* database.use((db) =>
                db
                    .insert(workloadCredentialNodeSyncs)
                    .values({
                        credentialId: input.credentialId,
                        organizationId: input.organizationId,
                        nodeId: input.nodeId,
                        targetNodeId: input.targetNodeId,
                        status: input.status,
                        generation: input.generation,
                        syncedAt:
                            input.syncedAt === null
                                ? null
                                : new Date(input.syncedAt),
                        error: input.error,
                        attempt: 1,
                        createdAt: new Date(input.nowMs),
                        updatedAt: new Date(input.nowMs),
                    })
                    .onConflictDoUpdate({
                        target: [
                            workloadCredentialNodeSyncs.credentialId,
                            workloadCredentialNodeSyncs.nodeId,
                        ],
                        set: {
                            targetNodeId: input.targetNodeId,
                            status: input.status,
                            generation: input.generation,
                            syncedAt:
                                input.syncedAt === null
                                    ? null
                                    : new Date(input.syncedAt),
                            error: input.error,
                            attempt: sql`${workloadCredentialNodeSyncs.attempt} + 1`,
                            updatedAt: new Date(input.nowMs),
                        },
                    })
            )
        }).pipe(
            Effect.mapError(
                (cause) =>
                    new WorkloadCredentialStoreError({
                        operation: 'recordNodeSync',
                        reason: describeCause(cause),
                    })
            )
        ) as ReturnType<
            WorkloadCredentialLifecycleRepositoryShape['recordNodeSync']
        >
    }

    recordEvent(
        input: WorkloadCredentialEventDraft
    ): ReturnType<WorkloadCredentialLifecycleRepositoryShape['recordEvent']> {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            yield* database.use((db) =>
                db.insert(workloadCredentialEvents).values({
                    credentialId: input.credentialId,
                    organizationId: input.organizationId,
                    projectId: input.projectId ?? null,
                    deploymentId: input.deploymentId ?? null,
                    serviceId: input.serviceId ?? null,
                    nodeId: input.nodeId ?? null,
                    eventType: input.eventType,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                    generation: input.generation,
                    metadata: input.metadata ?? null,
                    auditRequestId: input.auditRequestId ?? null,
                    occurredAt: new Date(input.occurredAt),
                })
            )
        }).pipe(
            Effect.mapError(
                (cause) =>
                    new WorkloadCredentialStoreError({
                        operation: 'recordEvent',
                        reason: describeCause(cause),
                    })
            )
        ) as ReturnType<
            WorkloadCredentialLifecycleRepositoryShape['recordEvent']
        >
    }
}

/** Exported for tenant/event query consumers. */
export const workloadCredentialLifecycleQueries = {
    eventsForCredential: (credentialId: string) =>
        Effect.gen(function* () {
            const database = yield* RuntimeDb
            const rows = yield* database.use((db) =>
                db
                    .select()
                    .from(workloadCredentialEvents)
                    .where(
                        eq(workloadCredentialEvents.credentialId, credentialId)
                    )
                    .orderBy(desc(workloadCredentialEvents.occurredAt))
            )
            return rows
        }),
    syncsForCredential: (credentialId: string) =>
        Effect.gen(function* () {
            const database = yield* RuntimeDb
            const rows = yield* database.use((db) =>
                db
                    .select()
                    .from(workloadCredentialNodeSyncs)
                    .where(
                        eq(
                            workloadCredentialNodeSyncs.credentialId,
                            credentialId
                        )
                    )
            )
            return rows
        }),
}

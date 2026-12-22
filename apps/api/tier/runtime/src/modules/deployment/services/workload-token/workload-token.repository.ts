import { eq } from 'drizzle-orm'
import { Effect } from 'effect'

import { projects } from '@deployer/schema/global/project/deployment'
import {
    workloadCredentials,
    type WorkloadCredentialStatus,
} from '@deployer/schema/global/runtime/workload-token'

import {
    RuntimeDb,
    type RuntimeDatabasePort,
} from '../../../../core/database/runtime-db'

import { hashWorkloadToken, type WorkloadTokenClaims } from './workload-token'
import {
    WorkloadCredentialNotFoundError,
    WorkloadCredentialStoreError,
} from './workload-token.errors'
import {
    buildWorkloadCredentialSnapshot,
    nextWorkloadCredentialGeneration,
    retireActiveWorkloadCredentials,
    revokeWorkloadCredential,
    type WorkloadCredentialProjection,
    type WorkloadCredentialSyncSnapshot,
} from './workload-token.policy'

export type MintWorkloadTokenForPersistence = (input: {
    readonly generation: number
    readonly organizationId: string
}) => { readonly token: string; readonly claims: WorkloadTokenClaims }

export type IssueWorkloadCredentialPersistenceInput = {
    readonly credentialId: string
    readonly projectId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly workloadId: string
    readonly nodeId: string
    readonly nowMs: number
    readonly overlapMs?: number
    readonly createdBy?: string | null
    readonly mint: MintWorkloadTokenForPersistence
}

export type IssuedWorkloadCredentialRecord = {
    readonly token: string
    readonly claims: WorkloadTokenClaims
    readonly credential: WorkloadCredentialProjection
    readonly snapshot: WorkloadCredentialSyncSnapshot
}

export type RevokedWorkloadCredentialRecord = {
    readonly credential: WorkloadCredentialProjection
    readonly snapshot: WorkloadCredentialSyncSnapshot
}

export type RevokeWorkloadCredentialPersistenceInput = {
    readonly credentialId: string
    readonly nowMs: number
}

type WorkloadCredentialDb = RuntimeDb | RuntimeDatabasePort

export type WorkloadCredentialRepositoryShape = {
    issue(
        input: IssueWorkloadCredentialPersistenceInput
    ): Effect.Effect<
        IssuedWorkloadCredentialRecord,
        WorkloadCredentialStoreError,
        WorkloadCredentialDb
    >
    revoke(
        input: RevokeWorkloadCredentialPersistenceInput
    ): Effect.Effect<
        RevokedWorkloadCredentialRecord,
        WorkloadCredentialStoreError | WorkloadCredentialNotFoundError,
        WorkloadCredentialDb
    >
}

type WorkloadCredentialRow = typeof workloadCredentials.$inferSelect

const rowToProjection = (
    row: WorkloadCredentialRow
): WorkloadCredentialProjection => ({
    credentialId: row.credentialId,
    tokenHash: row.tokenHash,
    organizationId: row.organizationId,
    projectId: row.projectId,
    workloadId: row.workloadId,
    serviceId: row.serviceId,
    deploymentId: row.deploymentId,
    environment: row.environment,
    nodeId: row.nodeId,
    scopes: [...row.scopes],
    status: row.status,
    generation: row.generation,
    issuedAt: row.issuedAt.getTime(),
    expiresAt: row.expiresAt.getTime(),
    rotatedFrom: row.rotatedFrom,
    overlapExpiresAt: row.overlapExpiresAt?.getTime() ?? null,
    revokedAt: row.revokedAt?.getTime() ?? null,
})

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

/** Postgres-backed credential projection. Tokens are hashed; plaintext never touches the DB. */
export class WorkloadTokenRepository implements WorkloadCredentialRepositoryShape {
    issue(
        input: IssueWorkloadCredentialPersistenceInput
    ): Effect.Effect<
        IssuedWorkloadCredentialRecord,
        WorkloadCredentialStoreError,
        WorkloadCredentialDb
    > {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            const outcome = yield* database.transaction(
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

                    const existingRows = await tx
                        .select()
                        .from(workloadCredentials)
                        .where(
                            eq(workloadCredentials.workloadId, input.workloadId)
                        )
                    const existing = existingRows.map(rowToProjection)
                    const activeCredentials = existing
                        .filter((credential) => credential.status === 'active')
                        .sort(
                            (left, right) =>
                                right.generation - left.generation ||
                                right.issuedAt - left.issuedAt ||
                                left.credentialId.localeCompare(
                                    right.credentialId
                                )
                        )
                    const prior = activeCredentials[0] ?? null
                    const generation =
                        nextWorkloadCredentialGeneration(existing)
                    const minted = input.mint({
                        generation,
                        organizationId: project.organizationId,
                    })
                    const tokenHash = hashWorkloadToken(minted.token)
                    const activeIds = new Set(
                        activeCredentials.map(
                            (credential) => credential.credentialId
                        )
                    )
                    const retired = retireActiveWorkloadCredentials(
                        existing,
                        input.nowMs,
                        input.overlapMs
                    )
                    const now = new Date(input.nowMs)

                    for (const credential of retired) {
                        if (
                            !activeIds.has(credential.credentialId) ||
                            credential.status !== 'retiring' ||
                            credential.overlapExpiresAt === null
                        ) {
                            continue
                        }
                        await tx
                            .update(workloadCredentials)
                            .set({
                                status: 'retiring',
                                overlapExpiresAt: new Date(
                                    credential.overlapExpiresAt
                                ),
                                updatedAt: now,
                            })
                            .where(
                                eq(
                                    workloadCredentials.credentialId,
                                    credential.credentialId
                                )
                            )
                    }

                    await tx.insert(workloadCredentials).values({
                        credentialId: input.credentialId,
                        tokenHash,
                        organizationId: project.organizationId,
                        projectId: input.projectId,
                        workloadId: input.workloadId,
                        serviceId: input.serviceId,
                        deploymentId: input.deploymentId,
                        environment: input.environment,
                        nodeId: input.nodeId,
                        scopes: [...minted.claims.scopes],
                        status: 'active',
                        generation,
                        issuedAt: new Date(minted.claims.iat * 1_000),
                        expiresAt: new Date(minted.claims.exp * 1_000),
                        rotatedFrom: prior?.credentialId ?? null,
                        overlapExpiresAt: null,
                        revokedAt: null,
                        createdBy: input.createdBy ?? null,
                        createdAt: now,
                        updatedAt: now,
                    })

                    const nodeRows = await tx
                        .select()
                        .from(workloadCredentials)
                        .where(eq(workloadCredentials.nodeId, input.nodeId))
                    const snapshot = buildWorkloadCredentialSnapshot(
                        nodeRows.map(rowToProjection),
                        input.nodeId,
                        input.nowMs
                    )
                    const credential = snapshot.credentials.find(
                        (entry) => entry.credentialId === input.credentialId
                    )
                    if (credential === undefined) {
                        throw new Error(
                            'the issued workload credential was not persisted'
                        )
                    }
                    return {
                        token: minted.token,
                        claims: minted.claims,
                        credential,
                        snapshot,
                    }
                })
            )
            return outcome
        }).pipe(
            Effect.mapError(
                (cause) =>
                    new WorkloadCredentialStoreError({
                        operation: 'issue',
                        reason: describeCause(cause),
                    })
            )
        )
    }

    revoke(
        input: RevokeWorkloadCredentialPersistenceInput
    ): Effect.Effect<
        RevokedWorkloadCredentialRecord,
        WorkloadCredentialStoreError | WorkloadCredentialNotFoundError,
        WorkloadCredentialDb
    > {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            const outcome = yield* database
                .transaction(
                    database.use(async (tx) => {
                        const [row] = await tx
                            .select()
                            .from(workloadCredentials)
                            .where(
                                eq(
                                    workloadCredentials.credentialId,
                                    input.credentialId
                                )
                            )
                            .limit(1)
                        if (row === undefined) {
                            return { kind: 'missing' as const }
                        }
                        const current = rowToProjection(row)
                        let credential = current
                        if (current.status !== 'revoked') {
                            credential = revokeWorkloadCredential(
                                current,
                                input.nowMs
                            )
                            await tx
                                .update(workloadCredentials)
                                .set({
                                    status: 'revoked',
                                    revokedAt: new Date(input.nowMs),
                                    updatedAt: new Date(input.nowMs),
                                })
                                .where(
                                    eq(
                                        workloadCredentials.credentialId,
                                        input.credentialId
                                    )
                                )
                        }
                        const nodeRows = await tx
                            .select()
                            .from(workloadCredentials)
                            .where(
                                eq(
                                    workloadCredentials.nodeId,
                                    credential.nodeId
                                )
                            )
                        const snapshot = buildWorkloadCredentialSnapshot(
                            nodeRows.map(rowToProjection),
                            credential.nodeId,
                            input.nowMs
                        )
                        return {
                            kind: 'revoked' as const,
                            credential,
                            snapshot,
                        }
                    })
                )
                .pipe(
                    Effect.mapError(
                        (cause) =>
                            new WorkloadCredentialStoreError({
                                operation: 'revoke',
                                reason: describeCause(cause),
                            })
                    )
                )
            if (outcome.kind === 'missing') {
                return yield* Effect.fail(
                    new WorkloadCredentialNotFoundError({
                        credentialId: input.credentialId,
                    })
                )
            }
            return {
                credential: outcome.credential,
                snapshot: outcome.snapshot,
            }
        })
    }
}

/** Keep the schema's status type referenced so the table and repo cannot drift silently. */
export type { WorkloadCredentialStatus }

import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    oidcWorkloadIdentities,
    type OidcWorkloadIdentityRow,
} from '@deployer/schema/global/platform/workload-identity'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type {
    NewWorkloadIdentity,
    WorkloadIdentityPatch,
    WorkloadIdentityRecord,
    WorkloadIdentityStoreReads,
} from './workload-identity.port'

/**
 * The `oidc_workload_identities` store.
 *
 * ── WHO WRITES THIS TABLE (stated plainly, per the C09 report) ───────────────
 * This repository runs in the BFF tier (`apps/api/tier/bff`), so the BFF is the
 * actual writer of registrations, exchanges bookkeeping (`last_exchanged_at`)
 * and revocations today. The schema file declares the table identity-owned;
 * the integration must either move this module to the identity tier or move
 * the ownership claim to the BFF — the code follows whichever the primary
 * chooses, because the port shape is tier-neutral.
 */

const toRecord = (row: OidcWorkloadIdentityRow): WorkloadIdentityRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    issuer: row.issuer,
    subject: row.subject,
    audience: row.audience,
    name: row.name,
    projectId: row.projectId,
    environmentId: row.environmentId,
    serviceId: row.serviceId,
    grantedRole: row.grantedRole,
    allowedScopes: row.allowedScopes,
    maxTtlSeconds: row.maxTtlSeconds,
    status: row.status,
    lastExchangedAt: row.lastExchangedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const patchColumns = (
    patch: WorkloadIdentityPatch
): Partial<typeof oidcWorkloadIdentities.$inferInsert> => ({
    name: patch.name,
    issuer: patch.issuer,
    subject: patch.subject,
    audience: patch.audience,
    projectId: patch.projectId,
    environmentId: patch.environmentId,
    serviceId: patch.serviceId,
    grantedRole: patch.grantedRole,
    allowedScopes:
        patch.allowedScopes === undefined
            ? undefined
            : [...patch.allowedScopes],
    maxTtlSeconds: patch.maxTtlSeconds,
    status: patch.status,
    expiresAt: patch.expiresAt,
    revokedAt: patch.revokedAt,
    lastExchangedAt: patch.lastExchangedAt,
})

class WorkloadIdentityRepositoryImpl implements WorkloadIdentityStoreReads {
    list(
        organizationId: string
    ): ReturnType<WorkloadIdentityStoreReads['list']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(oidcWorkloadIdentities)
                    .where(
                        eq(
                            oidcWorkloadIdentities.organizationId,
                            organizationId
                        )
                    )
                    .orderBy(oidcWorkloadIdentities.name)
                    .limit(200)
            )
            return rows.map(toRecord)
        })
    }

    findById(id: string): ReturnType<WorkloadIdentityStoreReads['findById']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(oidcWorkloadIdentities)
                    .where(eq(oidcWorkloadIdentities.id, id))
                    .limit(1)
            )
            return row === undefined ? null : toRecord(row)
        })
    }

    findByIssuerSubject(
        issuer: string,
        subject: string
    ): ReturnType<WorkloadIdentityStoreReads['findByIssuerSubject']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(oidcWorkloadIdentities)
                    .where(
                        and(
                            eq(oidcWorkloadIdentities.issuer, issuer),
                            eq(oidcWorkloadIdentities.subject, subject)
                        )
                    )
                    .limit(8)
            )
            return rows.map(toRecord)
        })
    }

    anyByIssuer(
        issuer: string
    ): ReturnType<WorkloadIdentityStoreReads['anyByIssuer']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select({ id: oidcWorkloadIdentities.id })
                    .from(oidcWorkloadIdentities)
                    .where(eq(oidcWorkloadIdentities.issuer, issuer))
                    .limit(1)
            )
            return rows.length > 0
        })
    }

    create(
        input: NewWorkloadIdentity
    ): ReturnType<WorkloadIdentityStoreReads['create']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(oidcWorkloadIdentities)
                    .values({
                        organizationId: input.organizationId,
                        issuer: input.issuer,
                        subject: input.subject,
                        audience: input.audience,
                        name: input.name,
                        projectId: input.projectId,
                        environmentId: input.environmentId,
                        serviceId: input.serviceId,
                        grantedRole: input.grantedRole,
                        allowedScopes: [...input.allowedScopes],
                        maxTtlSeconds: input.maxTtlSeconds,
                        expiresAt: input.expiresAt,
                        createdBy: input.createdBy,
                    })
                    .returning()
            )
            if (row === undefined) {
                return yield* Effect.die(
                    new Error('workload identity insert returned no row')
                )
            }
            return toRecord(row)
        })
    }

    update(
        id: string,
        organizationId: string,
        patch: WorkloadIdentityPatch
    ): ReturnType<WorkloadIdentityStoreReads['update']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .update(oidcWorkloadIdentities)
                    .set({ ...patchColumns(patch), updatedAt: new Date() })
                    .where(
                        and(
                            eq(oidcWorkloadIdentities.id, id),
                            eq(
                                oidcWorkloadIdentities.organizationId,
                                organizationId
                            )
                        )
                    )
                    .returning()
            )
            return row === undefined ? null : toRecord(row)
        })
    }

    touchExchange(
        id: string,
        at: Date
    ): ReturnType<WorkloadIdentityStoreReads['touchExchange']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            yield* storage(database, (db) =>
                db
                    .update(oidcWorkloadIdentities)
                    .set({ lastExchangedAt: at, updatedAt: at })
                    .where(eq(oidcWorkloadIdentities.id, id))
            )
        })
    }
}

export class WorkloadIdentityRepository {
    static readonly live = WorkloadIdentityRepositoryImpl
}

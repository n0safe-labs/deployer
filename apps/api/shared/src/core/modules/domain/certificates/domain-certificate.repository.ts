import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { domainCertificates } from '@deployer/nest-schema/global/project/domain'

import { DatabasePort, StorageFailure, storage } from '../../database/storage'

export type DomainCertificateRow = typeof domainCertificates.$inferSelect
export type DomainCertificateInsert = typeof domainCertificates.$inferInsert

export type DomainCertificateRepositoryShape = {
    /** Every certificate row, newest probe first. */
    readonly list: () => Effect.Effect<
        DomainCertificateRow[],
        StorageFailure,
        DatabasePort
    >
    /** One row per (domain, host): a re-probe updates in place (NET-032). */
    readonly upsert: (
        data: DomainCertificateInsert
    ) => Effect.Effect<DomainCertificateRow, StorageFailure, DatabasePort>
    /** The stored row for one (domain, host), or null before the first probe. */
    readonly find: (
        projectDomainId: string,
        host: string
    ) => Effect.Effect<
        DomainCertificateRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findByDomainId: (
        projectDomainId: string
    ) => Effect.Effect<DomainCertificateRow[], StorageFailure, DatabasePort>
}

const first = <A>(rows: A[]): A | null => rows[0] ?? null

export class DomainCertificateRepository extends Context.Service<
    DomainCertificateRepository,
    DomainCertificateRepositoryShape
>()('shared/DomainCertificateRepository') {
    static readonly live = class DomainCertificateRepositoryImpl implements DomainCertificateRepositoryShape {
        list(): ReturnType<DomainCertificateRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(domainCertificates)
                        .orderBy(desc(domainCertificates.lastCheckedAt))
                )
            })
        }

        upsert(
            data: DomainCertificateInsert
        ): ReturnType<DomainCertificateRepositoryShape['upsert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .insert(domainCertificates)
                        .values(data)
                        .onConflictDoUpdate({
                            target: [
                                domainCertificates.projectDomainId,
                                domainCertificates.host,
                            ],
                            set: {
                                status: data.status,
                                issuer: data.issuer ?? null,
                                subject: data.subject ?? null,
                                notBefore: data.notBefore ?? null,
                                notAfter: data.notAfter ?? null,
                                lastError: data.lastError ?? null,
                                lastCheckedAt: data.lastCheckedAt ?? new Date(),
                                updatedAt: new Date(),
                            },
                        })
                        .returning()
                )
                const row = first(rows)
                if (!row) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error('upsert returned no row'),
                        })
                    )
                }
                return row
            })
        }

        find(
            projectDomainId: string,
            host: string
        ): ReturnType<DomainCertificateRepositoryShape['find']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(domainCertificates)
                        .where(
                            and(
                                eq(
                                    domainCertificates.projectDomainId,
                                    projectDomainId
                                ),
                                eq(domainCertificates.host, host)
                            )
                        )
                        .limit(1)
                )
                return first(rows)
            })
        }

        findByDomainId(
            projectDomainId: string
        ): ReturnType<DomainCertificateRepositoryShape['findByDomainId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(domainCertificates)
                        .where(
                            eq(
                                domainCertificates.projectDomainId,
                                projectDomainId
                            )
                        )
                )
            })
        }
    }
}

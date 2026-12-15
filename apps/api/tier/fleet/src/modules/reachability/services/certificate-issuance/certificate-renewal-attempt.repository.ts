/**
 * Drizzle-only persistence for ACME certificate renewal attempts. Business rules (when to start,
 * when to refuse, when to sweep) live in `CertificateIssuanceService` / the renewal sweep.
 */
import { and, desc, eq, lt } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { certificateRenewalAttempts } from '@deployer/schema/global/project/domain'
import {
    DatabasePort,
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type { CertificateReachabilityChecklist } from './certificate-reachability-checklist'

export type CertificateRenewalAttemptStatus =
    'running' | 'succeeded' | 'failed' | 'refused'

export type CertificateRenewalAttemptTrigger = 'manual' | 'auto'

export type CertificateRenewalAttemptChallenge = 'http-01' | 'dns-01'

export type CertificateRenewalAttemptView = {
    readonly id: string
    readonly host: string
    readonly domains: string[]
    readonly trigger: CertificateRenewalAttemptTrigger
    readonly challenge: CertificateRenewalAttemptChallenge
    readonly ca: string
    readonly status: CertificateRenewalAttemptStatus
    readonly failureCode: string | null
    readonly detail: string | null
    readonly checklist: CertificateReachabilityChecklist | null
    readonly certificateId: string | null
    readonly startedAt: string
    readonly finishedAt: string | null
}

export type CertificateRenewalAttemptStartInput = {
    readonly host: string
    readonly domains: readonly string[]
    readonly trigger: CertificateRenewalAttemptTrigger
    readonly challenge: CertificateRenewalAttemptChallenge
    readonly ca: string
    readonly checklist: CertificateReachabilityChecklist | null
    readonly createdBy: string | null
}

export type CertificateRenewalAttemptFinishInput = {
    readonly status: 'succeeded' | 'failed' | 'refused'
    readonly failureCode?: string | null
    readonly detail?: string | null
    readonly certificateId?: string | null
    readonly checklist?: CertificateReachabilityChecklist | null
}

export type CertificateRenewalAttemptListInput = {
    readonly host?: string
    readonly limit?: number
}

export type CertificateRenewalAttemptRepositoryShape = {
    /** Start a running attempt; null when a partial unique index says one is already running for the host. */
    readonly start: (
        input: CertificateRenewalAttemptStartInput
    ) => Effect.Effect<
        CertificateRenewalAttemptView | null,
        StorageFailure,
        DatabasePort
    >
    readonly finish: (
        id: string,
        input: CertificateRenewalAttemptFinishInput
    ) => Effect.Effect<
        CertificateRenewalAttemptView,
        StorageFailure,
        DatabasePort
    >
    readonly list: (
        input: CertificateRenewalAttemptListInput
    ) => Effect.Effect<
        CertificateRenewalAttemptView[],
        StorageFailure,
        DatabasePort
    >
    /** Mark running attempts older than `olderThanMs` as failed so a dead process cannot block a host. */
    readonly failStale: (
        now: Date,
        olderThanMs: number
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
}

type AttemptRow = typeof certificateRenewalAttempts.$inferSelect

export function toCertificateRenewalAttemptView(
    row: AttemptRow
): CertificateRenewalAttemptView {
    return {
        id: row.id,
        host: row.host,
        domains: [...row.domains],
        trigger: row.trigger as CertificateRenewalAttemptTrigger,
        challenge: row.challenge as CertificateRenewalAttemptChallenge,
        ca: row.ca,
        status: row.status as CertificateRenewalAttemptStatus,
        failureCode: row.failureCode,
        detail: row.detail,
        checklist:
            (row.checklist as unknown as CertificateReachabilityChecklist | null) ??
            null,
        certificateId: row.certificateId,
        startedAt: new Date(row.startedAt).toISOString(),
        finishedAt:
            row.finishedAt === null
                ? null
                : new Date(row.finishedAt).toISOString(),
    }
}

export class CertificateRenewalAttemptRepository extends Context.Service<
    CertificateRenewalAttemptRepository,
    CertificateRenewalAttemptRepositoryShape
>()('fleet/CertificateRenewalAttemptRepository') {
    static readonly live = class CertificateRenewalAttemptRepositoryImpl implements CertificateRenewalAttemptRepositoryShape {
        start(
            input: CertificateRenewalAttemptStartInput
        ): ReturnType<CertificateRenewalAttemptRepositoryShape['start']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .insert(certificateRenewalAttempts)
                        .values({
                            host: input.host,
                            domains: [...input.domains],
                            trigger: input.trigger,
                            challenge: input.challenge,
                            ca: input.ca,
                            status: 'running',
                            failureCode: null,
                            detail: null,
                            checklist:
                                input.checklist === null
                                    ? null
                                    : (input.checklist as unknown as Record<
                                          string,
                                          unknown
                                      >),
                            certificateId: null,
                            startedAt: new Date(),
                            createdBy: input.createdBy,
                        })
                        .onConflictDoNothing()
                        .returning()
                )
                const row = rows[0]
                return row === undefined
                    ? null
                    : toCertificateRenewalAttemptView(row)
            })
        }

        finish(
            id: string,
            input: CertificateRenewalAttemptFinishInput
        ): ReturnType<CertificateRenewalAttemptRepositoryShape['finish']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .update(certificateRenewalAttempts)
                        .set({
                            status: input.status,
                            failureCode: input.failureCode ?? null,
                            detail: input.detail ?? null,
                            finishedAt: new Date(),
                            ...(input.certificateId !== undefined
                                ? { certificateId: input.certificateId }
                                : {}),
                            ...(input.checklist !== undefined
                                ? {
                                      checklist:
                                          input.checklist === null
                                              ? null
                                              : (input.checklist as unknown as Record<
                                                    string,
                                                    unknown
                                                >),
                                  }
                                : {}),
                        })
                        .where(eq(certificateRenewalAttempts.id, id))
                        .returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                `Certificate renewal attempt '${id}' was not found`
                            ),
                        })
                    )
                }
                return toCertificateRenewalAttemptView(row)
            })
        }

        list(
            input: CertificateRenewalAttemptListInput
        ): ReturnType<CertificateRenewalAttemptRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const limit = Math.min(
                    200,
                    Math.max(1, Math.floor(input.limit ?? 50))
                )
                const host = input.host?.trim()
                const rows = yield* storage(database, (db) =>
                    host
                        ? db
                              .select()
                              .from(certificateRenewalAttempts)
                              .where(eq(certificateRenewalAttempts.host, host))
                              .orderBy(
                                  desc(certificateRenewalAttempts.startedAt)
                              )
                              .limit(limit)
                        : db
                              .select()
                              .from(certificateRenewalAttempts)
                              .orderBy(
                                  desc(certificateRenewalAttempts.startedAt)
                              )
                              .limit(limit)
                )
                return rows.map(toCertificateRenewalAttemptView)
            })
        }

        failStale(
            now: Date,
            olderThanMs: number
        ): ReturnType<CertificateRenewalAttemptRepositoryShape['failStale']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const cutoff = new Date(now.getTime() - olderThanMs)
                yield* storage(database, (db) =>
                    db
                        .update(certificateRenewalAttempts)
                        .set({
                            status: 'failed',
                            failureCode: 'attempt_abandoned',
                            detail: 'Issuance did not finish before the stale-attempt window elapsed',
                            finishedAt: now,
                        })
                        .where(
                            and(
                                eq(
                                    certificateRenewalAttempts.status,
                                    'running'
                                ),
                                lt(certificateRenewalAttempts.startedAt, cutoff)
                            )
                        )
                )
            }).pipe(Effect.asVoid)
        }
    }
}

import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityBillingDunningAttemptRow,
    IdentityBillingInvoiceEventRow,
    IdentityBillingInvoiceLineRow,
    IdentityBillingInvoiceRow,
} from '@deployer/identity-contracts'
import {
    billingDunningAttempt,
    billingInvoice,
    billingInvoiceEvent,
    billingInvoiceLine,
} from '@deployer/schema/global/billing/invoice'
import {
    DatabasePort,
    databaseTransaction,
    storage,
    StorageFailure,
    type StorageFailure as StorageFailureType,
} from '@deployer/shared/core/modules/database/storage'

export type NewInvoice = {
    readonly organizationId: string
    readonly billingAccountId: string
    readonly number: string
    readonly status: IdentityBillingInvoiceRow['status']
    readonly currency: string
    readonly subtotalMinor: number
    readonly taxMinor: number
    readonly totalMinor: number
    readonly amountPaidMinor: number
    readonly amountDueMinor: number
    readonly taxRateBps: number
    readonly taxBehavior: IdentityBillingInvoiceRow['taxBehavior']
    readonly taxReverseCharge: boolean
    readonly periodStart: Date
    readonly periodEnd: Date
    readonly provider: 'manual' | 'stripe'
    readonly priceSheetId: string | null
    readonly notes: string | null
}

export type NewInvoiceLine = {
    readonly kind: IdentityBillingInvoiceLineRow['kind']
    readonly description: string
    readonly metric: IdentityBillingInvoiceLineRow['metric']
    readonly quantity: number
    readonly unit: string | null
    readonly unitSize: number | null
    readonly unitPriceMinor: number | null
    readonly amountMinor: number
    readonly currency: string
    readonly projectId: string | null
    readonly environment: string | null
    readonly costCentreId: string | null
    readonly priceSheetId: string | null
    readonly priceSheetRateId: string | null
}

export type InvoicePatch = {
    readonly status?: IdentityBillingInvoiceRow['status']
    readonly amountPaidMinor?: number
    readonly amountDueMinor?: number
    readonly issuedAt?: Date | null
    readonly dueAt?: Date | null
    readonly paidAt?: Date | null
    readonly voidedAt?: Date | null
    readonly providerInvoiceId?: string | null
    readonly notes?: string | null
}

export type InvoiceListFilter = {
    readonly status?: IdentityBillingInvoiceRow['status'] | undefined
    readonly offset: number
    readonly limit: number
}

export type InvoicePage = {
    readonly rows: IdentityBillingInvoiceRow[]
    readonly total: number
}

export type NewDunningAttempt = {
    readonly invoiceId: string
    readonly attemptNumber: number
    readonly status: IdentityBillingDunningAttemptRow['status']
    readonly scheduledFor: Date | null
    readonly attemptedAt: Date | null
    readonly nextRetryAt: Date | null
    readonly error: string | null
    readonly providerErrorCode: string | null
}

export type DunningPatch = {
    readonly status?: IdentityBillingDunningAttemptRow['status']
    readonly attemptedAt?: Date | null
    readonly nextRetryAt?: Date | null
    readonly error?: string | null
    readonly providerErrorCode?: string | null
}

export type InvoiceRepositoryShape = {
    readonly listInvoices: (
        organizationId: string,
        filter: InvoiceListFilter
    ) => Effect.Effect<InvoicePage, StorageFailureType, DatabasePort>
    readonly findInvoice: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        IdentityBillingInvoiceRow | null,
        StorageFailureType,
        DatabasePort
    >
    readonly findLiveInvoiceForPeriod: (
        organizationId: string,
        input: {
            readonly billingAccountId: string
            readonly periodStart: Date
            readonly periodEnd: Date
        }
    ) => Effect.Effect<
        IdentityBillingInvoiceRow | null,
        StorageFailureType,
        DatabasePort
    >
    readonly findInvoiceByProviderId: (
        providerInvoiceId: string
    ) => Effect.Effect<
        IdentityBillingInvoiceRow | null,
        StorageFailureType,
        DatabasePort
    >
    readonly insertInvoiceWithLines: (
        invoice: NewInvoice,
        lines: readonly NewInvoiceLine[],
        actor: IdentityBillingInvoiceEventRow['actor'],
        reason: string
    ) => Effect.Effect<
        IdentityBillingInvoiceRow,
        StorageFailureType,
        DatabasePort
    >
    readonly updateInvoice: (
        id: string,
        patch: InvoicePatch
    ) => Effect.Effect<
        IdentityBillingInvoiceRow | null,
        StorageFailureType,
        DatabasePort
    >
    readonly listLines: (
        invoiceId: string
    ) => Effect.Effect<
        IdentityBillingInvoiceLineRow[],
        StorageFailureType,
        DatabasePort
    >
    readonly listEvents: (
        invoiceId: string
    ) => Effect.Effect<
        IdentityBillingInvoiceEventRow[],
        StorageFailureType,
        DatabasePort
    >
    readonly insertEvent: (input: {
        readonly invoiceId: string
        readonly fromStatus: IdentityBillingInvoiceEventRow['fromStatus']
        readonly toStatus: IdentityBillingInvoiceEventRow['toStatus']
        readonly actor: IdentityBillingInvoiceEventRow['actor']
        readonly reason: string | null
    }) => Effect.Effect<void, StorageFailureType, DatabasePort>
    readonly listDunning: (
        invoiceId: string
    ) => Effect.Effect<
        IdentityBillingDunningAttemptRow[],
        StorageFailureType,
        DatabasePort
    >
    readonly nextDunningAttemptNumber: (
        invoiceId: string
    ) => Effect.Effect<number, StorageFailureType, DatabasePort>
    readonly insertDunning: (
        input: NewDunningAttempt
    ) => Effect.Effect<
        IdentityBillingDunningAttemptRow,
        StorageFailureType,
        DatabasePort
    >
    readonly updateDunning: (
        invoiceId: string,
        fromStatuses: readonly IdentityBillingDunningAttemptRow['status'][],
        patch: DunningPatch
    ) => Effect.Effect<void, StorageFailureType, DatabasePort>
}

/** Identity owns billing invoices, lines, status events and dunning attempts. */
export class InvoiceRepository extends Context.Service<
    InvoiceRepository,
    InvoiceRepositoryShape
>()('identity/InvoiceRepository') {
    static readonly live = class InvoiceRepositoryImpl implements InvoiceRepositoryShape {
        listInvoices(
            organizationId: string,
            filter: InvoiceListFilter
        ): ReturnType<InvoiceRepositoryShape['listInvoices']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const where =
                            filter.status === undefined
                                ? eq(
                                      billingInvoice.organizationId,
                                      organizationId
                                  )
                                : and(
                                      eq(
                                          billingInvoice.organizationId,
                                          organizationId
                                      ),
                                      eq(billingInvoice.status, filter.status)
                                  )
                        const [countRow] = yield* db
                            .select({ total: sql<number>`count(*)::int` })
                            .from(billingInvoice)
                            .where(where)
                        const rows = yield* db
                            .select()
                            .from(billingInvoice)
                            .where(where)
                            .orderBy(
                                desc(billingInvoice.createdAt),
                                desc(billingInvoice.id)
                            )
                            .limit(filter.limit)
                            .offset(filter.offset)
                        return { rows, total: countRow?.total ?? 0 }
                    })
                )
            })
        }

        findInvoice(
            id: string,
            organizationId: string
        ): ReturnType<InvoiceRepositoryShape['findInvoice']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(billingInvoice)
                            .where(
                                and(
                                    eq(billingInvoice.id, id),
                                    eq(
                                        billingInvoice.organizationId,
                                        organizationId
                                    )
                                )
                            )
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        }

        findLiveInvoiceForPeriod(
            organizationId: string,
            input: {
                readonly billingAccountId: string
                readonly periodStart: Date
                readonly periodEnd: Date
            }
        ): ReturnType<InvoiceRepositoryShape['findLiveInvoiceForPeriod']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(billingInvoice)
                            .where(
                                and(
                                    eq(
                                        billingInvoice.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        billingInvoice.billingAccountId,
                                        input.billingAccountId
                                    ),
                                    eq(
                                        billingInvoice.periodStart,
                                        input.periodStart
                                    ),
                                    eq(
                                        billingInvoice.periodEnd,
                                        input.periodEnd
                                    ),
                                    ne(billingInvoice.status, 'void')
                                )
                            )
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        }

        findInvoiceByProviderId(
            providerInvoiceId: string
        ): ReturnType<InvoiceRepositoryShape['findInvoiceByProviderId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(billingInvoice)
                            .where(
                                eq(
                                    billingInvoice.providerInvoiceId,
                                    providerInvoiceId
                                )
                            )
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        }

        insertInvoiceWithLines(
            invoice: NewInvoice,
            lines: readonly NewInvoiceLine[],
            actor: IdentityBillingInvoiceEventRow['actor'],
            reason: string
        ): ReturnType<InvoiceRepositoryShape['insertInvoiceWithLines']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const [row] = yield* tx
                            .insert(billingInvoice)
                            .values({
                                organizationId: invoice.organizationId,
                                billingAccountId: invoice.billingAccountId,
                                number: invoice.number,
                                status: invoice.status,
                                currency: invoice.currency,
                                subtotalMinor: invoice.subtotalMinor,
                                taxMinor: invoice.taxMinor,
                                totalMinor: invoice.totalMinor,
                                amountPaidMinor: invoice.amountPaidMinor,
                                amountDueMinor: invoice.amountDueMinor,
                                taxRateBps: invoice.taxRateBps,
                                taxBehavior: invoice.taxBehavior,
                                taxReverseCharge: invoice.taxReverseCharge,
                                periodStart: invoice.periodStart,
                                periodEnd: invoice.periodEnd,
                                provider: invoice.provider,
                                priceSheetId: invoice.priceSheetId,
                                notes: invoice.notes,
                            })
                            .returning()
                        if (row === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'insert invoice returned no row'
                                    ),
                                })
                            )
                        }
                        if (lines.length > 0) {
                            yield* tx.insert(billingInvoiceLine).values(
                                lines.map((line) => ({
                                    invoiceId: row.id,
                                    kind: line.kind,
                                    description: line.description,
                                    metric: line.metric,
                                    quantity: line.quantity,
                                    unit: line.unit,
                                    unitSize: line.unitSize,
                                    unitPriceMinor: line.unitPriceMinor,
                                    amountMinor: line.amountMinor,
                                    currency: line.currency,
                                    projectId: line.projectId,
                                    environment: line.environment,
                                    costCentreId: line.costCentreId,
                                    priceSheetId: line.priceSheetId,
                                    priceSheetRateId: line.priceSheetRateId,
                                }))
                            )
                        }
                        yield* tx.insert(billingInvoiceEvent).values({
                            invoiceId: row.id,
                            fromStatus: null,
                            toStatus: invoice.status,
                            actor,
                            reason,
                        })
                        return row
                    })
                )
            })
        }

        updateInvoice(
            id: string,
            patch: InvoicePatch
        ): ReturnType<InvoiceRepositoryShape['updateInvoice']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .update(billingInvoice)
                            .set({ ...patch, updatedAt: new Date() })
                            .where(eq(billingInvoice.id, id))
                            .returning()
                        return row ?? null
                    })
                )
            })
        }

        listLines(
            invoiceId: string
        ): ReturnType<InvoiceRepositoryShape['listLines']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(billingInvoiceLine)
                        .where(eq(billingInvoiceLine.invoiceId, invoiceId))
                        .orderBy(
                            asc(billingInvoiceLine.createdAt),
                            asc(billingInvoiceLine.id)
                        )
                )
            })
        }

        listEvents(
            invoiceId: string
        ): ReturnType<InvoiceRepositoryShape['listEvents']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(billingInvoiceEvent)
                        .where(eq(billingInvoiceEvent.invoiceId, invoiceId))
                        .orderBy(asc(billingInvoiceEvent.id))
                )
            })
        }

        insertEvent(
            input: Parameters<InvoiceRepositoryShape['insertEvent']>[0]
        ): ReturnType<InvoiceRepositoryShape['insertEvent']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        yield* db.insert(billingInvoiceEvent).values({
                            invoiceId: input.invoiceId,
                            fromStatus: input.fromStatus,
                            toStatus: input.toStatus,
                            actor: input.actor,
                            reason: input.reason,
                        })
                    })
                ).pipe(Effect.asVoid)
            })
        }

        listDunning(
            invoiceId: string
        ): ReturnType<InvoiceRepositoryShape['listDunning']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(billingDunningAttempt)
                        .where(eq(billingDunningAttempt.invoiceId, invoiceId))
                        .orderBy(asc(billingDunningAttempt.attemptNumber))
                )
            })
        }

        nextDunningAttemptNumber(
            invoiceId: string
        ): ReturnType<InvoiceRepositoryShape['nextDunningAttemptNumber']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select({
                                attemptNumber:
                                    billingDunningAttempt.attemptNumber,
                            })
                            .from(billingDunningAttempt)
                            .where(
                                eq(billingDunningAttempt.invoiceId, invoiceId)
                            )
                            .orderBy(desc(billingDunningAttempt.attemptNumber))
                            .limit(1)
                        return (row?.attemptNumber ?? 0) + 1
                    })
                )
            })
        }

        insertDunning(
            input: NewDunningAttempt
        ): ReturnType<InvoiceRepositoryShape['insertDunning']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [inserted] = yield* db
                            .insert(billingDunningAttempt)
                            .values({
                                invoiceId: input.invoiceId,
                                attemptNumber: input.attemptNumber,
                                status: input.status,
                                scheduledFor: input.scheduledFor,
                                attemptedAt: input.attemptedAt,
                                nextRetryAt: input.nextRetryAt,
                                error: input.error,
                                providerErrorCode: input.providerErrorCode,
                            })
                            .onConflictDoNothing({
                                target: [
                                    billingDunningAttempt.invoiceId,
                                    billingDunningAttempt.attemptNumber,
                                ],
                            })
                            .returning()
                        if (inserted !== undefined) return inserted
                        const [existing] = yield* db
                            .select()
                            .from(billingDunningAttempt)
                            .where(
                                and(
                                    eq(
                                        billingDunningAttempt.invoiceId,
                                        input.invoiceId
                                    ),
                                    eq(
                                        billingDunningAttempt.attemptNumber,
                                        input.attemptNumber
                                    )
                                )
                            )
                            .limit(1)
                        if (existing === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'dunning attempt conflict returned no row'
                                    ),
                                })
                            )
                        }
                        return existing
                    })
                )
            })
        }

        updateDunning(
            invoiceId: string,
            fromStatuses: readonly IdentityBillingDunningAttemptRow['status'][],
            patch: DunningPatch
        ): ReturnType<InvoiceRepositoryShape['updateDunning']> {
            return Effect.gen(function* () {
                if (fromStatuses.length === 0) return
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        yield* db
                            .update(billingDunningAttempt)
                            .set(patch)
                            .where(
                                and(
                                    eq(
                                        billingDunningAttempt.invoiceId,
                                        invoiceId
                                    ),
                                    inArray(billingDunningAttempt.status, [
                                        ...fromStatuses,
                                    ])
                                )
                            )
                    })
                ).pipe(Effect.asVoid)
            })
        }
    }
}

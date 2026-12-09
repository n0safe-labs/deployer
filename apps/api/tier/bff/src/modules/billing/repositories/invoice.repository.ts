import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    billingDunningAttempt,
    type BillingDunningAttemptRow,
    type BillingDunningStatus,
    billingInvoice,
    billingInvoiceEvent,
    type BillingInvoiceEventRow,
    billingInvoiceLine,
    type BillingInvoiceLineRow,
    type BillingInvoiceStatus,
    type BillingInvoiceActor,
    type BillingTaxBehavior,
    type BillingInvoiceRow,
} from '@deployer/nest-schema/global/billing/invoice'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

/**
 * The invoice store: headers, immutable lines, the status ledger and dunning.
 *
 * ── WHY HEADER + LINES ARE ONE TRANSACTION ─────────────────────────────────
 * An invoice whose lines did not commit is a document with no explanation, and
 * the database CHECK refuses a total the lines cannot account for. The insert
 * below writes the header, its lines and the opening event in one transaction,
 * so a reader never sees a half-created document. `amount_due = total` on a
 * draft is set here for the same reason: the identity is part of the row.
 *
 * ── WHY READS ARE TENANT-SCOPED AND MUTATIONS ARE ID-BASED ─────────────────
 * A list or a get starts with `currentOrganizationId()` in the `where`, so a
 * foreign id reads as not-found. A mutation follows a row the service has
 * already loaded through one of those scoped reads (or, on the webhook path,
 * through the provider's own id), and then updates it by id. Re-checking the
 * tenant on the update would be a second authority for the same fact.
 */

export type NewInvoice = {
    readonly organizationId: string
    readonly billingAccountId: string
    readonly number: string
    readonly status: BillingInvoiceStatus
    readonly currency: string
    readonly subtotalMinor: number
    readonly taxMinor: number
    readonly totalMinor: number
    readonly amountPaidMinor: number
    readonly amountDueMinor: number
    readonly taxRateBps: number
    readonly taxBehavior: BillingTaxBehavior
    readonly taxReverseCharge: boolean
    readonly periodStart: Date
    readonly periodEnd: Date
    readonly provider: 'manual' | 'stripe'
    readonly priceSheetId: string | null
    readonly notes: string | null
}

export type NewInvoiceLine = {
    readonly kind: BillingInvoiceLineRow['kind']
    readonly description: string
    readonly metric: BillingInvoiceLineRow['metric']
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
    readonly status?: BillingInvoiceStatus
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
    readonly status?: BillingInvoiceStatus | undefined
    readonly offset: number
    readonly limit: number
}

export type InvoicePage = {
    readonly rows: readonly BillingInvoiceRow[]
    readonly total: number
}

export type NewDunningAttempt = {
    readonly invoiceId: string
    readonly attemptNumber: number
    readonly status: BillingDunningStatus
    readonly scheduledFor: Date | null
    readonly attemptedAt: Date | null
    readonly nextRetryAt: Date | null
    readonly error: string | null
    readonly providerErrorCode: string | null
}

export type DunningPatch = {
    readonly status?: BillingDunningStatus
    readonly attemptedAt?: Date | null
    readonly nextRetryAt?: Date | null
    readonly error?: string | null
    readonly providerErrorCode?: string | null
}

export type InvoiceRepositoryShape = {
    readonly listInvoices: (
        filter: InvoiceListFilter
    ) => Effect.Effect<InvoicePage, StorageFailure, DatabasePort>
    readonly findInvoice: (
        id: string
    ) => Effect.Effect<BillingInvoiceRow | null, StorageFailure, DatabasePort>
    readonly findLiveInvoiceForPeriod: (input: {
        readonly billingAccountId: string
        readonly periodStart: Date
        readonly periodEnd: Date
    }) => Effect.Effect<BillingInvoiceRow | null, StorageFailure, DatabasePort>
    readonly findInvoiceByProviderId: (
        providerInvoiceId: string
    ) => Effect.Effect<BillingInvoiceRow | null, StorageFailure, DatabasePort>
    readonly insertInvoiceWithLines: (
        invoice: NewInvoice,
        lines: readonly NewInvoiceLine[],
        actor: BillingInvoiceActor,
        reason: string
    ) => Effect.Effect<BillingInvoiceRow, StorageFailure, DatabasePort>
    readonly updateInvoice: (
        id: string,
        patch: InvoicePatch
    ) => Effect.Effect<BillingInvoiceRow | null, StorageFailure, DatabasePort>

    readonly listLines: (
        invoiceId: string
    ) => Effect.Effect<
        readonly BillingInvoiceLineRow[],
        StorageFailure,
        DatabasePort
    >
    readonly listEvents: (
        invoiceId: string
    ) => Effect.Effect<
        readonly BillingInvoiceEventRow[],
        StorageFailure,
        DatabasePort
    >
    readonly insertEvent: (input: {
        readonly invoiceId: string
        readonly fromStatus: BillingInvoiceStatus | null
        readonly toStatus: BillingInvoiceStatus
        readonly actor: BillingInvoiceActor
        readonly reason: string | null
    }) => Effect.Effect<void, StorageFailure, DatabasePort>

    readonly listDunning: (
        invoiceId: string
    ) => Effect.Effect<
        readonly BillingDunningAttemptRow[],
        StorageFailure,
        DatabasePort
    >
    readonly nextDunningAttemptNumber: (
        invoiceId: string
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    readonly insertDunning: (
        input: NewDunningAttempt
    ) => Effect.Effect<BillingDunningAttemptRow, StorageFailure, DatabasePort>
    readonly updateDunning: (
        invoiceId: string,
        fromStatuses: readonly BillingDunningStatus[],
        patch: DunningPatch
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
}

const listInvoices: InvoiceRepositoryShape['listInvoices'] = (filter) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const where =
                filter.status === undefined
                    ? eq(billingInvoice.organizationId, currentOrganizationId())
                    : and(
                          eq(
                              billingInvoice.organizationId,
                              currentOrganizationId()
                          ),
                          eq(billingInvoice.status, filter.status)
                      )
            const [countRow] = await db
                .select({ total: sql<number>`count(*)::int` })
                .from(billingInvoice)
                .where(where)
            const rows = await db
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
    })

const findInvoice: InvoiceRepositoryShape['findInvoice'] = (id) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [row] = await db
                .select()
                .from(billingInvoice)
                .where(
                    and(
                        eq(billingInvoice.id, id),
                        eq(
                            billingInvoice.organizationId,
                            currentOrganizationId()
                        )
                    )
                )
                .limit(1)
            return row ?? null
        })
    })

const findLiveInvoiceForPeriod: InvoiceRepositoryShape['findLiveInvoiceForPeriod'] =
    (input) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .select()
                    .from(billingInvoice)
                    .where(
                        and(
                            eq(
                                billingInvoice.organizationId,
                                currentOrganizationId()
                            ),
                            eq(
                                billingInvoice.billingAccountId,
                                input.billingAccountId
                            ),
                            eq(billingInvoice.periodStart, input.periodStart),
                            eq(billingInvoice.periodEnd, input.periodEnd),
                            ne(billingInvoice.status, 'void')
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        })

const findInvoiceByProviderId: InvoiceRepositoryShape['findInvoiceByProviderId'] =
    (providerInvoiceId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .select()
                    .from(billingInvoice)
                    .where(
                        eq(billingInvoice.providerInvoiceId, providerInvoiceId)
                    )
                    .limit(1)
                return row ?? null
            })
        })

const insertInvoiceWithLines: InvoiceRepositoryShape['insertInvoiceWithLines'] =
    (invoice, lines, actor, reason) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () =>
                database.db.transaction(async (tx) => {
                    const [row] = await tx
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
                        throw new Error('insert invoice returned no row')
                    }
                    if (lines.length > 0) {
                        await tx.insert(billingInvoiceLine).values(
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
                    await tx.insert(billingInvoiceEvent).values({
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

const updateInvoice: InvoiceRepositoryShape['updateInvoice'] = (id, patch) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [row] = await db
                .update(billingInvoice)
                .set({ ...patch, updatedAt: new Date() })
                .where(eq(billingInvoice.id, id))
                .returning()
            return row ?? null
        })
    })

const listLines: InvoiceRepositoryShape['listLines'] = (invoiceId) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) =>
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

const listEvents: InvoiceRepositoryShape['listEvents'] = (invoiceId) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) =>
            db
                .select()
                .from(billingInvoiceEvent)
                .where(eq(billingInvoiceEvent.invoiceId, invoiceId))
                .orderBy(asc(billingInvoiceEvent.id))
        )
    })

const insertEvent: InvoiceRepositoryShape['insertEvent'] = (input) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        yield* storage(database, async (db) => {
            await db.insert(billingInvoiceEvent).values({
                invoiceId: input.invoiceId,
                fromStatus: input.fromStatus,
                toStatus: input.toStatus,
                actor: input.actor,
                reason: input.reason,
            })
        })
    })

const listDunning: InvoiceRepositoryShape['listDunning'] = (invoiceId) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) =>
            db
                .select()
                .from(billingDunningAttempt)
                .where(eq(billingDunningAttempt.invoiceId, invoiceId))
                .orderBy(asc(billingDunningAttempt.attemptNumber))
        )
    })

const nextDunningAttemptNumber: InvoiceRepositoryShape['nextDunningAttemptNumber'] =
    (invoiceId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [row] = await db
                    .select({
                        attemptNumber: billingDunningAttempt.attemptNumber,
                    })
                    .from(billingDunningAttempt)
                    .where(eq(billingDunningAttempt.invoiceId, invoiceId))
                    .orderBy(desc(billingDunningAttempt.attemptNumber))
                    .limit(1)
                return (row?.attemptNumber ?? 0) + 1
            })
        })

const insertDunning: InvoiceRepositoryShape['insertDunning'] = (input) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, async (db) => {
            const [inserted] = await db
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
            const [existing] = await db
                .select()
                .from(billingDunningAttempt)
                .where(
                    and(
                        eq(billingDunningAttempt.invoiceId, input.invoiceId),
                        eq(
                            billingDunningAttempt.attemptNumber,
                            input.attemptNumber
                        )
                    )
                )
                .limit(1)
            if (existing === undefined) {
                throw new Error('dunning attempt conflict returned no row')
            }
            return existing
        })
    })

const updateDunning: InvoiceRepositoryShape['updateDunning'] = (
    invoiceId,
    fromStatuses,
    patch
) =>
    Effect.gen(function* () {
        if (fromStatuses.length === 0) return
        const database = yield* DatabasePort
        yield* storage(database, async (db) => {
            await db
                .update(billingDunningAttempt)
                .set(patch)
                .where(
                    and(
                        eq(billingDunningAttempt.invoiceId, invoiceId),
                        inArray(billingDunningAttempt.status, [...fromStatuses])
                    )
                )
        })
    })

export class InvoiceRepository extends Context.Service<
    InvoiceRepository,
    InvoiceRepositoryShape
>()('bff/InvoiceRepository') {
    static readonly live = class InvoiceRepositoryImpl implements InvoiceRepositoryShape {
        listInvoices = listInvoices
        findInvoice = findInvoice
        findLiveInvoiceForPeriod = findLiveInvoiceForPeriod
        findInvoiceByProviderId = findInvoiceByProviderId
        insertInvoiceWithLines = insertInvoiceWithLines
        updateInvoice = updateInvoice
        listLines = listLines
        listEvents = listEvents
        insertEvent = insertEvent
        listDunning = listDunning
        nextDunningAttemptNumber = nextDunningAttemptNumber
        insertDunning = insertDunning
        updateDunning = updateDunning
    }
}

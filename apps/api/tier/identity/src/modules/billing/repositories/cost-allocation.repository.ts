import {
    and,
    asc,
    desc,
    eq,
    gte,
    inArray,
    ne,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    billingPlanPrice,
    type BillingPlanPriceRow,
} from '@deployer/schema/global/billing/account'
import {
    budget,
    budgetAlert,
    type BudgetAlertRow,
    type BudgetPeriod,
    type BudgetRow,
    type BudgetScope,
    costCentre,
    costCentreAssignment,
    type CostCentreAssignmentRow,
    type CostCentreRow,
    priceSheet,
    priceSheetRate,
    type PriceSheetRateRow,
    type PriceSheetRow,
    type PriceSheetStatus,
} from '@deployer/schema/global/billing/cost-allocation'
import {
    DatabasePort,
    databaseTransaction,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/**
 * The FinOps configuration store: price sheets and rates, cost centres and
 * assignments, budgets and alerts, plan prices.
 *
 * ── WHY THE ORGANIZATION IS READ HERE ───────────────────────────────────────
 * The BFF's tenant edge seeds the request's organization; this repository reads
 * it with `organizationId` and puts it in every `where`. A caller
 * cannot pass one in, so no controller can widen a read by mistake. Price
 * sheets and plan prices are installation-wide and deliberately have no tenant
 * column.
 *
 * ── WHY ACTIVATION IS A TRANSACTION ─────────────────────────────────────────
 * The partial unique index allows one active sheet per currency. Archiving the
 * previous sheet and activating the new one in one transaction is what keeps
 * that true between the two writes; two separate statements could leave a
 * window with no active sheet (or fail the second one halfway).
 */

export type PriceSheetWithRates = {
    readonly sheet: PriceSheetRow
    readonly rates: PriceSheetRateRow[]
}

export type PriceSheetListFilter = {
    readonly status?: PriceSheetStatus | undefined
    readonly currency?: string | undefined
}

export type NewPriceSheet = {
    readonly version: number
    readonly name: string
    readonly currency: string
    readonly effectiveFrom: Date
    readonly effectiveTo: Date | null
    readonly createdBy: string | null
    readonly rates: readonly {
        readonly metric: PriceSheetRateRow['metric']
        readonly unit: string
        readonly unitSize: number
        readonly priceMinor: number
    }[]
}

export type PriceSheetPatch = {
    readonly name?: string
    readonly effectiveFrom?: Date
    readonly effectiveTo?: Date | null
}

export type CostCentrePatch = {
    readonly name?: string
    readonly code?: string
    readonly description?: string | null
}

export type NewBudget = {
    readonly name: string
    readonly scope: BudgetScope
    readonly projectId: string | null
    readonly costCentreId: string | null
    readonly environment: string | null
    readonly amountMinor: number
    readonly currency: string
    readonly period: BudgetPeriod
    readonly thresholds: readonly number[]
    readonly notifyEmails: readonly string[]
    readonly enabled: boolean
}

export type BudgetPatch = {
    readonly name?: string
    readonly environment?: string | null
    readonly amountMinor?: number
    readonly currency?: string
    readonly period?: BudgetPeriod
    readonly thresholds?: readonly number[]
    readonly notifyEmails?: readonly string[]
    readonly enabled?: boolean
}

export type NewBudgetAlert = {
    readonly budgetId: string
    readonly organizationId: string
    readonly periodStart: Date
    readonly periodEnd: Date
    readonly thresholdPercent: number
    readonly observedAmountMinor: number
    readonly currency: string
}

export type RecordedBudgetAlert = {
    readonly row: BudgetAlertRow
    readonly inserted: boolean
}

export type CostAllocationRepositoryShape = {
    readonly listPriceSheets: (
        filter: PriceSheetListFilter
    ) => Effect.Effect<PriceSheetWithRates[], StorageFailure, DatabasePort>
    readonly findPriceSheet: (
        id: string
    ) => Effect.Effect<PriceSheetWithRates | null, StorageFailure, DatabasePort>
    readonly findActivePriceSheet: (
        currency: string
    ) => Effect.Effect<PriceSheetWithRates | null, StorageFailure, DatabasePort>
    readonly maxPriceSheetVersion: () => Effect.Effect<
        number,
        StorageFailure,
        DatabasePort
    >
    readonly insertPriceSheet: (
        input: NewPriceSheet
    ) => Effect.Effect<PriceSheetWithRates, StorageFailure, DatabasePort>
    readonly updatePriceSheet: (
        id: string,
        patch: PriceSheetPatch
    ) => Effect.Effect<PriceSheetWithRates | null, StorageFailure, DatabasePort>
    readonly setPriceSheetStatus: (
        id: string,
        status: PriceSheetStatus,
        effectiveTo: Date | null
    ) => Effect.Effect<PriceSheetWithRates | null, StorageFailure, DatabasePort>
    readonly activatePriceSheet: (
        id: string,
        now: Date
    ) => Effect.Effect<PriceSheetWithRates | null, StorageFailure, DatabasePort>

    readonly listCostCentres: (
        organizationId: string
    ) => Effect.Effect<readonly CostCentreRow[], StorageFailure, DatabasePort>
    readonly findCostCentre: (
        organizationId: string,
        id: string
    ) => Effect.Effect<CostCentreRow | null, StorageFailure, DatabasePort>
    readonly findCostCentreByCode: (
        organizationId: string,
        code: string
    ) => Effect.Effect<CostCentreRow | null, StorageFailure, DatabasePort>
    readonly insertCostCentre: (
        organizationId: string,
        input: {
            readonly name: string
            readonly code: string
            readonly description: string | null
        }
    ) => Effect.Effect<CostCentreRow, StorageFailure, DatabasePort>
    readonly updateCostCentre: (
        organizationId: string,
        id: string,
        patch: CostCentrePatch
    ) => Effect.Effect<CostCentreRow | null, StorageFailure, DatabasePort>
    readonly deleteCostCentre: (
        organizationId: string,
        id: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>

    readonly listAssignments: (
        organizationId: string
    ) => Effect.Effect<
        readonly CostCentreAssignmentRow[],
        StorageFailure,
        DatabasePort
    >
    readonly listAssignmentsForCentre: (
        organizationId: string,
        costCentreId: string
    ) => Effect.Effect<
        readonly CostCentreAssignmentRow[],
        StorageFailure,
        DatabasePort
    >
    readonly findAssignment: (
        organizationId: string,
        id: string
    ) => Effect.Effect<
        CostCentreAssignmentRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findAssignmentByProjectEnvironment: (
        organizationId: string,
        projectId: string,
        environment: string
    ) => Effect.Effect<
        CostCentreAssignmentRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly upsertAssignment: (
        organizationId: string,
        input: {
            readonly costCentreId: string
            readonly projectId: string
            readonly environment: string
        }
    ) => Effect.Effect<
        CostCentreAssignmentRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly deleteAssignment: (
        organizationId: string,
        id: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>

    readonly listBudgets: (
        organizationId: string
    ) => Effect.Effect<readonly BudgetRow[], StorageFailure, DatabasePort>
    readonly findBudget: (
        organizationId: string,
        id: string
    ) => Effect.Effect<BudgetRow | null, StorageFailure, DatabasePort>
    readonly findBudgetByName: (
        organizationId: string,
        name: string
    ) => Effect.Effect<BudgetRow | null, StorageFailure, DatabasePort>
    readonly insertBudget: (
        organizationId: string,
        input: NewBudget
    ) => Effect.Effect<BudgetRow, StorageFailure, DatabasePort>
    readonly updateBudget: (
        organizationId: string,
        id: string,
        patch: BudgetPatch
    ) => Effect.Effect<BudgetRow | null, StorageFailure, DatabasePort>
    readonly deleteBudget: (
        organizationId: string,
        id: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly budgetsForCostCentre: (
        organizationId: string,
        costCentreId: string
    ) => Effect.Effect<readonly BudgetRow[], StorageFailure, DatabasePort>

    readonly listAlertsForPeriod: (
        organizationId: string,
        periodStart: Date
    ) => Effect.Effect<readonly BudgetAlertRow[], StorageFailure, DatabasePort>
    readonly listAlertsSince: (
        organizationId: string,
        since: Date,
        limit: number
    ) => Effect.Effect<readonly BudgetAlertRow[], StorageFailure, DatabasePort>
    readonly recordBudgetAlert: (
        input: NewBudgetAlert
    ) => Effect.Effect<RecordedBudgetAlert, StorageFailure, DatabasePort>

    readonly listPlanPrices: () => Effect.Effect<
        readonly BillingPlanPriceRow[],
        StorageFailure,
        DatabasePort
    >
    readonly findPlanPrice: (
        planId: string,
        currency: string,
        interval: 'month' | 'year'
    ) => Effect.Effect<BillingPlanPriceRow | null, StorageFailure, DatabasePort>
    readonly upsertPlanPrice: (input: {
        readonly planId: string
        readonly currency: string
        readonly amountMinor: number
        readonly interval: 'month' | 'year'
    }) => Effect.Effect<BillingPlanPriceRow, StorageFailure, DatabasePort>
}

const listPriceSheets: CostAllocationRepositoryShape['listPriceSheets'] = (
    filter
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const conditions: SQL[] = []
                if (filter.status !== undefined) {
                    conditions.push(eq(priceSheet.status, filter.status))
                }
                if (filter.currency !== undefined) {
                    conditions.push(eq(priceSheet.currency, filter.currency))
                }
                const sheets = yield* db
                    .select()
                    .from(priceSheet)
                    .where(
                        conditions.length === 0 ? undefined : and(...conditions)
                    )
                    .orderBy(asc(priceSheet.version))
                if (sheets.length === 0) return []
                const rates = yield* db
                    .select()
                    .from(priceSheetRate)
                    .where(
                        inArray(
                            priceSheetRate.priceSheetId,
                            sheets.map((sheet) => sheet.id)
                        )
                    )
                    .orderBy(asc(priceSheetRate.metric))
                return sheets.map((sheet) => ({
                    sheet,
                    rates: rates.filter(
                        (rate) => rate.priceSheetId === sheet.id
                    ),
                }))
            })
        )
    })

const findPriceSheet: CostAllocationRepositoryShape['findPriceSheet'] = (id) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [sheet] = yield* db
                    .select()
                    .from(priceSheet)
                    .where(eq(priceSheet.id, id))
                    .limit(1)
                if (sheet === undefined) return null
                const rates = yield* db
                    .select()
                    .from(priceSheetRate)
                    .where(eq(priceSheetRate.priceSheetId, id))
                    .orderBy(asc(priceSheetRate.metric))
                return { sheet, rates }
            })
        )
    })

const findActivePriceSheet: CostAllocationRepositoryShape['findActivePriceSheet'] =
    (currency) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [sheet] = yield* db
                        .select()
                        .from(priceSheet)
                        .where(
                            and(
                                eq(priceSheet.currency, currency),
                                eq(priceSheet.status, 'active')
                            )
                        )
                        .limit(1)
                    if (sheet === undefined) return null
                    const rates = yield* db
                        .select()
                        .from(priceSheetRate)
                        .where(eq(priceSheetRate.priceSheetId, sheet.id))
                        .orderBy(asc(priceSheetRate.metric))
                    return { sheet, rates }
                })
            )
        })

const maxPriceSheetVersion: CostAllocationRepositoryShape['maxPriceSheetVersion'] =
    () =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select({ version: priceSheet.version })
                        .from(priceSheet)
                        .orderBy(desc(priceSheet.version))
                        .limit(1)
                    return row?.version ?? 0
                })
            )
        })

const insertPriceSheet: CostAllocationRepositoryShape['insertPriceSheet'] = (
    input
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* databaseTransaction(database, (tx) =>
            Effect.gen(function* () {
                const [sheet] = yield* tx
                    .insert(priceSheet)
                    .values({
                        version: input.version,
                        name: input.name,
                        currency: input.currency,
                        status: 'draft',
                        effectiveFrom: input.effectiveFrom,
                        effectiveTo: input.effectiveTo,
                        createdBy: input.createdBy,
                    })
                    .returning()
                if (sheet === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'insert price sheet returned no row'
                            ),
                        })
                    )
                }
                const rates =
                    input.rates.length === 0
                        ? []
                        : yield* tx
                              .insert(priceSheetRate)
                              .values(
                                  input.rates.map((rate) => ({
                                      priceSheetId: sheet.id,
                                      metric: rate.metric,
                                      unit: rate.unit,
                                      unitSize: rate.unitSize,
                                      priceMinor: rate.priceMinor,
                                  }))
                              )
                              .returning()
                return { sheet, rates }
            })
        )
    })

const updatePriceSheet: CostAllocationRepositoryShape['updatePriceSheet'] = (
    id,
    patch
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [sheet] = yield* db
                    .update(priceSheet)
                    .set({ ...patch, updatedAt: new Date() })
                    .where(eq(priceSheet.id, id))
                    .returning()
                if (sheet === undefined) return null
                const rates = yield* db
                    .select()
                    .from(priceSheetRate)
                    .where(eq(priceSheetRate.priceSheetId, id))
                    .orderBy(asc(priceSheetRate.metric))
                return { sheet, rates }
            })
        )
    })

const setPriceSheetStatus: CostAllocationRepositoryShape['setPriceSheetStatus'] =
    (id, status, effectiveTo) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [sheet] = yield* db
                        .update(priceSheet)
                        .set({ status, effectiveTo, updatedAt: new Date() })
                        .where(eq(priceSheet.id, id))
                        .returning()
                    if (sheet === undefined) return null
                    const rates = yield* db
                        .select()
                        .from(priceSheetRate)
                        .where(eq(priceSheetRate.priceSheetId, id))
                        .orderBy(asc(priceSheetRate.metric))
                    return { sheet, rates }
                })
            )
        })

const activatePriceSheet: CostAllocationRepositoryShape['activatePriceSheet'] =
    (id, now) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    const [target] = yield* tx
                        .select()
                        .from(priceSheet)
                        .where(eq(priceSheet.id, id))
                        .limit(1)
                    if (target === undefined) return null
                    if (target.status !== 'active') {
                        // The previous sheet of the same currency gets a closed
                        // window before the new one becomes the only active row.
                        yield* tx
                            .update(priceSheet)
                            .set({
                                status: 'archived',
                                effectiveTo: sql`coalesce(${priceSheet.effectiveTo}, ${now})`,
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(priceSheet.currency, target.currency),
                                    eq(priceSheet.status, 'active'),
                                    ne(priceSheet.id, id)
                                )
                            )
                    }
                    const [sheet] = yield* tx
                        .update(priceSheet)
                        .set({ status: 'active', updatedAt: now })
                        .where(eq(priceSheet.id, id))
                        .returning()
                    if (sheet === undefined) return null
                    const rates = yield* tx
                        .select()
                        .from(priceSheetRate)
                        .where(eq(priceSheetRate.priceSheetId, id))
                        .orderBy(asc(priceSheetRate.metric))
                    return { sheet, rates }
                })
            )
        })

const listCostCentres: CostAllocationRepositoryShape['listCostCentres'] = (
    organizationId
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            db
                .select()
                .from(costCentre)
                .where(eq(costCentre.organizationId, organizationId))
                .orderBy(asc(costCentre.name), asc(costCentre.code))
        )
    })

const findCostCentre: CostAllocationRepositoryShape['findCostCentre'] = (
    organizationId,
    id
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(costCentre)
                    .where(
                        and(
                            eq(costCentre.id, id),
                            eq(costCentre.organizationId, organizationId)
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        )
    })

const findCostCentreByCode: CostAllocationRepositoryShape['findCostCentreByCode'] =
    (organizationId, code) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(costCentre)
                        .where(
                            and(
                                eq(costCentre.code, code),
                                eq(costCentre.organizationId, organizationId)
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            )
        })

const insertCostCentre: CostAllocationRepositoryShape['insertCostCentre'] = (
    organizationId,
    input
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .insert(costCentre)
                    .values({
                        organizationId: organizationId,
                        name: input.name,
                        code: input.code,
                        description: input.description,
                    })
                    .returning()
                if (row === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'insert cost centre returned no row'
                            ),
                        })
                    )
                }
                return row
            })
        )
    })

const updateCostCentre: CostAllocationRepositoryShape['updateCostCentre'] = (
    organizationId,
    id,
    patch
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .update(costCentre)
                    .set({ ...patch, updatedAt: new Date() })
                    .where(
                        and(
                            eq(costCentre.id, id),
                            eq(costCentre.organizationId, organizationId)
                        )
                    )
                    .returning()
                return row ?? null
            })
        )
    })

const deleteCostCentre: CostAllocationRepositoryShape['deleteCostCentre'] = (
    organizationId,
    id
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .delete(costCentre)
                    .where(
                        and(
                            eq(costCentre.id, id),
                            eq(costCentre.organizationId, organizationId)
                        )
                    )
                    .returning({ id: costCentre.id })
                return rows.length > 0
            })
        )
    })

const listAssignments: CostAllocationRepositoryShape['listAssignments'] = (
    organizationId
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            db
                .select()
                .from(costCentreAssignment)
                .where(eq(costCentreAssignment.organizationId, organizationId))
                .orderBy(
                    asc(costCentreAssignment.projectId),
                    asc(costCentreAssignment.environment)
                )
        )
    })

const listAssignmentsForCentre: CostAllocationRepositoryShape['listAssignmentsForCentre'] =
    (organizationId, costCentreId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(costCentreAssignment)
                    .where(
                        and(
                            eq(
                                costCentreAssignment.organizationId,
                                organizationId
                            ),
                            eq(costCentreAssignment.costCentreId, costCentreId)
                        )
                    )
                    .orderBy(
                        asc(costCentreAssignment.projectId),
                        asc(costCentreAssignment.environment)
                    )
            )
        })

const findAssignment: CostAllocationRepositoryShape['findAssignment'] = (
    organizationId,
    id
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(costCentreAssignment)
                    .where(
                        and(
                            eq(costCentreAssignment.id, id),
                            eq(
                                costCentreAssignment.organizationId,
                                organizationId
                            )
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        )
    })

const findAssignmentByProjectEnvironment: CostAllocationRepositoryShape['findAssignmentByProjectEnvironment'] =
    (organizationId, projectId, environment) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(costCentreAssignment)
                        .where(
                            and(
                                eq(
                                    costCentreAssignment.organizationId,
                                    organizationId
                                ),
                                eq(costCentreAssignment.projectId, projectId),
                                eq(
                                    costCentreAssignment.environment,
                                    environment
                                )
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            )
        })

const upsertAssignment: CostAllocationRepositoryShape['upsertAssignment'] = (
    organizationId,
    input
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [centre] = yield* db
                    .select({ id: costCentre.id })
                    .from(costCentre)
                    .where(
                        and(
                            eq(costCentre.id, input.costCentreId),
                            eq(costCentre.organizationId, organizationId)
                        )
                    )
                    .limit(1)
                if (centre === undefined) return null
                const now = new Date()
                const [row] = yield* db
                    .insert(costCentreAssignment)
                    .values({
                        organizationId,
                        costCentreId: input.costCentreId,
                        projectId: input.projectId,
                        environment: input.environment,
                    })
                    .onConflictDoUpdate({
                        target: [
                            costCentreAssignment.organizationId,
                            costCentreAssignment.projectId,
                            costCentreAssignment.environment,
                        ],
                        set: {
                            costCentreId: input.costCentreId,
                            updatedAt: now,
                        },
                    })
                    .returning()
                return row ?? null
            })
        )
    })

const deleteAssignment: CostAllocationRepositoryShape['deleteAssignment'] = (
    organizationId,
    id
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .delete(costCentreAssignment)
                    .where(
                        and(
                            eq(costCentreAssignment.id, id),
                            eq(
                                costCentreAssignment.organizationId,
                                organizationId
                            )
                        )
                    )
                    .returning({ id: costCentreAssignment.id })
                return rows.length > 0
            })
        )
    })

const listBudgets: CostAllocationRepositoryShape['listBudgets'] = (
    organizationId
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            db
                .select()
                .from(budget)
                .where(eq(budget.organizationId, organizationId))
                .orderBy(asc(budget.name))
        )
    })

const findBudget: CostAllocationRepositoryShape['findBudget'] = (
    organizationId,
    id
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(budget)
                    .where(
                        and(
                            eq(budget.id, id),
                            eq(budget.organizationId, organizationId)
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        )
    })

const findBudgetByName: CostAllocationRepositoryShape['findBudgetByName'] = (
    organizationId,
    name
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(budget)
                    .where(
                        and(
                            eq(budget.name, name),
                            eq(budget.organizationId, organizationId)
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        )
    })

const insertBudget: CostAllocationRepositoryShape['insertBudget'] = (
    organizationId,
    input
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .insert(budget)
                    .values({
                        organizationId: organizationId,
                        name: input.name,
                        scope: input.scope,
                        projectId: input.projectId,
                        costCentreId: input.costCentreId,
                        environment: input.environment,
                        amountMinor: input.amountMinor,
                        currency: input.currency,
                        period: input.period,
                        thresholds: [...input.thresholds],
                        notifyEmails: [...input.notifyEmails],
                        enabled: input.enabled,
                    })
                    .returning()
                if (row === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error('insert budget returned no row'),
                        })
                    )
                }
                return row
            })
        )
    })

const updateBudget: CostAllocationRepositoryShape['updateBudget'] = (
    organizationId,
    id,
    patch
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const { thresholds, notifyEmails, ...rest } = patch
                const [row] = yield* db
                    .update(budget)
                    .set({
                        ...rest,
                        ...(thresholds === undefined
                            ? {}
                            : { thresholds: [...thresholds] }),
                        ...(notifyEmails === undefined
                            ? {}
                            : { notifyEmails: [...notifyEmails] }),
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(budget.id, id),
                            eq(budget.organizationId, organizationId)
                        )
                    )
                    .returning()
                return row ?? null
            })
        )
    })

const deleteBudget: CostAllocationRepositoryShape['deleteBudget'] = (
    organizationId,
    id
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .delete(budget)
                    .where(
                        and(
                            eq(budget.id, id),
                            eq(budget.organizationId, organizationId)
                        )
                    )
                    .returning({ id: budget.id })
                return rows.length > 0
            })
        )
    })

const budgetsForCostCentre: CostAllocationRepositoryShape['budgetsForCostCentre'] =
    (organizationId, costCentreId) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(budget)
                    .where(
                        and(
                            eq(budget.organizationId, organizationId),
                            eq(budget.costCentreId, costCentreId)
                        )
                    )
            )
        })

const listAlertsForPeriod: CostAllocationRepositoryShape['listAlertsForPeriod'] =
    (organizationId, periodStart) =>
        Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db
                    .select()
                    .from(budgetAlert)
                    .where(
                        and(
                            eq(budgetAlert.organizationId, organizationId),
                            eq(budgetAlert.periodStart, periodStart)
                        )
                    )
                    .orderBy(
                        asc(budgetAlert.budgetId),
                        asc(budgetAlert.thresholdPercent)
                    )
            )
        })

const listAlertsSince: CostAllocationRepositoryShape['listAlertsSince'] = (
    organizationId,
    since,
    limit
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            db
                .select()
                .from(budgetAlert)
                .where(
                    and(
                        eq(budgetAlert.organizationId, organizationId),
                        gte(budgetAlert.createdAt, since)
                    )
                )
                .orderBy(sql`${budgetAlert.createdAt} DESC`)
                .limit(limit)
        )
    })

const recordBudgetAlert: CostAllocationRepositoryShape['recordBudgetAlert'] = (
    input
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [inserted] = yield* db
                    .insert(budgetAlert)
                    .values({
                        budgetId: input.budgetId,
                        organizationId: input.organizationId,
                        periodStart: input.periodStart,
                        periodEnd: input.periodEnd,
                        thresholdPercent: input.thresholdPercent,
                        observedAmountMinor: input.observedAmountMinor,
                        currency: input.currency,
                    })
                    .onConflictDoNothing({
                        target: [
                            budgetAlert.budgetId,
                            budgetAlert.periodStart,
                            budgetAlert.thresholdPercent,
                        ],
                    })
                    .returning()
                if (inserted !== undefined)
                    return { row: inserted, inserted: true }
                const [existing] = yield* db
                    .select()
                    .from(budgetAlert)
                    .where(
                        and(
                            eq(budgetAlert.budgetId, input.budgetId),
                            eq(budgetAlert.periodStart, input.periodStart),
                            eq(
                                budgetAlert.thresholdPercent,
                                input.thresholdPercent
                            )
                        )
                    )
                    .limit(1)
                if (existing === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'budget alert conflict returned no row'
                            ),
                        })
                    )
                }
                return { row: existing, inserted: false }
            })
        )
    })

const listPlanPrices: CostAllocationRepositoryShape['listPlanPrices'] = () =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            db
                .select()
                .from(billingPlanPrice)
                .orderBy(
                    asc(billingPlanPrice.planId),
                    asc(billingPlanPrice.currency),
                    asc(billingPlanPrice.interval)
                )
        )
    })

const findPlanPrice: CostAllocationRepositoryShape['findPlanPrice'] = (
    planId,
    currency,
    interval
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(billingPlanPrice)
                    .where(
                        and(
                            eq(billingPlanPrice.planId, planId),
                            eq(billingPlanPrice.currency, currency),
                            eq(billingPlanPrice.interval, interval),
                            eq(billingPlanPrice.active, true)
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        )
    })

const upsertPlanPrice: CostAllocationRepositoryShape['upsertPlanPrice'] = (
    input
) =>
    Effect.gen(function* () {
        const database = yield* DatabasePort
        return yield* storage(database, (db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .insert(billingPlanPrice)
                    .values({
                        planId: input.planId,
                        currency: input.currency,
                        amountMinor: input.amountMinor,
                        interval: input.interval,
                        active: true,
                    })
                    .onConflictDoUpdate({
                        target: [
                            billingPlanPrice.planId,
                            billingPlanPrice.currency,
                            billingPlanPrice.interval,
                        ],
                        set: {
                            amountMinor: input.amountMinor,
                            active: true,
                            updatedAt: new Date(),
                        },
                    })
                    .returning()
                if (row === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'upsert plan price returned no row'
                            ),
                        })
                    )
                }
                return row
            })
        )
    })

/**
 * The repository tag and its one implementation.
 *
 * The shape is a value-in/Effect-out port so a service spec can provide an
 * in-memory fake and the service never touches Drizzle.
 */
export class CostAllocationRepository extends Context.Service<
    CostAllocationRepository,
    CostAllocationRepositoryShape
>()('identity/CostAllocationRepository') {
    static readonly live = class CostAllocationRepositoryImpl implements CostAllocationRepositoryShape {
        listPriceSheets = listPriceSheets
        findPriceSheet = findPriceSheet
        findActivePriceSheet = findActivePriceSheet
        maxPriceSheetVersion = maxPriceSheetVersion
        insertPriceSheet = insertPriceSheet
        updatePriceSheet = updatePriceSheet
        setPriceSheetStatus = setPriceSheetStatus
        activatePriceSheet = activatePriceSheet
        listCostCentres = listCostCentres
        findCostCentre = findCostCentre
        findCostCentreByCode = findCostCentreByCode
        insertCostCentre = insertCostCentre
        updateCostCentre = updateCostCentre
        deleteCostCentre = deleteCostCentre
        listAssignments = listAssignments
        listAssignmentsForCentre = listAssignmentsForCentre
        findAssignment = findAssignment
        findAssignmentByProjectEnvironment = findAssignmentByProjectEnvironment
        upsertAssignment = upsertAssignment
        deleteAssignment = deleteAssignment
        listBudgets = listBudgets
        findBudget = findBudget
        findBudgetByName = findBudgetByName
        insertBudget = insertBudget
        updateBudget = updateBudget
        deleteBudget = deleteBudget
        budgetsForCostCentre = budgetsForCostCentre
        listAlertsForPeriod = listAlertsForPeriod
        listAlertsSince = listAlertsSince
        recordBudgetAlert = recordBudgetAlert
        listPlanPrices = listPlanPrices
        findPlanPrice = findPlanPrice
        upsertPlanPrice = upsertPlanPrice
    }
}

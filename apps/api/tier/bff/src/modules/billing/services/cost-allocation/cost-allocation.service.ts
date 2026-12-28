import { Context, Effect } from 'effect'

import type {
    BillingBudget,
    BillingBudgetAlert,
    BillingBudgetCreateInput,
    BillingBudgetRangeQuery,
    BillingBudgetStatus,
    BillingBudgetStatusList,
    BillingBudgetUpdateInput,
    BillingCostCentre,
    BillingCostCentreAssignInput,
    BillingCostCentreCreateInput,
    BillingCostCentreList,
    BillingCostCentreUpdateInput,
    BillingCurrency,
    BillingFile,
    BillingMeta,
    BillingPlan,
    BillingPlanPrice,
    BillingPlanPriceInput,
    BillingPriceSheet,
    BillingPriceSheetCreateInput,
    BillingPriceSheetList,
    BillingPriceSheetStatus,
    BillingPriceSheetUpdateInput,
    BillingShowbackQuery,
    BillingShowbackReport,
    BillingShowbackLine,
} from '@deployer/bff-contracts/modules/billing'
import { PROJECT_PLAN_CATALOG } from '@deployer/contracts-entities'
import { projectContract } from '@deployer/project-contracts'
import {
    meteringContract as runtimeMeteringContract,
    type MeteringBucket,
} from '@deployer/runtime-contracts'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { ServiceClients } from '@deployer/shared/server'

import { attempt, newOutcomes } from '../../../settings/read-outcome'
import {
    BillingConflictError,
    BillingNotFoundError,
    BillingValidationError,
} from '../../billing.errors'
import {
    toBudget,
    toBudgetAlert,
    toCostCentre,
    toPlanPrice,
    toPriceSheet,
} from '../../billing.mapper'
import { BillingClientsPort } from '../../billing.clients.port'
import {
    budgetPeriodWindow,
    crossedThresholds,
    meteringWindowFor,
    utilizationBps,
} from '../../domain/period'
import {
    rateShowback,
    resolveCostCentre,
    type RatingCostCentre,
} from '../../domain/rating'
import { StripeProvider } from '../../providers/stripe.provider'
import { BillingAccountRepository } from '../../repositories/billing-account.repository'
import {
    CostAllocationRepository,
    type BudgetPatch,
    type PriceSheetPatch,
    type PriceSheetWithRates,
} from '../../repositories/cost-allocation.repository'

const MANUAL_PROVIDER_STATUS = {
    provider: 'manual',
    configured: true,
    reason: 'Manual billing needs no credentials; an administrator records payment after it is received.',
} as const

const DEFAULT_THRESHOLDS = [50, 80, 100] as const

const EMAIL_NOT_WIRED =
    'budget alerts are recorded rows; no email channel is wired in this BFF'

function parseDateOrNull(value: string): Date | null {
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

function normalizedThresholds(
    thresholds: readonly number[] | undefined
): number[] {
    const values = thresholds ?? [...DEFAULT_THRESHOLDS]
    return [...new Set(values)].sort((left, right) => left - right)
}

function validateThresholds(thresholds: readonly number[]): void {
    for (const threshold of thresholds) {
        if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100) {
            throw new BillingValidationError({
                reason: 'A budget threshold must be an integer between 1 and 100.',
            })
        }
    }
}

function ratingCostCentres(
    centres: readonly {
        readonly id: string
        readonly code: string
        readonly name: string
    }[],
    assignments: readonly {
        readonly costCentreId: string
        readonly projectId: string
        readonly environment: string
    }[]
): RatingCostCentre[] {
    return centres.map((centre) => ({
        id: centre.id,
        code: centre.code,
        name: centre.name,
        assignments: assignments.filter(
            (assignment) => assignment.costCentreId === centre.id
        ),
    }))
}

function bucketsForBudget(
    budget: {
        readonly scope: 'organization' | 'project' | 'cost_centre'
        readonly projectId: string | null
        readonly costCentreId: string | null
        readonly environment: string | null
    },
    buckets: readonly MeteringBucket[],
    centres: readonly RatingCostCentre[]
): MeteringBucket[] {
    return buckets.filter((bucket) => {
        if (
            budget.environment !== null &&
            budget.environment !== bucket.environment
        ) {
            return false
        }
        if (budget.scope === 'organization') return true
        if (budget.scope === 'project') {
            return bucket.projectId === budget.projectId
        }
        const centre = resolveCostCentre(
            centres,
            bucket.projectId,
            bucket.environment
        )
        return centre?.id === budget.costCentreId
    })
}

function stateOf(
    observed: number | null,
    amountMinor: number,
    thresholds: readonly number[]
): BillingBudgetStatus['state'] {
    if (observed === null) return 'not_checked'
    if (amountMinor === 0) return observed > 0 ? 'exceeded' : 'under'
    const bps = utilizationBps(observed, amountMinor)
    if (bps === null) return 'under'
    if (bps >= 10_000) return 'exceeded'
    const lowest = thresholds.length > 0 ? Math.min(...thresholds) : 100
    return bps >= lowest * 100 ? 'warning' : 'under'
}

function isPlanId(planId: string): boolean {
    return PROJECT_PLAN_CATALOG.some((plan) => plan.id === planId)
}

/** Escape one CSV cell; a comma, quote or newline is wrapped and quotes doubled. */
function csvCell(value: string | number | boolean | null): string {
    const text = value === null ? '' : String(value)
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function csvRow(values: readonly (string | number | boolean | null)[]): string {
    return values.map(csvCell).join(',')
}

/**
 * The FinOps configuration surface: price sheets, cost centres, budgets,
 * showback and plan prices.
 *
 * ── WHY THE SHOWBACK AND BUDGET PATHS SHARE THE RATING ──────────────────────
 * A budget must watch the same money a showback report shows, otherwise a
 * screen can say "under budget" beside a report that names a cost. Both paths
 * filter the caller's visible buckets, rate them with the active sheet and keep
 * `null` when a leg fails.
 *
 * ── WHY BUDGET STATUS DOES NOT USE THE QUERY RANGE ──────────────────────────
 * A budget's window is its own monthly/quarterly/annual period. The query range
 * only sizes the alert timeline; the status path reads 90 days (the metering
 * retention) and filters each budget's period out of it, because a 7-day range
 * cannot answer a quarterly period honestly.
 */
class CostAllocationServiceImpl {
    meta(): Effect.Effect<
        BillingMeta,
        StorageFailure,
        | CostAllocationRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
        | StripeProvider
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const accounts = yield* BillingAccountRepository
            const stripe = yield* StripeProvider
            const [account, sheets, planPrices] = yield* Effect.all(
                [
                    accounts.findAccount(),
                    repository.listPriceSheets({}),
                    repository.listPlanPrices(),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const currencies = new Set<string>()
            if (account !== null) currencies.add(account.currency)
            for (const sheet of sheets) currencies.add(sheet.sheet.currency)
            for (const price of planPrices) currencies.add(price.currency)
            if (currencies.size === 0) currencies.add('usd')
            const plans: BillingPlan[] = PROJECT_PLAN_CATALOG.map((plan) => ({
                id: plan.id,
                name: plan.name,
                prices: planPrices
                    .filter((price) => price.planId === plan.id && price.active)
                    .map((price) => toPlanPrice(price)),
            }))
            return {
                currency: account?.currency ?? 'usd',
                currencies: [...currencies].sort(),
                providers: [MANUAL_PROVIDER_STATUS, stripe.status()],
                plans,
            }
        })
    }

    priceSheets(filter: {
        readonly status?: BillingPriceSheetStatus
        readonly currency?: BillingCurrency
    }): Effect.Effect<
        BillingPriceSheetList,
        StorageFailure,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const sheets = yield* repository.listPriceSheets(filter)
            return {
                priceSheets: sheets.map(({ sheet, rates }) =>
                    toPriceSheet(sheet, rates)
                ),
                total: sheets.length,
            }
        })
    }

    createPriceSheet(
        input: BillingPriceSheetCreateInput
    ): Effect.Effect<
        BillingPriceSheet,
        StorageFailure | BillingValidationError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const metrics = input.rates.map((rate) => rate.metric)
            if (new Set(metrics).size !== metrics.length) {
                return yield* new BillingValidationError({
                    reason: 'A price sheet may contain at most one rate per metric.',
                })
            }
            // The server owns monotonicity: a client's version is a form hint,
            // and two concurrent creates must not pick the same number.
            const version = (yield* repository.maxPriceSheetVersion()) + 1
            const effectiveFrom =
                input.effectiveFrom === undefined
                    ? new Date()
                    : parseDateOrNull(input.effectiveFrom)
            if (effectiveFrom === null) {
                return yield* new BillingValidationError({
                    reason: 'The effective-from date is not a valid date.',
                })
            }
            const effectiveTo =
                input.effectiveTo === undefined || input.effectiveTo === null
                    ? null
                    : parseDateOrNull(input.effectiveTo)
            if (
                input.effectiveTo !== undefined &&
                input.effectiveTo !== null &&
                effectiveTo === null
            ) {
                return yield* new BillingValidationError({
                    reason: 'The effective-to date is not a valid date.',
                })
            }
            const inserted = yield* repository.insertPriceSheet({
                version,
                name: input.name,
                currency: input.currency,
                effectiveFrom,
                effectiveTo,
                createdBy: null,
                rates: input.rates,
            })
            return toPriceSheet(inserted.sheet, inserted.rates)
        })
    }

    updatePriceSheet(
        input: BillingPriceSheetUpdateInput
    ): Effect.Effect<
        BillingPriceSheet,
        | StorageFailure
        | BillingNotFoundError
        | BillingConflictError
        | BillingValidationError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const existing = yield* repository.findPriceSheet(input.id)
            if (existing === null) {
                return yield* new BillingNotFoundError({
                    entity: 'price sheet',
                    id: input.id,
                })
            }
            if (existing.sheet.status !== 'draft') {
                return yield* new BillingConflictError({
                    reason: 'Only a draft price sheet can be edited; create a new version instead.',
                })
            }
            const effectiveFrom =
                input.effectiveFrom === undefined
                    ? undefined
                    : parseDateOrNull(input.effectiveFrom)
            if (input.effectiveFrom !== undefined && effectiveFrom === null) {
                return yield* new BillingValidationError({
                    reason: 'The effective-from date is not a valid date.',
                })
            }
            const effectiveTo =
                input.effectiveTo === undefined
                    ? undefined
                    : input.effectiveTo === null
                      ? null
                      : parseDateOrNull(input.effectiveTo)
            if (
                input.effectiveTo !== undefined &&
                input.effectiveTo !== null &&
                effectiveTo === null
            ) {
                return yield* new BillingValidationError({
                    reason: 'The effective-to date is not a valid date.',
                })
            }
            const patch: PriceSheetPatch = {
                ...(input.name === undefined ? {} : { name: input.name }),
                ...(effectiveFrom === undefined || effectiveFrom === null
                    ? {}
                    : { effectiveFrom }),
                ...(input.effectiveTo === undefined
                    ? {}
                    : { effectiveTo: effectiveTo ?? null }),
            }
            const updated = yield* repository.updatePriceSheet(input.id, patch)
            if (updated === null) {
                return yield* new BillingNotFoundError({
                    entity: 'price sheet',
                    id: input.id,
                })
            }
            return toPriceSheet(updated.sheet, updated.rates)
        })
    }

    activatePriceSheet(
        id: string
    ): Effect.Effect<
        BillingPriceSheet,
        StorageFailure | BillingNotFoundError | BillingConflictError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const existing = yield* repository.findPriceSheet(id)
            if (existing === null) {
                return yield* new BillingNotFoundError({
                    entity: 'price sheet',
                    id,
                })
            }
            if (existing.sheet.status === 'archived') {
                return yield* new BillingConflictError({
                    reason: 'An archived price sheet cannot be activated; create a new version.',
                })
            }
            if (existing.sheet.status === 'active') {
                return toPriceSheet(existing.sheet, existing.rates)
            }
            const activated = yield* repository.activatePriceSheet(
                id,
                new Date()
            )
            if (activated === null) {
                return yield* new BillingNotFoundError({
                    entity: 'price sheet',
                    id,
                })
            }
            return toPriceSheet(activated.sheet, activated.rates)
        })
    }

    archivePriceSheet(
        id: string
    ): Effect.Effect<
        BillingPriceSheet,
        StorageFailure | BillingNotFoundError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const existing = yield* repository.findPriceSheet(id)
            if (existing === null) {
                return yield* new BillingNotFoundError({
                    entity: 'price sheet',
                    id,
                })
            }
            if (existing.sheet.status === 'archived') {
                return toPriceSheet(existing.sheet, existing.rates)
            }
            const archived = yield* repository.setPriceSheetStatus(
                id,
                'archived',
                existing.sheet.effectiveTo ?? new Date()
            )
            if (archived === null) {
                return yield* new BillingNotFoundError({
                    entity: 'price sheet',
                    id,
                })
            }
            return toPriceSheet(archived.sheet, archived.rates)
        })
    }

    costCentres(): Effect.Effect<
        BillingCostCentreList,
        StorageFailure,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const [centres, assignments] = yield* Effect.all(
                [
                    repository.listCostCentres(),
                    repository.listAssignments(),
                ] as const,
                { concurrency: 'unbounded' }
            )
            return {
                costCentres: centres.map((centre) =>
                    toCostCentre(
                        centre,
                        assignments.filter(
                            (assignment) =>
                                assignment.costCentreId === centre.id
                        )
                    )
                ),
                total: centres.length,
            }
        })
    }

    createCostCentre(
        input: BillingCostCentreCreateInput
    ): Effect.Effect<
        BillingCostCentre,
        StorageFailure | BillingConflictError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const existing = yield* repository.findCostCentreByCode(input.code)
            if (existing !== null) {
                return yield* new BillingConflictError({
                    reason: `A cost centre with the code '${input.code}' already exists.`,
                })
            }
            const inserted = yield* repository.insertCostCentre({
                name: input.name,
                code: input.code,
                description: input.description ?? null,
            })
            return toCostCentre(inserted, [])
        })
    }

    updateCostCentre(
        input: BillingCostCentreUpdateInput
    ): Effect.Effect<
        BillingCostCentre,
        StorageFailure | BillingNotFoundError | BillingConflictError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const existing = yield* repository.findCostCentre(input.id)
            if (existing === null) {
                return yield* new BillingNotFoundError({
                    entity: 'cost centre',
                    id: input.id,
                })
            }
            if (input.code !== undefined && input.code !== existing.code) {
                const collision = yield* repository.findCostCentreByCode(
                    input.code
                )
                if (collision !== null && collision.id !== existing.id) {
                    return yield* new BillingConflictError({
                        reason: `A cost centre with the code '${input.code}' already exists.`,
                    })
                }
            }
            const updated = yield* repository.updateCostCentre(input.id, {
                ...(input.name === undefined ? {} : { name: input.name }),
                ...(input.code === undefined ? {} : { code: input.code }),
                ...(input.description === undefined
                    ? {}
                    : { description: input.description }),
            })
            if (updated === null) {
                return yield* new BillingNotFoundError({
                    entity: 'cost centre',
                    id: input.id,
                })
            }
            const assignments = yield* repository.listAssignmentsForCentre(
                input.id
            )
            return toCostCentre(updated, assignments)
        })
    }

    removeCostCentre(
        id: string
    ): Effect.Effect<
        { readonly deleted: boolean },
        StorageFailure | BillingNotFoundError | BillingConflictError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const existing = yield* repository.findCostCentre(id)
            if (existing === null) {
                return yield* new BillingNotFoundError({
                    entity: 'cost centre',
                    id,
                })
            }
            const budgets = yield* repository.budgetsForCostCentre(id)
            if (budgets.length > 0) {
                return yield* new BillingConflictError({
                    reason: 'That cost centre is watched by a budget. Remove or reassign the budget first.',
                })
            }
            const deleted = yield* repository.deleteCostCentre(id)
            return { deleted }
        })
    }

    assignCostCentre(
        input: BillingCostCentreAssignInput
    ): Effect.Effect<
        BillingCostCentre['assignments'][number],
        StorageFailure | BillingNotFoundError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const centre = yield* repository.findCostCentre(input.costCentreId)
            if (centre === null) {
                return yield* new BillingNotFoundError({
                    entity: 'cost centre',
                    id: input.costCentreId,
                })
            }
            const environment =
                input.environment === undefined || input.environment === ''
                    ? '*'
                    : input.environment
            const assignment = yield* repository.upsertAssignment({
                costCentreId: input.costCentreId,
                projectId: input.projectId,
                environment,
            })
            if (assignment === null) {
                return yield* new BillingNotFoundError({
                    entity: 'cost centre',
                    id: input.costCentreId,
                })
            }
            return {
                id: assignment.id,
                projectId: assignment.projectId,
                environment: assignment.environment,
                createdAt: assignment.createdAt.toISOString(),
            }
        })
    }

    unassignCostCentre(
        assignmentId: string
    ): Effect.Effect<
        { readonly deleted: boolean },
        StorageFailure | BillingNotFoundError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const assignment = yield* repository.findAssignment(assignmentId)
            if (assignment === null) {
                return yield* new BillingNotFoundError({
                    entity: 'assignment',
                    id: assignmentId,
                })
            }
            const deleted = yield* repository.deleteAssignment(assignmentId)
            return { deleted }
        })
    }

    budgets(): Effect.Effect<
        { budgets: BillingBudget[]; total: number },
        StorageFailure,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const rows = yield* repository.listBudgets()
            return {
                budgets: rows.map(toBudget),
                total: rows.length,
            }
        })
    }

    createBudget(
        input: BillingBudgetCreateInput
    ): Effect.Effect<
        BillingBudget,
        | StorageFailure
        | BillingConflictError
        | BillingValidationError
        | BillingNotFoundError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            if (input.scope === 'project' && input.projectId === undefined) {
                return yield* new BillingValidationError({
                    reason: 'A project budget needs a project id.',
                })
            }
            if (
                input.scope === 'cost_centre' &&
                input.costCentreId === undefined
            ) {
                return yield* new BillingValidationError({
                    reason: 'A cost-centre budget needs a cost centre id.',
                })
            }
            if (
                input.scope === 'organization' &&
                (input.projectId !== undefined ||
                    input.costCentreId !== undefined)
            ) {
                return yield* new BillingValidationError({
                    reason: 'An organization budget cannot name a project or a cost centre.',
                })
            }
            if (input.costCentreId !== undefined) {
                const centre = yield* repository.findCostCentre(
                    input.costCentreId
                )
                if (centre === null) {
                    return yield* new BillingNotFoundError({
                        entity: 'cost centre',
                        id: input.costCentreId,
                    })
                }
            }
            const duplicate = yield* repository.findBudgetByName(input.name)
            if (duplicate !== null) {
                return yield* new BillingConflictError({
                    reason: `A budget named '${input.name}' already exists.`,
                })
            }
            const thresholds = normalizedThresholds(input.thresholds)
            validateThresholds(thresholds)
            const inserted = yield* repository.insertBudget({
                name: input.name,
                scope: input.scope,
                projectId: input.projectId ?? null,
                costCentreId: input.costCentreId ?? null,
                environment: input.environment ?? null,
                amountMinor: input.amountMinor,
                currency: input.currency,
                period: input.period,
                thresholds,
                notifyEmails: input.notifyEmails ?? [],
                enabled: true,
            })
            return toBudget(inserted)
        })
    }

    updateBudget(
        input: BillingBudgetUpdateInput
    ): Effect.Effect<
        BillingBudget,
        | StorageFailure
        | BillingNotFoundError
        | BillingConflictError
        | BillingValidationError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const existing = yield* repository.findBudget(input.id)
            if (existing === null) {
                return yield* new BillingNotFoundError({
                    entity: 'budget',
                    id: input.id,
                })
            }
            if (input.name !== undefined && input.name !== existing.name) {
                const duplicate = yield* repository.findBudgetByName(input.name)
                if (duplicate !== null && duplicate.id !== existing.id) {
                    return yield* new BillingConflictError({
                        reason: `A budget named '${input.name}' already exists.`,
                    })
                }
            }
            const thresholds =
                input.thresholds === undefined
                    ? undefined
                    : normalizedThresholds(input.thresholds)
            if (thresholds !== undefined) validateThresholds(thresholds)
            const patch: BudgetPatch = {
                ...(input.name === undefined ? {} : { name: input.name }),
                ...(input.environment === undefined
                    ? {}
                    : { environment: input.environment }),
                ...(input.amountMinor === undefined
                    ? {}
                    : { amountMinor: input.amountMinor }),
                ...(input.currency === undefined
                    ? {}
                    : { currency: input.currency }),
                ...(input.period === undefined ? {} : { period: input.period }),
                ...(thresholds === undefined ? {} : { thresholds }),
                ...(input.notifyEmails === undefined
                    ? {}
                    : { notifyEmails: input.notifyEmails }),
                ...(input.enabled === undefined
                    ? {}
                    : { enabled: input.enabled }),
            }
            const updated = yield* repository.updateBudget(input.id, patch)
            if (updated === null) {
                return yield* new BillingNotFoundError({
                    entity: 'budget',
                    id: input.id,
                })
            }
            return toBudget(updated)
        })
    }

    removeBudget(
        id: string
    ): Effect.Effect<
        { readonly deleted: boolean },
        StorageFailure | BillingNotFoundError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const existing = yield* repository.findBudget(id)
            if (existing === null) {
                return yield* new BillingNotFoundError({
                    entity: 'budget',
                    id,
                })
            }
            const deleted = yield* repository.deleteBudget(id)
            return { deleted }
        })
    }

    budgetStatuses(
        _range: BillingBudgetRangeQuery['range']
    ): Effect.Effect<
        BillingBudgetStatusList,
        StorageFailure,
        | CostAllocationRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
        | BillingClientsPort
    > {
        return Effect.gen({ self: this }, function* () {
            const evaluated = yield* this.evaluateAll(false)
            return {
                statuses: evaluated,
                generatedAt: new Date().toISOString(),
            }
        })
    }

    evaluateBudgets(
        _range: BillingBudgetRangeQuery['range']
    ): Effect.Effect<
        BillingBudgetStatusList,
        StorageFailure,
        | CostAllocationRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
        | BillingClientsPort
    > {
        return Effect.gen({ self: this }, function* () {
            const evaluated = yield* this.evaluateAll(true)
            return {
                statuses: evaluated,
                generatedAt: new Date().toISOString(),
            }
        })
    }

    budgetAlerts(
        range: BillingBudgetRangeQuery['range']
    ): Effect.Effect<
        { alerts: BillingBudgetAlert[]; total: number },
        StorageFailure,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const repository = yield* CostAllocationRepository
            const days = range === '7d' ? 7 : range === '90d' ? 90 : 30
            const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
            const rows = yield* repository.listAlertsSince(since, 500)
            return {
                alerts: rows.map(toBudgetAlert),
                total: rows.length,
            }
        })
    }

    showback(
        query: BillingShowbackQuery
    ): Effect.Effect<
        BillingShowbackReport,
        StorageFailure,
        | CostAllocationRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
        | BillingClientsPort
    > {
        return Effect.gen({ self: this }, function* () {
            return yield* this.report(query)
        })
    }

    showbackCsv(
        query: BillingShowbackQuery
    ): Effect.Effect<
        BillingFile,
        StorageFailure,
        | CostAllocationRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
        | BillingClientsPort
    > {
        return Effect.gen({ self: this }, function* () {
            const report = yield* this.report(query)
            const header = csvRow([
                'key',
                'label',
                'project_id',
                'project_name',
                'environment',
                'cost_centre_id',
                'cost_centre_code',
                'cpu_core_seconds',
                'memory_byte_seconds',
                'egress_bytes',
                'storage_byte_seconds',
                'cpu_cost_minor',
                'memory_cost_minor',
                'egress_cost_minor',
                'storage_cost_minor',
                'total_cost_minor',
                'currency',
                'sample_count',
                'not_checked',
                'reasons',
            ])
            const lines = report.lines.map((line: BillingShowbackLine) =>
                csvRow([
                    line.key,
                    line.label,
                    line.projectId,
                    line.projectName,
                    line.environment,
                    line.costCentreId,
                    line.costCentreCode,
                    line.cpuCoreSeconds,
                    line.memoryByteSeconds,
                    line.egressBytes,
                    line.storageByteSeconds,
                    line.cpuCostMinor,
                    line.memoryCostMinor,
                    line.egressCostMinor,
                    line.storageCostMinor,
                    line.totalCostMinor,
                    report.currency,
                    line.sampleCount,
                    line.notChecked,
                    line.reasons.join('; '),
                ])
            )
            const filename = `showback-${report.range}-${report.groupBy}-${report.generatedAt.slice(0, 10)}.csv`
            return {
                filename,
                mediaType: 'text/csv',
                text: [header, ...lines].join('\n'),
            }
        })
    }

    setPlanPrice(
        input: BillingPlanPriceInput
    ): Effect.Effect<
        BillingPlanPrice,
        StorageFailure | BillingValidationError,
        CostAllocationRepository | ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            if (!isPlanId(input.planId)) {
                return yield* new BillingValidationError({
                    reason: `'${input.planId}' is not a sold plan.`,
                })
            }
            const repository = yield* CostAllocationRepository
            const row = yield* repository.upsertPlanPrice(input)
            return toPlanPrice(row)
        })
    }

    /**
     * Read the metering and project legs for a range.
     *
     * A failed leg is `null` and the outcome names whether it was a refusal
     * (`denied`) or an unreachable source (`notChecked`); the caller keeps every
     * figure null rather than summing a partial read.
     */
    private loadUsage(range: BillingShowbackQuery['range']): Effect.Effect<
        {
            readonly buckets: readonly MeteringBucket[]
            readonly projects: ReadonlyMap<string, string>
            readonly notChecked: readonly string[]
            readonly denied: readonly string[]
            readonly totalSamples: number
        },
        never,
        BillingClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* BillingClientsPort
            const runtime = clients.bindEffect(
                'runtime',
                runtimeMeteringContract
            )
            const projects = clients.bindEffect('project', projectContract)
            const outcomes = newOutcomes<'metering' | 'projects'>()
            const [read, page] = yield* Effect.all(
                [
                    attempt(
                        outcomes,
                        'metering',
                        runtime.get({ query: { range } })
                    ),
                    attempt(
                        outcomes,
                        'projects',
                        projects.list({ query: { limit: 100, offset: 0 } })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const names = new Map<string, string>(
                (page?.data ?? []).map((project) => [project.id, project.name])
            )
            const buckets =
                read === null || page === null
                    ? []
                    : read.buckets.filter((bucket) =>
                          names.has(bucket.projectId)
                      )
            return {
                buckets,
                projects: names,
                notChecked: [...new Set(outcomes.notChecked)].sort(),
                denied: [...new Set(outcomes.denied)].sort(),
                totalSamples:
                    read === null || page === null ? 0 : read.sampleCount,
            }
        })
    }

    private report(
        query: BillingShowbackQuery
    ): Effect.Effect<
        BillingShowbackReport,
        StorageFailure,
        | CostAllocationRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
        | BillingClientsPort
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* CostAllocationRepository
            const accounts = yield* BillingAccountRepository
            const now = new Date()
            const generatedAt = now.toISOString()
            const periodStart = new Date(
                now.getTime() -
                    (query.range === '7d'
                        ? 7
                        : query.range === '90d'
                          ? 90
                          : 30) *
                        24 *
                        60 *
                        60 *
                        1000
            )
            const account = yield* accounts.findAccount()
            const [sheet, centres, assignments, usage] = yield* Effect.all(
                [
                    repository.findActivePriceSheet(account?.currency ?? 'usd'),
                    repository.listCostCentres(),
                    repository.listAssignments(),
                    this.loadUsage(query.range),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const currency = account?.currency ?? 'usd'
            const rated = rateShowback({
                buckets: usage.buckets,
                rates: sheet?.rates ?? [],
                hasPriceSheet: sheet !== null,
                projects: [...usage.projects].map(([id, name]) => ({
                    id,
                    name,
                })),
                costCentres: ratingCostCentres(centres, assignments),
                groupBy: query.groupBy,
            })
            const sourceFailed =
                usage.notChecked.includes('metering') ||
                usage.notChecked.includes('projects')
            const ratingReasons = sourceFailed
                ? rated.reasons.filter(
                      (reason) => reason !== 'metering:no_samples'
                  )
                : rated.reasons
            const notChecked = [
                ...new Set([...usage.notChecked, ...ratingReasons]),
            ].sort()
            const complete =
                usage.notChecked.length === 0 &&
                usage.denied.length === 0 &&
                rated.complete
            return {
                range: query.range,
                groupBy: query.groupBy,
                periodStart: periodStart.toISOString(),
                periodEnd: generatedAt,
                currency,
                priceSheet:
                    sheet === null
                        ? null
                        : toPriceSheet(sheet.sheet, sheet.rates),
                lines: rated.lines,
                totals: rated.totals,
                complete,
                notChecked,
                denied: [...usage.denied],
                generatedAt,
            }
        })
    }

    /**
     * One pass over every budget, optionally recording the thresholds crossed.
     *
     * The metering and project reads happen ONCE for all budgets: a tenant with
     * ten budgets must not fan out ten times. Alert insertion is idempotent in
     * the repository, so replaying an evaluation records nothing twice.
     */
    private evaluateAll(
        record: boolean
    ): Effect.Effect<
        BillingBudgetStatusList['statuses'],
        StorageFailure,
        | CostAllocationRepository
        | BillingAccountRepository
        | ServiceClients
        | PlatformSecret
        | BillingClientsPort
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* CostAllocationRepository
            const now = new Date()
            const [budgets, centres, assignments, usage] = yield* Effect.all(
                [
                    repository.listBudgets(),
                    repository.listCostCentres(),
                    repository.listAssignments(),
                    this.loadUsage('90d'),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const ratings = ratingCostCentres(centres, assignments)
            const sheets = new Map<string, PriceSheetWithRates | null>()
            const alertsByPeriod = new Map<string, BillingBudgetAlert[]>()

            const results: BillingBudgetStatus[] = []
            for (const row of budgets) {
                const budget = toBudget(row)
                const window = budgetPeriodWindow(budget.period, now)
                const periodKey = window.start.toISOString()
                let periodAlerts = alertsByPeriod.get(periodKey)
                if (periodAlerts === undefined) {
                    periodAlerts = (yield* repository.listAlertsForPeriod(
                        window.start
                    )).map(toBudgetAlert)
                    alertsByPeriod.set(periodKey, periodAlerts)
                }
                const existingAlerts = periodAlerts.filter(
                    (alert) => alert.budgetId === budget.id
                )
                const retained = meteringWindowFor(window.start, now)
                const reasonFor = (reason: string): BillingBudgetStatus => ({
                    budget,
                    periodStart: window.start.toISOString(),
                    periodEnd: window.end.toISOString(),
                    observedAmountMinor: null,
                    utilizationBps: null,
                    state: 'not_checked',
                    alerts: existingAlerts,
                    notChecked: true,
                    reason,
                })

                if (retained === null) {
                    results.push(reasonFor('usage_retention'))
                    continue
                }
                if (usage.notChecked.includes('metering')) {
                    results.push(reasonFor('metering'))
                    continue
                }
                if (usage.notChecked.includes('projects')) {
                    results.push(reasonFor('projects'))
                    continue
                }
                if (
                    budget.scope === 'project' &&
                    budget.projectId !== null &&
                    !usage.projects.has(budget.projectId)
                ) {
                    results.push(reasonFor('project_visibility'))
                    continue
                }

                let sheet = sheets.get(budget.currency)
                if (sheet === undefined) {
                    sheet = yield* repository.findActivePriceSheet(
                        budget.currency
                    )
                    sheets.set(budget.currency, sheet)
                }
                if (sheet === null) {
                    results.push(reasonFor('price_sheet'))
                    continue
                }

                const scoped = bucketsForBudget(
                    budget,
                    usage.buckets.filter(
                        (bucket) =>
                            new Date(bucket.bucketStart) >= window.start &&
                            new Date(bucket.bucketStart) < window.end
                    ),
                    ratings
                )
                let observed: number | null
                let ratingReason: string | null = null
                if (scoped.length === 0) {
                    // An answered read with no bucket for this subject is zero
                    // spend, not a failed read; a read with no samples at all
                    // is still unknown.
                    observed = usage.totalSamples > 0 ? 0 : null
                    if (observed === null) ratingReason = 'metering:no_samples'
                } else {
                    const rated = rateShowback({
                        buckets: scoped,
                        rates: sheet.rates,
                        hasPriceSheet: true,
                        projects: [...usage.projects].map(([id, name]) => ({
                            id,
                            name,
                        })),
                        costCentres: ratings,
                        groupBy: 'project',
                    })
                    observed = rated.totals.totalCostMinor
                    const reasons = rated.reasons.filter(
                        (reason) => reason !== 'storage:not_integrated'
                    )
                    if (observed === null) {
                        ratingReason =
                            reasons.length === 0 ? 'rating' : reasons.join(', ')
                    }
                }

                const utilization = utilizationBps(observed, budget.amountMinor)
                const state = stateOf(
                    observed,
                    budget.amountMinor,
                    budget.thresholds
                )
                let alerts = existingAlerts
                let crossed: readonly number[] = []

                if (observed !== null) {
                    const crossedNow = crossedThresholds(
                        observed,
                        budget.amountMinor,
                        budget.thresholds
                    )
                    crossed = crossedNow
                    if (record && budget.enabled) {
                        const seen = new Set(
                            existingAlerts.map((alert) => alert.id)
                        )
                        for (const threshold of crossedNow) {
                            const recorded =
                                yield* repository.recordBudgetAlert({
                                    budgetId: budget.id,
                                    organizationId: row.organizationId,
                                    periodStart: window.start,
                                    periodEnd: window.end,
                                    thresholdPercent: threshold,
                                    observedAmountMinor: observed,
                                    currency: budget.currency,
                                })
                            if (!seen.has(recorded.row.id)) {
                                seen.add(recorded.row.id)
                                const mapped = toBudgetAlert(recorded.row)
                                alerts = [...alerts, mapped]
                                periodAlerts.push(mapped)
                            }
                        }
                    }
                }

                const alertReason = crossed.length > 0 ? EMAIL_NOT_WIRED : null
                results.push({
                    budget,
                    periodStart: window.start.toISOString(),
                    periodEnd: window.end.toISOString(),
                    observedAmountMinor: observed,
                    utilizationBps: utilization,
                    state,
                    alerts,
                    notChecked: state === 'not_checked',
                    reason: ratingReason ?? alertReason,
                })
            }
            return results
        })
    }
}

export type CostAllocationServiceShape = CostAllocationServiceImpl

export class CostAllocationService extends Context.Service<
    CostAllocationService,
    CostAllocationServiceShape
>()('bff/CostAllocationService') {
    static readonly live = CostAllocationServiceImpl
}

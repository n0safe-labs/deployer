import { Context, Effect } from 'effect'

import type {
    IdentityBillingPlanPriceRow,
    IdentityBudgetAlertRow,
    IdentityBudgetRow,
    IdentityCostCentreAssignmentRow,
    IdentityCostCentreRow,
    IdentityPriceSheetRateRow,
    IdentityPriceSheetRow,
} from '@deployer/identity-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import type { ServiceClients } from '@deployer/shared/server'

import { callIdentityInternal } from '../../platform-audit/repositories/platform-internal.client'

export type PriceSheetRow = IdentityPriceSheetRow
export type PriceSheetRateRow = IdentityPriceSheetRateRow
export type CostCentreRow = IdentityCostCentreRow
export type CostCentreAssignmentRow = IdentityCostCentreAssignmentRow
export type BudgetRow = IdentityBudgetRow
export type BudgetAlertRow = IdentityBudgetAlertRow
export type BillingPlanPriceRow = IdentityBillingPlanPriceRow
export type PriceSheetStatus = PriceSheetRow['status']
export type BillingMetric = PriceSheetRateRow['metric']
export type BudgetScope = BudgetRow['scope']
export type BudgetPeriod = BudgetRow['period']
export type BudgetAlertStatus = BudgetAlertRow['status']

export type PriceSheetWithRates = {
    readonly sheet: PriceSheetRow
    readonly rates: readonly PriceSheetRateRow[]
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
    ) => Effect.Effect<
        readonly PriceSheetWithRates[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findPriceSheet: (
        id: string
    ) => Effect.Effect<
        PriceSheetWithRates | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findActivePriceSheet: (
        currency: string
    ) => Effect.Effect<
        PriceSheetWithRates | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly maxPriceSheetVersion: () => Effect.Effect<
        number,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertPriceSheet: (
        input: NewPriceSheet
    ) => Effect.Effect<
        PriceSheetWithRates,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updatePriceSheet: (
        id: string,
        patch: PriceSheetPatch
    ) => Effect.Effect<
        PriceSheetWithRates | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly setPriceSheetStatus: (
        id: string,
        status: PriceSheetStatus,
        effectiveTo: Date | null
    ) => Effect.Effect<
        PriceSheetWithRates | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly activatePriceSheet: (
        id: string,
        now: Date
    ) => Effect.Effect<
        PriceSheetWithRates | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listCostCentres: () => Effect.Effect<
        readonly CostCentreRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findCostCentre: (
        id: string
    ) => Effect.Effect<
        CostCentreRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findCostCentreByCode: (
        code: string
    ) => Effect.Effect<
        CostCentreRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertCostCentre: (input: {
        readonly name: string
        readonly code: string
        readonly description: string | null
    }) => Effect.Effect<
        CostCentreRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateCostCentre: (
        id: string,
        patch: CostCentrePatch
    ) => Effect.Effect<
        CostCentreRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly deleteCostCentre: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure, ServiceClients | PlatformSecret>
    readonly listAssignments: () => Effect.Effect<
        readonly CostCentreAssignmentRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listAssignmentsForCentre: (
        costCentreId: string
    ) => Effect.Effect<
        readonly CostCentreAssignmentRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findAssignment: (
        id: string
    ) => Effect.Effect<
        CostCentreAssignmentRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findAssignmentByProjectEnvironment: (
        projectId: string,
        environment: string
    ) => Effect.Effect<
        CostCentreAssignmentRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly upsertAssignment: (input: {
        readonly costCentreId: string
        readonly projectId: string
        readonly environment: string
    }) => Effect.Effect<
        CostCentreAssignmentRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly deleteAssignment: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure, ServiceClients | PlatformSecret>
    readonly listBudgets: () => Effect.Effect<
        readonly BudgetRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findBudget: (
        id: string
    ) => Effect.Effect<
        BudgetRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findBudgetByName: (
        name: string
    ) => Effect.Effect<
        BudgetRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly insertBudget: (
        input: NewBudget
    ) => Effect.Effect<
        BudgetRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateBudget: (
        id: string,
        patch: BudgetPatch
    ) => Effect.Effect<
        BudgetRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly deleteBudget: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure, ServiceClients | PlatformSecret>
    readonly budgetsForCostCentre: (
        costCentreId: string
    ) => Effect.Effect<
        readonly BudgetRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listAlertsForPeriod: (
        periodStart: Date
    ) => Effect.Effect<
        readonly BudgetAlertRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listAlertsSince: (
        since: Date,
        limit: number
    ) => Effect.Effect<
        readonly BudgetAlertRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly recordBudgetAlert: (
        input: NewBudgetAlert
    ) => Effect.Effect<
        RecordedBudgetAlert,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listPlanPrices: () => Effect.Effect<
        readonly BillingPlanPriceRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findPlanPrice: (
        planId: string,
        currency: string,
        interval: 'month' | 'year'
    ) => Effect.Effect<
        BillingPlanPriceRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly upsertPlanPrice: (input: {
        readonly planId: string
        readonly currency: string
        readonly amountMinor: number
        readonly interval: 'month' | 'year'
    }) => Effect.Effect<
        BillingPlanPriceRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
}

const priceSheetPatchInput = (patch: PriceSheetPatch) => ({
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.effectiveFrom === undefined
        ? {}
        : { effectiveFrom: patch.effectiveFrom }),
    ...(patch.effectiveTo === undefined
        ? {}
        : { effectiveTo: patch.effectiveTo }),
})

const costCentrePatchInput = (patch: CostCentrePatch) => ({
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.code === undefined ? {} : { code: patch.code }),
    ...(patch.description === undefined
        ? {}
        : { description: patch.description }),
})

const budgetPatchInput = (patch: BudgetPatch) => ({
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.environment === undefined
        ? {}
        : { environment: patch.environment }),
    ...(patch.amountMinor === undefined
        ? {}
        : { amountMinor: patch.amountMinor }),
    ...(patch.currency === undefined ? {} : { currency: patch.currency }),
    ...(patch.period === undefined ? {} : { period: patch.period }),
    ...(patch.thresholds === undefined
        ? {}
        : { thresholds: [...patch.thresholds] }),
    ...(patch.notifyEmails === undefined
        ? {}
        : { notifyEmails: [...patch.notifyEmails] }),
    ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
})

/** FinOps store adapter over identity's peer-only internal contract. */
export class CostAllocationRepository extends Context.Service<
    CostAllocationRepository,
    CostAllocationRepositoryShape
>()('bff/CostAllocationRepository') {
    static readonly live = class CostAllocationRepositoryImpl implements CostAllocationRepositoryShape {
        listPriceSheets(
            filter: PriceSheetListFilter
        ): ReturnType<CostAllocationRepositoryShape['listPriceSheets']> {
            return callIdentityInternal((client) =>
                client
                    .listPriceSheets({
                        filter: {
                            status: filter.status ?? null,
                            currency: filter.currency ?? null,
                        },
                    })
                    .pipe(Effect.map((result) => result.sheets))
            )
        }

        findPriceSheet(
            id: string
        ): ReturnType<CostAllocationRepositoryShape['findPriceSheet']> {
            return callIdentityInternal((client) =>
                client.findPriceSheet({ id })
            )
        }

        findActivePriceSheet(
            currency: string
        ): ReturnType<CostAllocationRepositoryShape['findActivePriceSheet']> {
            return callIdentityInternal((client) =>
                client.findActivePriceSheet({ currency })
            )
        }

        maxPriceSheetVersion(): ReturnType<
            CostAllocationRepositoryShape['maxPriceSheetVersion']
        > {
            return callIdentityInternal((client) =>
                client
                    .maxPriceSheetVersion({})
                    .pipe(Effect.map((result) => result.version))
            )
        }

        insertPriceSheet(
            input: NewPriceSheet
        ): ReturnType<CostAllocationRepositoryShape['insertPriceSheet']> {
            return callIdentityInternal((client) =>
                client.insertPriceSheet({
                    ...input,
                    rates: input.rates.map((rate) => ({ ...rate })),
                })
            )
        }

        updatePriceSheet(
            id: string,
            patch: PriceSheetPatch
        ): ReturnType<CostAllocationRepositoryShape['updatePriceSheet']> {
            return callIdentityInternal((client) =>
                client.updatePriceSheet({
                    id,
                    patch: priceSheetPatchInput(patch),
                })
            )
        }

        setPriceSheetStatus(
            id: string,
            status: PriceSheetStatus,
            effectiveTo: Date | null
        ): ReturnType<CostAllocationRepositoryShape['setPriceSheetStatus']> {
            return callIdentityInternal((client) =>
                client.setPriceSheetStatus({ id, status, effectiveTo })
            )
        }

        activatePriceSheet(
            id: string,
            now: Date
        ): ReturnType<CostAllocationRepositoryShape['activatePriceSheet']> {
            return callIdentityInternal((client) =>
                client.activatePriceSheet({ id, at: now })
            )
        }

        listCostCentres(): ReturnType<
            CostAllocationRepositoryShape['listCostCentres']
        > {
            return callIdentityInternal((client) =>
                client
                    .listCostCentres({
                        organizationId: currentOrganizationId(),
                    })
                    .pipe(Effect.map((result) => result.rows))
            )
        }

        findCostCentre(
            id: string
        ): ReturnType<CostAllocationRepositoryShape['findCostCentre']> {
            return callIdentityInternal((client) =>
                client.findCostCentre({
                    organizationId: currentOrganizationId(),
                    id,
                })
            )
        }

        findCostCentreByCode(
            code: string
        ): ReturnType<CostAllocationRepositoryShape['findCostCentreByCode']> {
            return callIdentityInternal((client) =>
                client.findCostCentreByCode({
                    organizationId: currentOrganizationId(),
                    code,
                })
            )
        }

        insertCostCentre(
            input: Parameters<
                CostAllocationRepositoryShape['insertCostCentre']
            >[0]
        ): ReturnType<CostAllocationRepositoryShape['insertCostCentre']> {
            return callIdentityInternal((client) =>
                client.insertCostCentre({
                    organizationId: currentOrganizationId(),
                    input: { ...input },
                })
            )
        }

        updateCostCentre(
            id: string,
            patch: CostCentrePatch
        ): ReturnType<CostAllocationRepositoryShape['updateCostCentre']> {
            return callIdentityInternal((client) =>
                client.updateCostCentre({
                    organizationId: currentOrganizationId(),
                    id,
                    patch: costCentrePatchInput(patch),
                })
            )
        }

        deleteCostCentre(
            id: string
        ): ReturnType<CostAllocationRepositoryShape['deleteCostCentre']> {
            return callIdentityInternal((client) =>
                client
                    .deleteCostCentre({
                        organizationId: currentOrganizationId(),
                        id,
                    })
                    .pipe(Effect.map((result) => result.deleted))
            )
        }

        listAssignments(): ReturnType<
            CostAllocationRepositoryShape['listAssignments']
        > {
            return callIdentityInternal((client) =>
                client
                    .listCostCentreAssignments({
                        organizationId: currentOrganizationId(),
                    })
                    .pipe(Effect.map((result) => result.rows))
            )
        }

        listAssignmentsForCentre(
            costCentreId: string
        ): ReturnType<
            CostAllocationRepositoryShape['listAssignmentsForCentre']
        > {
            return callIdentityInternal((client) =>
                client
                    .listCostCentreAssignmentsForCentre({
                        organizationId: currentOrganizationId(),
                        costCentreId,
                    })
                    .pipe(Effect.map((result) => result.rows))
            )
        }

        findAssignment(
            id: string
        ): ReturnType<CostAllocationRepositoryShape['findAssignment']> {
            return callIdentityInternal((client) =>
                client.findCostCentreAssignment({
                    organizationId: currentOrganizationId(),
                    id,
                })
            )
        }

        findAssignmentByProjectEnvironment(
            projectId: string,
            environment: string
        ): ReturnType<
            CostAllocationRepositoryShape['findAssignmentByProjectEnvironment']
        > {
            return callIdentityInternal((client) =>
                client.findCostCentreAssignmentByProjectEnvironment({
                    organizationId: currentOrganizationId(),
                    projectId,
                    environment,
                })
            )
        }

        upsertAssignment(
            input: Parameters<
                CostAllocationRepositoryShape['upsertAssignment']
            >[0]
        ): ReturnType<CostAllocationRepositoryShape['upsertAssignment']> {
            return callIdentityInternal((client) =>
                client.upsertCostCentreAssignment({
                    organizationId: currentOrganizationId(),
                    input: { ...input },
                })
            )
        }

        deleteAssignment(
            id: string
        ): ReturnType<CostAllocationRepositoryShape['deleteAssignment']> {
            return callIdentityInternal((client) =>
                client
                    .deleteCostCentreAssignment({
                        organizationId: currentOrganizationId(),
                        id,
                    })
                    .pipe(Effect.map((result) => result.deleted))
            )
        }

        listBudgets(): ReturnType<
            CostAllocationRepositoryShape['listBudgets']
        > {
            return callIdentityInternal((client) =>
                client
                    .listBudgets({ organizationId: currentOrganizationId() })
                    .pipe(Effect.map((result) => result.rows))
            )
        }

        findBudget(
            id: string
        ): ReturnType<CostAllocationRepositoryShape['findBudget']> {
            return callIdentityInternal((client) =>
                client.findBudget({
                    organizationId: currentOrganizationId(),
                    id,
                })
            )
        }

        findBudgetByName(
            name: string
        ): ReturnType<CostAllocationRepositoryShape['findBudgetByName']> {
            return callIdentityInternal((client) =>
                client.findBudgetByName({
                    organizationId: currentOrganizationId(),
                    name,
                })
            )
        }

        insertBudget(
            input: NewBudget
        ): ReturnType<CostAllocationRepositoryShape['insertBudget']> {
            return callIdentityInternal((client) =>
                client.insertBudget({
                    organizationId: currentOrganizationId(),
                    input: {
                        ...input,
                        thresholds: [...input.thresholds],
                        notifyEmails: [...input.notifyEmails],
                    },
                })
            )
        }

        updateBudget(
            id: string,
            patch: BudgetPatch
        ): ReturnType<CostAllocationRepositoryShape['updateBudget']> {
            return callIdentityInternal((client) =>
                client.updateBudget({
                    organizationId: currentOrganizationId(),
                    id,
                    patch: budgetPatchInput(patch),
                })
            )
        }

        deleteBudget(
            id: string
        ): ReturnType<CostAllocationRepositoryShape['deleteBudget']> {
            return callIdentityInternal((client) =>
                client
                    .deleteBudget({
                        organizationId: currentOrganizationId(),
                        id,
                    })
                    .pipe(Effect.map((result) => result.deleted))
            )
        }

        budgetsForCostCentre(
            costCentreId: string
        ): ReturnType<CostAllocationRepositoryShape['budgetsForCostCentre']> {
            return callIdentityInternal((client) =>
                client
                    .listBudgetsForCostCentre({
                        organizationId: currentOrganizationId(),
                        costCentreId,
                    })
                    .pipe(Effect.map((result) => result.rows))
            )
        }

        listAlertsForPeriod(
            periodStart: Date
        ): ReturnType<CostAllocationRepositoryShape['listAlertsForPeriod']> {
            return callIdentityInternal((client) =>
                client
                    .listBudgetAlertsForPeriod({
                        organizationId: currentOrganizationId(),
                        periodStart,
                    })
                    .pipe(Effect.map((result) => result.rows))
            )
        }

        listAlertsSince(
            since: Date,
            limit: number
        ): ReturnType<CostAllocationRepositoryShape['listAlertsSince']> {
            return callIdentityInternal((client) =>
                client
                    .listBudgetAlertsSince({
                        organizationId: currentOrganizationId(),
                        since,
                        limit,
                    })
                    .pipe(Effect.map((result) => result.rows))
            )
        }

        recordBudgetAlert(
            input: NewBudgetAlert
        ): ReturnType<CostAllocationRepositoryShape['recordBudgetAlert']> {
            return callIdentityInternal((client) =>
                client.recordBudgetAlert({ ...input })
            )
        }

        listPlanPrices(): ReturnType<
            CostAllocationRepositoryShape['listPlanPrices']
        > {
            return callIdentityInternal((client) =>
                client
                    .listBillingPlanPrices({})
                    .pipe(Effect.map((result) => result.rows))
            )
        }

        findPlanPrice(
            planId: string,
            currency: string,
            interval: 'month' | 'year'
        ): ReturnType<CostAllocationRepositoryShape['findPlanPrice']> {
            return callIdentityInternal((client) =>
                client.findBillingPlanPrice({ planId, currency, interval })
            )
        }

        upsertPlanPrice(
            input: Parameters<
                CostAllocationRepositoryShape['upsertPlanPrice']
            >[0]
        ): ReturnType<CostAllocationRepositoryShape['upsertPlanPrice']> {
            return callIdentityInternal((client) =>
                client.upsertBillingPlanPrice({ ...input })
            )
        }
    }
}

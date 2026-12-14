import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { BillingClientsPort } from '../../billing.clients.port'
import { StripeProvider } from '../../providers/stripe.provider'
import { BillingAccountRepository } from '../../repositories/billing-account.repository'
import { CostAllocationRepository } from '../../repositories/cost-allocation.repository'
import {
    accountRow,
    assignmentRow,
    budgetAlertRow,
    budgetRow,
    costCentreRow,
    fakeAccounts,
    fakeClients,
    fakeCostAllocation,
    fakeStripe,
    meteringBucket,
    meteringRead,
    priceSheetRow,
    rateRow,
} from '../../testing/billing.fakes'

import { CostAllocationService } from './cost-allocation.service'

function makeService(
    options: {
        readonly runtime?: unknown
        readonly runtimeError?: unknown
        readonly projects?: unknown
        readonly projectError?: unknown
        readonly sheet?: unknown
        readonly budgets?: readonly unknown[]
        readonly budgetAlerts?: () => Effect.Effect<
            readonly ReturnType<typeof budgetAlertRow>[]
        >
        readonly recordBudgetAlert?: (input: {
            readonly thresholdPercent: number
            readonly periodStart: Date
            readonly periodEnd: Date
            readonly observedAmountMinor: number
            readonly currency: string
        }) => Effect.Effect<{
            readonly row: ReturnType<typeof budgetAlertRow>
            readonly inserted: boolean
        }>
        readonly centres?: readonly ReturnType<typeof costCentreRow>[]
        readonly assignments?: readonly ReturnType<typeof assignmentRow>[]
    } = {}
) {
    const costs = fakeCostAllocation({
        findActivePriceSheet: () => Effect.succeed(options.sheet as never),
        listPriceSheets: () => Effect.succeed([]),
        listPlanPrices: () => Effect.succeed([]),
        listCostCentres: () =>
            Effect.succeed(options.centres ?? [costCentreRow()]),
        listAssignments: () =>
            Effect.succeed(options.assignments ?? [assignmentRow()]),
        listBudgets: () => Effect.succeed((options.budgets ?? []) as never),
        listAlertsForPeriod: () =>
            options.budgetAlerts === undefined
                ? Effect.succeed([])
                : options.budgetAlerts(),
        recordBudgetAlert: (input) =>
            options.recordBudgetAlert === undefined
                ? Effect.die(new Error('recordBudgetAlert not stubbed'))
                : options.recordBudgetAlert(input),
        maxPriceSheetVersion: () => Effect.succeed(0),
        insertPriceSheet: () =>
            Effect.succeed({
                sheet: priceSheetRow({ status: 'draft', version: 1 }),
                rates: [rateRow()],
            }),
    })
    const accounts = fakeAccounts({
        findAccount: () => Effect.succeed(accountRow()),
    })
    const clients = fakeClients(options)
    const stripe = fakeStripe()
    const service = new CostAllocationService.live()
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(CostAllocationRepository, costs),
                Effect.provideService(BillingAccountRepository, accounts),
                Effect.provideService(BillingClientsPort, clients as never),
                Effect.provideService(StripeProvider, stripe),
                Effect.provideService(DatabasePort, {} as never)
            ) as Effect.Effect<A, E>
        )
    return { service, run, costs, accounts, clients }
}

describe('CostAllocationService.showback', () => {
    it('names the metering leg and keeps every figure null when it fails', async () => {
        const { service, run } = makeService({
            runtimeError: new Error('runtime down'),
            sheet: { sheet: priceSheetRow(), rates: [rateRow()] },
        })

        const report = await run(
            service.showback({ range: '30d', groupBy: 'project' })
        )

        expect(report.lines).toEqual([])
        expect(report.totals.totalCostMinor).toBeNull()
        expect(report.notChecked).toContain('metering')
        expect(report.complete).toBe(false)
    })

    it('names the project leg when the project list fails', async () => {
        const { service, run } = makeService({
            runtime: meteringRead({
                buckets: [meteringBucket()],
                sampleCount: 60,
            }),
            projectError: new Error('project down'),
            sheet: { sheet: priceSheetRow(), rates: [rateRow()] },
        })

        const report = await run(
            service.showback({ range: '30d', groupBy: 'project' })
        )

        expect(report.lines).toEqual([])
        expect(report.notChecked).toContain('projects')
        expect(report.complete).toBe(false)
    })

    it('does not draw a healthy zero when the runtime reports no samples', async () => {
        const { service, run } = makeService({
            runtime: meteringRead({ buckets: [], sampleCount: 0 }),
            sheet: { sheet: priceSheetRow(), rates: [rateRow()] },
        })

        const report = await run(
            service.showback({ range: '30d', groupBy: 'project' })
        )

        expect(report.lines).toEqual([])
        expect(report.totals).toEqual({
            cpuCostMinor: null,
            memoryCostMinor: null,
            egressCostMinor: null,
            storageCostMinor: null,
            totalCostMinor: null,
        })
        expect(report.notChecked).toContain('metering:no_samples')
    })
})

describe('CostAllocationService budgets', () => {
    it('marks a budget not_checked when metering does not answer', async () => {
        const { service, run } = makeService({
            runtimeError: new Error('runtime down'),
            budgets: [budgetRow()],
        })

        const result = await run(service.budgetStatuses('30d'))

        expect(result.statuses[0]).toMatchObject({
            state: 'not_checked',
            observedAmountMinor: null,
            utilizationBps: null,
            notChecked: true,
            reason: 'metering',
        })
    })

    it('marks an annual budget not_checked when its period predates retention', async () => {
        const { service, run } = makeService({
            budgets: [
                budgetRow({
                    name: 'Annual',
                    period: 'annual',
                    thresholds: [100],
                }),
            ],
            runtime: meteringRead({
                buckets: [meteringBucket()],
                sampleCount: 60,
            }),
            sheet: { sheet: priceSheetRow(), rates: [rateRow()] },
        })

        const result = await run(service.budgetStatuses('90d'))

        expect(result.statuses[0]).toMatchObject({
            state: 'not_checked',
            observedAmountMinor: null,
            reason: 'usage_retention',
        })
    })

    it('records each crossed threshold once across repeated evaluations', async () => {
        const stored: ReturnType<typeof budgetAlertRow>[] = []
        let inserted = 0
        const { service, run } = makeService({
            budgets: [
                budgetRow({
                    amountMinor: 1000,
                    thresholds: [50, 100],
                    currency: 'usd',
                }),
            ],
            runtime: meteringRead({
                buckets: [meteringBucket()],
                sampleCount: 60,
            }),
            sheet: {
                sheet: priceSheetRow({ currency: 'usd' }),
                rates: [
                    rateRow({ priceMinor: 1000, unitSize: 3600 }),
                    rateRow({
                        id: 'rate-2',
                        metric: 'memory_byte_seconds',
                        unit: 'GiB-hour',
                        unitSize: 1024 ** 3 * 3600,
                        priceMinor: 100,
                    }),
                    rateRow({
                        id: 'rate-3',
                        metric: 'egress_bytes',
                        unit: 'GB',
                        unitSize: 1_000_000_000,
                        priceMinor: 90,
                    }),
                ],
            },
            budgetAlerts: () =>
                Effect.succeed(
                    [...stored].sort(
                        (left, right) =>
                            left.thresholdPercent - right.thresholdPercent
                    )
                ),
            recordBudgetAlert: (input) =>
                Effect.sync(() => {
                    const existing = stored.find(
                        (row) =>
                            row.periodStart.getTime() ===
                                input.periodStart.getTime() &&
                            row.thresholdPercent === input.thresholdPercent
                    )
                    if (existing !== undefined) {
                        return { row: existing, inserted: false }
                    }
                    inserted += 1
                    const row = budgetAlertRow({
                        id: `alert-${String(inserted)}`,
                        periodStart: input.periodStart,
                        periodEnd: input.periodEnd,
                        thresholdPercent: input.thresholdPercent,
                        observedAmountMinor: input.observedAmountMinor,
                        currency: input.currency,
                    })
                    stored.push(row)
                    return { row, inserted: true }
                }),
        })

        const first = await run(service.evaluateBudgets('30d'))
        const second = await run(service.evaluateBudgets('30d'))

        expect(first.statuses[0]?.state).toBe('exceeded')
        expect(first.statuses[0]?.observedAmountMinor).toBe(1000)
        expect(first.statuses[0]?.alerts).toHaveLength(2)
        expect(first.statuses[0]?.reason).toContain('no email channel')
        expect(second.statuses[0]?.alerts).toHaveLength(2)
        expect(stored).toHaveLength(2)
        expect(inserted).toBe(2)
    })
})

describe('CostAllocationService price sheets', () => {
    it('assigns the next version instead of trusting the form hint', async () => {
        const { service, run } = makeService()

        const sheet = await run(
            service.createPriceSheet({
                version: 1,
                name: 'Standard',
                currency: 'usd',
                rates: [
                    {
                        metric: 'cpu_core_seconds',
                        unit: 'core-hour',
                        unitSize: 3600,
                        priceMinor: 500,
                    },
                ],
            })
        )

        expect(sheet.version).toBe(1)
        expect(sheet.status).toBe('draft')
    })
})

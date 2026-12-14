import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { billingContract } from '@deployer/bff-contracts/modules/billing'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { CostAllocationService } from '../services/cost-allocation/cost-allocation.service'

const BILLING_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the billing module owns these rows; identity decides platform roles and the BFF enforces the tenant'

/**
 * FinOps configuration: price sheets, cost centres, budgets, showback and plan
 * prices.
 *
 * Every procedure carries the same operator gate. Price sheets price every
 * tenant's usage and a plan price is what a checkout charges, so read access is
 * as sensitive as write access here.
 */
@Controller()
export class CostAllocationController {
    @Implement(billingContract.meta.get)
    meta() {
        return procedure(billingContract.meta.get)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const billing = yield* CostAllocationService
                return yield* billing.meta()
            })
    }

    @Implement(billingContract.priceSheets.list)
    priceSheets() {
        return procedure(billingContract.priceSheets.list)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.priceSheets(input.query ?? {})
            })
    }

    @Implement(billingContract.priceSheets.create)
    createPriceSheet() {
        return procedure(billingContract.priceSheets.create)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.createPriceSheet(input)
            })
    }

    @Implement(billingContract.priceSheets.update)
    updatePriceSheet() {
        return procedure(billingContract.priceSheets.update)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.updatePriceSheet(input)
            })
    }

    @Implement(billingContract.priceSheets.activate)
    activatePriceSheet() {
        return procedure(billingContract.priceSheets.activate)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.activatePriceSheet(input.id)
            })
    }

    @Implement(billingContract.priceSheets.archive)
    archivePriceSheet() {
        return procedure(billingContract.priceSheets.archive)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.archivePriceSheet(input.id)
            })
    }

    @Implement(billingContract.costCentres.list)
    costCentres() {
        return procedure(billingContract.costCentres.list)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const billing = yield* CostAllocationService
                return yield* billing.costCentres()
            })
    }

    @Implement(billingContract.costCentres.create)
    createCostCentre() {
        return procedure(billingContract.costCentres.create)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.createCostCentre(input)
            })
    }

    @Implement(billingContract.costCentres.update)
    updateCostCentre() {
        return procedure(billingContract.costCentres.update)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.updateCostCentre(input)
            })
    }

    @Implement(billingContract.costCentres.remove)
    removeCostCentre() {
        return procedure(billingContract.costCentres.remove)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.removeCostCentre(input.id)
            })
    }

    @Implement(billingContract.costCentres.assign)
    assignCostCentre() {
        return procedure(billingContract.costCentres.assign)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.assignCostCentre(input)
            })
    }

    @Implement(billingContract.costCentres.unassign)
    unassignCostCentre() {
        return procedure(billingContract.costCentres.unassign)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.unassignCostCentre(input.assignmentId)
            })
    }

    @Implement(billingContract.budgets.list)
    budgets() {
        return procedure(billingContract.budgets.list)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const billing = yield* CostAllocationService
                return yield* billing.budgets()
            })
    }

    @Implement(billingContract.budgets.create)
    createBudget() {
        return procedure(billingContract.budgets.create)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.createBudget(input)
            })
    }

    @Implement(billingContract.budgets.update)
    updateBudget() {
        return procedure(billingContract.budgets.update)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.updateBudget(input)
            })
    }

    @Implement(billingContract.budgets.remove)
    removeBudget() {
        return procedure(billingContract.budgets.remove)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.removeBudget(input.id)
            })
    }

    @Implement(billingContract.budgets.status)
    budgetStatus() {
        return procedure(billingContract.budgets.status)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.budgetStatuses(input.query.range)
            })
    }

    @Implement(billingContract.budgets.evaluate)
    evaluateBudgets() {
        return procedure(billingContract.budgets.evaluate)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.evaluateBudgets(input.range)
            })
    }

    @Implement(billingContract.budgets.alerts)
    budgetAlerts() {
        return procedure(billingContract.budgets.alerts)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.budgetAlerts(input.query.range)
            })
    }

    @Implement(billingContract.showback.report)
    showback() {
        return procedure(billingContract.showback.report)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.showback(input.query)
            })
    }

    @Implement(billingContract.showback.exportCsv)
    exportShowback() {
        return procedure(billingContract.showback.exportCsv)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.showbackCsv(input)
            })
    }

    @Implement(billingContract.plans.setPrice)
    setPlanPrice() {
        return procedure(billingContract.plans.setPrice)
            .use(requireAuth())
            .use(requirePlatformRole([...BILLING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const billing = yield* CostAllocationService
                return yield* billing.setPlanPrice(input)
            })
    }
}

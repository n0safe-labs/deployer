import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { CostAllocationRepository } from '../repositories/cost-allocation.repository'

const DELEGATED_REASON =
    'identity owns price_sheet, price_sheet_rate, cost_centre, cost_centre_assignment, budget, budget_alert and billing_plan_price; the BFF verified its caller and delegates these FinOps reads and writes'

@Controller()
export class CostAllocationInternalController {
    @Implement(identityInternalContract.listPriceSheets)
    listPriceSheets() {
        return procedure(identityInternalContract.listPriceSheets)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return {
                    sheets: yield* repository.listPriceSheets({
                        status: input.filter.status ?? undefined,
                        currency: input.filter.currency ?? undefined,
                    }),
                }
            })
    }

    @Implement(identityInternalContract.findPriceSheet)
    findPriceSheet() {
        return procedure(identityInternalContract.findPriceSheet)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.findPriceSheet(input.id)
            })
    }

    @Implement(identityInternalContract.findActivePriceSheet)
    findActivePriceSheet() {
        return procedure(identityInternalContract.findActivePriceSheet)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.findActivePriceSheet(input.currency)
            })
    }

    @Implement(identityInternalContract.maxPriceSheetVersion)
    maxPriceSheetVersion() {
        return procedure(identityInternalContract.maxPriceSheetVersion)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return { version: yield* repository.maxPriceSheetVersion() }
            })
    }

    @Implement(identityInternalContract.insertPriceSheet)
    insertPriceSheet() {
        return procedure(identityInternalContract.insertPriceSheet)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.insertPriceSheet(input)
            })
    }

    @Implement(identityInternalContract.updatePriceSheet)
    updatePriceSheet() {
        return procedure(identityInternalContract.updatePriceSheet)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.updatePriceSheet(input.id, input.patch)
            })
    }

    @Implement(identityInternalContract.setPriceSheetStatus)
    setPriceSheetStatus() {
        return procedure(identityInternalContract.setPriceSheetStatus)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.setPriceSheetStatus(
                    input.id,
                    input.status,
                    input.effectiveTo
                )
            })
    }

    @Implement(identityInternalContract.activatePriceSheet)
    activatePriceSheet() {
        return procedure(identityInternalContract.activatePriceSheet)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.activatePriceSheet(input.id, input.at)
            })
    }

    @Implement(identityInternalContract.listCostCentres)
    listCostCentres() {
        return procedure(identityInternalContract.listCostCentres)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return {
                    rows: [
                        ...(yield* repository.listCostCentres(
                            input.organizationId
                        )),
                    ],
                }
            })
    }

    @Implement(identityInternalContract.findCostCentre)
    findCostCentre() {
        return procedure(identityInternalContract.findCostCentre)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.findCostCentre(
                    input.organizationId,
                    input.id
                )
            })
    }

    @Implement(identityInternalContract.findCostCentreByCode)
    findCostCentreByCode() {
        return procedure(identityInternalContract.findCostCentreByCode)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.findCostCentreByCode(
                    input.organizationId,
                    input.code
                )
            })
    }

    @Implement(identityInternalContract.insertCostCentre)
    insertCostCentre() {
        return procedure(identityInternalContract.insertCostCentre)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.insertCostCentre(
                    input.organizationId,
                    input.input
                )
            })
    }

    @Implement(identityInternalContract.updateCostCentre)
    updateCostCentre() {
        return procedure(identityInternalContract.updateCostCentre)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.updateCostCentre(
                    input.organizationId,
                    input.id,
                    input.patch
                )
            })
    }

    @Implement(identityInternalContract.deleteCostCentre)
    deleteCostCentre() {
        return procedure(identityInternalContract.deleteCostCentre)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return {
                    deleted: yield* repository.deleteCostCentre(
                        input.organizationId,
                        input.id
                    ),
                }
            })
    }

    @Implement(identityInternalContract.listCostCentreAssignments)
    listCostCentreAssignments() {
        return procedure(identityInternalContract.listCostCentreAssignments)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return {
                    rows: [
                        ...(yield* repository.listAssignments(
                            input.organizationId
                        )),
                    ],
                }
            })
    }

    @Implement(identityInternalContract.listCostCentreAssignmentsForCentre)
    listCostCentreAssignmentsForCentre() {
        return procedure(
            identityInternalContract.listCostCentreAssignmentsForCentre
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return {
                    rows: [
                        ...(yield* repository.listAssignmentsForCentre(
                            input.organizationId,
                            input.costCentreId
                        )),
                    ],
                }
            })
    }

    @Implement(identityInternalContract.findCostCentreAssignment)
    findCostCentreAssignment() {
        return procedure(identityInternalContract.findCostCentreAssignment)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.findAssignment(
                    input.organizationId,
                    input.id
                )
            })
    }

    @Implement(
        identityInternalContract.findCostCentreAssignmentByProjectEnvironment
    )
    findCostCentreAssignmentByProjectEnvironment() {
        return procedure(
            identityInternalContract.findCostCentreAssignmentByProjectEnvironment
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.findAssignmentByProjectEnvironment(
                    input.organizationId,
                    input.projectId,
                    input.environment
                )
            })
    }

    @Implement(identityInternalContract.upsertCostCentreAssignment)
    upsertCostCentreAssignment() {
        return procedure(identityInternalContract.upsertCostCentreAssignment)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.upsertAssignment(
                    input.organizationId,
                    input.input
                )
            })
    }

    @Implement(identityInternalContract.deleteCostCentreAssignment)
    deleteCostCentreAssignment() {
        return procedure(identityInternalContract.deleteCostCentreAssignment)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return {
                    deleted: yield* repository.deleteAssignment(
                        input.organizationId,
                        input.id
                    ),
                }
            })
    }

    @Implement(identityInternalContract.listBudgets)
    listBudgets() {
        return procedure(identityInternalContract.listBudgets)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return {
                    rows: [
                        ...(yield* repository.listBudgets(
                            input.organizationId
                        )),
                    ],
                }
            })
    }

    @Implement(identityInternalContract.findBudget)
    findBudget() {
        return procedure(identityInternalContract.findBudget)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.findBudget(
                    input.organizationId,
                    input.id
                )
            })
    }

    @Implement(identityInternalContract.findBudgetByName)
    findBudgetByName() {
        return procedure(identityInternalContract.findBudgetByName)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.findBudgetByName(
                    input.organizationId,
                    input.name
                )
            })
    }

    @Implement(identityInternalContract.insertBudget)
    insertBudget() {
        return procedure(identityInternalContract.insertBudget)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.insertBudget(
                    input.organizationId,
                    input.input
                )
            })
    }

    @Implement(identityInternalContract.updateBudget)
    updateBudget() {
        return procedure(identityInternalContract.updateBudget)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.updateBudget(
                    input.organizationId,
                    input.id,
                    input.patch
                )
            })
    }

    @Implement(identityInternalContract.deleteBudget)
    deleteBudget() {
        return procedure(identityInternalContract.deleteBudget)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return {
                    deleted: yield* repository.deleteBudget(
                        input.organizationId,
                        input.id
                    ),
                }
            })
    }

    @Implement(identityInternalContract.listBudgetsForCostCentre)
    listBudgetsForCostCentre() {
        return procedure(identityInternalContract.listBudgetsForCostCentre)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return {
                    rows: [
                        ...(yield* repository.budgetsForCostCentre(
                            input.organizationId,
                            input.costCentreId
                        )),
                    ],
                }
            })
    }

    @Implement(identityInternalContract.listBudgetAlertsForPeriod)
    listBudgetAlertsForPeriod() {
        return procedure(identityInternalContract.listBudgetAlertsForPeriod)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return {
                    rows: [
                        ...(yield* repository.listAlertsForPeriod(
                            input.organizationId,
                            input.periodStart
                        )),
                    ],
                }
            })
    }

    @Implement(identityInternalContract.listBudgetAlertsSince)
    listBudgetAlertsSince() {
        return procedure(identityInternalContract.listBudgetAlertsSince)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return {
                    rows: [
                        ...(yield* repository.listAlertsSince(
                            input.organizationId,
                            input.since,
                            input.limit
                        )),
                    ],
                }
            })
    }

    @Implement(identityInternalContract.recordBudgetAlert)
    recordBudgetAlert() {
        return procedure(identityInternalContract.recordBudgetAlert)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.recordBudgetAlert(input)
            })
    }

    @Implement(identityInternalContract.listBillingPlanPrices)
    listBillingPlanPrices() {
        return procedure(identityInternalContract.listBillingPlanPrices)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return { rows: [...(yield* repository.listPlanPrices())] }
            })
    }

    @Implement(identityInternalContract.findBillingPlanPrice)
    findBillingPlanPrice() {
        return procedure(identityInternalContract.findBillingPlanPrice)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.findPlanPrice(
                    input.planId,
                    input.currency,
                    input.interval
                )
            })
    }

    @Implement(identityInternalContract.upsertBillingPlanPrice)
    upsertBillingPlanPrice() {
        return procedure(identityInternalContract.upsertBillingPlanPrice)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* CostAllocationRepository
                return yield* repository.upsertPlanPrice(input)
            })
    }
}

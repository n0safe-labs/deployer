import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AlertEvaluatorRepository } from '../repositories/alert-evaluator.repository'

const DELEGATED_REASON =
    'identity owns alert_rule_conditions, alert_rule_condition_states and alert_evaluator_state; the BFF verified its caller and delegates condition/state/lease reads and writes'

@Controller()
export class AlertEvaluatorInternalController {
    @Implement(identityInternalContract.listAlertRuleConditions)
    listAlertRuleConditions() {
        return procedure(identityInternalContract.listAlertRuleConditions)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* AlertEvaluatorRepository
                return { conditions: yield* repository.listConditions() }
            })
    }

    @Implement(identityInternalContract.listAlertRuleConditionsFor)
    listAlertRuleConditionsFor() {
        return procedure(identityInternalContract.listAlertRuleConditionsFor)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AlertEvaluatorRepository
                return {
                    conditions: yield* repository.listConditionsFor(
                        input.ruleId
                    ),
                }
            })
    }

    @Implement(identityInternalContract.replaceAlertRuleConditions)
    replaceAlertRuleConditions() {
        return procedure(identityInternalContract.replaceAlertRuleConditions)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AlertEvaluatorRepository
                yield* repository.replaceConditions(
                    input.ruleId,
                    input.conditions
                )
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.listAlertRuleConditionStates)
    listAlertRuleConditionStates() {
        return procedure(identityInternalContract.listAlertRuleConditionStates)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AlertEvaluatorRepository
                return {
                    states: yield* repository.listConditionStates(
                        input.ruleIds
                    ),
                }
            })
    }

    @Implement(identityInternalContract.reconcileAlertRuleConditionStates)
    reconcileAlertRuleConditionStates() {
        return procedure(
            identityInternalContract.reconcileAlertRuleConditionStates
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AlertEvaluatorRepository
                yield* repository.reconcileConditionStates(input)
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.readAlertEvaluatorState)
    readAlertEvaluatorState() {
        return procedure(identityInternalContract.readAlertEvaluatorState)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* AlertEvaluatorRepository
                return yield* repository.readEvaluatorState()
            })
    }

    @Implement(identityInternalContract.claimAlertEvaluatorLease)
    claimAlertEvaluatorLease() {
        return procedure(identityInternalContract.claimAlertEvaluatorLease)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AlertEvaluatorRepository
                return {
                    claimed: yield* repository.claimEvaluatorLease(input),
                }
            })
    }

    @Implement(identityInternalContract.finishAlertEvaluatorRun)
    finishAlertEvaluatorRun() {
        return procedure(identityInternalContract.finishAlertEvaluatorRun)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AlertEvaluatorRepository
                yield* repository.finishEvaluatorRun(input)
                return { ok: true as const }
            })
    }
}

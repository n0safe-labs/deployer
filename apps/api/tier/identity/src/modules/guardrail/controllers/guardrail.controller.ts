import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    guardrailDecisionLogContract,
    guardrailEvaluateContract,
    guardrailExplainContract,
    guardrailPolicyBundleContract,
    guardrailPolicyBundleVerifyContract,
    guardrailPolicyCreateContract,
    guardrailPolicyDeleteContract,
    guardrailPolicyGetContract,
    guardrailPolicyListContract,
    guardrailPolicyUpdateContract,
} from '@deployer/identity-contracts/modules/guardrail/index'
import { accessRequired, accessSelf, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Role } from '@identity/modules/role/access/role.resource'

import { GuardrailPolicyService } from '../guardrail.service'

const SELF_REASON =
    'the guardrail evaluates the signed-in actor from CurrentActor; a caller may not name another actor'

/**
 * Guardrail policy management and request-path evaluation (`SEC-069`, `SEC-082`, `SEC-036`).
 *
 * Policy CRUD is a role-administration surface (`role:read` / `role:write`); evaluation is a
 * self-scoped request-path check whose actor always comes from `CurrentActor`.
 */
@Controller()
export class GuardrailController {
    @Implement(guardrailPolicyListContract)
    listPolicies() {
        return procedure(guardrailPolicyListContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const guardrails = yield* GuardrailPolicyService
                const data = yield* guardrails.listPolicies({
                    includeDisabled: input.query?.includeDisabled ?? false,
                })
                return { data }
            })
    }

    @Implement(guardrailPolicyBundleContract)
    signedPolicyBundle() {
        return procedure(guardrailPolicyBundleContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* () {
                const guardrails = yield* GuardrailPolicyService
                return yield* guardrails.signedPolicyBundle()
            })
    }

    @Implement(guardrailPolicyBundleVerifyContract)
    verifyPolicyBundle() {
        return procedure(guardrailPolicyBundleVerifyContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const guardrails = yield* GuardrailPolicyService
                return yield* guardrails.verifyPolicyBundle(input)
            })
    }

    @Implement(guardrailPolicyGetContract)
    getPolicy() {
        return procedure(guardrailPolicyGetContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const guardrails = yield* GuardrailPolicyService
                return yield* guardrails.getPolicy(input.params.id)
            })
    }

    @Implement(guardrailPolicyCreateContract)
    createPolicy() {
        return procedure(guardrailPolicyCreateContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('write')))
            .effect(function* ({ input }) {
                const guardrails = yield* GuardrailPolicyService
                return yield* guardrails.createPolicy(input)
            })
    }

    @Implement(guardrailPolicyUpdateContract)
    updatePolicy() {
        return procedure(guardrailPolicyUpdateContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('write')))
            .effect(function* ({ input }) {
                const guardrails = yield* GuardrailPolicyService
                return yield* guardrails.updatePolicy(
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(guardrailPolicyDeleteContract)
    deletePolicy() {
        return procedure(guardrailPolicyDeleteContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('write')))
            .effect(function* ({ input }) {
                const guardrails = yield* GuardrailPolicyService
                return yield* guardrails.deletePolicy(input.params.id)
            })
    }

    @Implement(guardrailEvaluateContract)
    evaluate() {
        return procedure(guardrailEvaluateContract)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const guardrails = yield* GuardrailPolicyService
                return yield* guardrails.evaluate(input)
            })
    }

    @Implement(guardrailExplainContract)
    explain() {
        return procedure(guardrailExplainContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const guardrails = yield* GuardrailPolicyService
                return yield* guardrails.explain(input)
            })
    }

    @Implement(guardrailDecisionLogContract)
    decisionLog() {
        return procedure(guardrailDecisionLogContract)
            .use(requireAuth())
            .use(accessRequired(Role.can('read')))
            .effect(function* ({ input }) {
                const guardrails = yield* GuardrailPolicyService
                return yield* guardrails.decisionLog({
                    limit: input.query?.limit ?? 50,
                })
            })
    }
}

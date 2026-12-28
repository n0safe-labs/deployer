import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { fleetInternalContract } from '@deployer/fleet-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { githubDeploymentRules } from '@deployer/schema/global/fleet/github-provider'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { databaseTransaction } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'

/**
 * Fleet owns `github_deployment_rules`; project transfer imports rules
 * through this peer contract, and the system actor is scoped to audience
 * `fleet`.
 */
const DELEGATED_REASON =
    'fleet owns github_deployment_rules; project transfer imports rules through this peer contract, and the system actor is scoped to audience fleet'

/**
 * The peer write surface for importing a project's GitHub deployment rules.
 *
 * ── WHY THIS HANDLER IS NOT ON `providersContract` ─────────────────────────
 * It needs a signed system-actor claim with audience `fleet` and writes the
 * rules fleet owns; project transfer reaches it over the mesh instead of
 * writing fleet's table directly.
 *
 * ── NO INJECTION ───────────────────────────────────────────────────────────
 * `.effect()` resolves `FleetDb` from `effect/context`, which the module
 * provides. All rules are inserted in one statement inside one transaction.
 */
@Controller()
export class GithubDeploymentRulesInternalController {
    @Implement(fleetInternalContract.importDeploymentRules)
    importDeploymentRules() {
        return procedure(fleetInternalContract.importDeploymentRules)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const database = yield* FleetDb
                const rows = input.rules.map((rule) => ({
                    projectId: input.projectId,
                    name: rule.name,
                    description: rule.description,
                    priority: rule.priority,
                    isActive: rule.isActive,
                    event: rule.event,
                    branchPattern: rule.branchPattern,
                    tagPattern: rule.tagPattern,
                    pathConditions: rule.pathConditions,
                    customCondition: rule.customCondition,
                    action: rule.action,
                    deploymentStrategy: rule.deploymentStrategy,
                    customStrategyScript: rule.customStrategyScript,
                    bypassCache: rule.bypassCache,
                }))
                yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        yield* tx
                            .insert(githubDeploymentRules)
                            .values(rows)
                            .returning({ id: githubDeploymentRules.id })
                    })
                )
                return { imported: input.rules.length }
            })
    }
}

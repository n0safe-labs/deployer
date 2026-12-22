import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessPublic, procedure } from '@deployer/nest-effect'
import { orchestratorContract } from '@deployer/orchestrator-contracts'

import { UpgradeCoordinator } from './upgrade-coordinator.service'

/**
 * The upgrade surface.
 *
 * The CLI resolves and verifies the release and owns the Compose replacement;
 * the coordinator persists the plan, stamps `node_config`, converges the tier
 * through the provisioner and health-gates the result.
 */
@Controller()
export class UpgradeController {
    @Implement(orchestratorContract.upgradePlan)
    upgradePlan() {
        return procedure(orchestratorContract.upgradePlan)
            .use(
                accessPublic(
                    'CLI-driven upgrade control plane; the CLI verifies the release before calling and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* ({ input }) {
                const coordinator = yield* UpgradeCoordinator
                return yield* coordinator.plan(input)
            })
    }

    @Implement(orchestratorContract.upgradeBegin)
    upgradeBegin() {
        return procedure(orchestratorContract.upgradeBegin)
            .use(
                accessPublic(
                    'CLI-driven upgrade control plane; the CLI verifies the release before calling and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* ({ input }) {
                const coordinator = yield* UpgradeCoordinator
                return yield* coordinator.begin(input)
            })
    }

    @Implement(orchestratorContract.upgradeApply)
    upgradeApply() {
        return procedure(orchestratorContract.upgradeApply)
            .use(
                accessPublic(
                    'CLI-driven upgrade control plane; the CLI verifies the release before calling and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* ({ input }) {
                const coordinator = yield* UpgradeCoordinator
                return yield* coordinator.apply(input)
            })
    }

    @Implement(orchestratorContract.upgradeStatus)
    upgradeStatus() {
        return procedure(orchestratorContract.upgradeStatus)
            .use(
                accessPublic(
                    'CLI-driven upgrade control plane; the CLI verifies the release before calling and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* () {
                const coordinator = yield* UpgradeCoordinator
                return yield* coordinator.status()
            })
    }

    @Implement(orchestratorContract.upgradeRollback)
    upgradeRollback() {
        return procedure(orchestratorContract.upgradeRollback)
            .use(
                accessPublic(
                    'CLI-driven upgrade control plane; the CLI verifies the release before calling and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* ({ input }) {
                const coordinator = yield* UpgradeCoordinator
                return yield* coordinator.rollback(input)
            })
    }
}

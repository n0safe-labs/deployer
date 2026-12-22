import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessPublic, procedure } from '@deployer/nest-effect'
import { orchestratorContract } from '@deployer/orchestrator-contracts'

import { CanaryUpgradeService } from './canary-upgrade.service'

/**
 * The pull-by-agent canary self-upgrade surface.
 *
 * The CLI/operator prepares a signed rollout, starts the control-plane target,
 * reports agent status and completes the soak; the service holds every rule and
 * executes the pre-authorized rollback without a second approval.
 */
@Controller()
export class CanaryUpgradeController {
    @Implement(orchestratorContract.canaryPrepare)
    canaryPrepare() {
        return procedure(orchestratorContract.canaryPrepare)
            .use(
                accessPublic(
                    'CLI-driven canary upgrade control plane; the CLI/operator prepares the signed target and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* ({ input }) {
                const service = yield* CanaryUpgradeService
                return yield* service.prepare(input)
            })
    }

    @Implement(orchestratorContract.canaryStart)
    canaryStart() {
        return procedure(orchestratorContract.canaryStart)
            .use(
                accessPublic(
                    'CLI-driven canary upgrade control plane; the CLI/operator prepares the signed target and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* ({ input }) {
                const service = yield* CanaryUpgradeService
                return yield* service.start(input)
            })
    }

    @Implement(orchestratorContract.canaryReportAgentStatus)
    canaryReportAgentStatus() {
        return procedure(orchestratorContract.canaryReportAgentStatus)
            .use(
                accessPublic(
                    'CLI-driven canary upgrade control plane; the CLI/operator prepares the signed target and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* ({ input }) {
                const service = yield* CanaryUpgradeService
                return yield* service.reportAgentStatus(input)
            })
    }

    @Implement(orchestratorContract.canaryCompleteSoak)
    canaryCompleteSoak() {
        return procedure(orchestratorContract.canaryCompleteSoak)
            .use(
                accessPublic(
                    'CLI-driven canary upgrade control plane; the CLI/operator prepares the signed target and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* ({ input }) {
                const service = yield* CanaryUpgradeService
                return yield* service.completeSoak(input)
            })
    }

    @Implement(orchestratorContract.canaryRollback)
    canaryRollback() {
        return procedure(orchestratorContract.canaryRollback)
            .use(
                accessPublic(
                    'CLI-driven canary upgrade control plane; the CLI/operator prepares the signed target and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* ({ input }) {
                const service = yield* CanaryUpgradeService
                return yield* service.rollback(input)
            })
    }

    @Implement(orchestratorContract.canaryStatus)
    canaryStatus() {
        return procedure(orchestratorContract.canaryStatus)
            .use(
                accessPublic(
                    'CLI-driven canary upgrade control plane; the CLI/operator prepares the signed target and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* () {
                const service = yield* CanaryUpgradeService
                return yield* service.status()
            })
    }

    @Implement(orchestratorContract.canaryReport)
    canaryReport() {
        return procedure(orchestratorContract.canaryReport)
            .use(
                accessPublic(
                    'CLI-driven canary upgrade control plane; the CLI/operator prepares the signed target and no account is guaranteed mid-upgrade'
                )
            )
            .effect(function* ({ input }) {
                const service = yield* CanaryUpgradeService
                return yield* service.report(input)
            })
    }
}

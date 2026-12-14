import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ServiceBuildService } from '../services/service-build.service'

const READ_DELEGATED =
    'the project service decides what this caller may read on the service and its deployment rules; the BFF forwards the credentials'

const RUNS_DELEGATED =
    'the project service and the runtime service decide what this caller may read on the service and its deployment ledger; the BFF forwards the credentials'

const WRITE_DELEGATED =
    'the project service decides whether this caller may change the service and validates the resulting config; the BFF forwards the credentials'

const contract = bffContract.serviceBuild

/**
 * The build screen's procedures.
 *
 * Reads and writes are delegated: the project service owns the service row, the
 * deployment rules and the validation of both configs. The runtime owns the deployment
 * ledger behind the run list. The BFF composes them and re-implements none of their
 * rules.
 */
@Controller()
export class ServiceBuildController {
    @Implement(contract.overview)
    overview() {
        return procedure(contract.overview)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const build = yield* ServiceBuildService
                return yield* build.overview(input.params.serviceId)
            })
    }

    @Implement(contract.runs)
    runs() {
        return procedure(contract.runs)
            .use(requireAuth())
            .use(accessDelegated(RUNS_DELEGATED))
            .effect(function* ({ input }) {
                const build = yield* ServiceBuildService
                return yield* build.runs(
                    input.params.serviceId,
                    input.query.limit,
                    input.query.cursor
                )
            })
    }

    @Implement(contract.save)
    save() {
        return procedure(contract.save)
            .use(requireAuth())
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const build = yield* ServiceBuildService
                return yield* build.save(
                    input.params.serviceId,
                    input.body ?? {}
                )
            })
    }

    @Implement(contract.triggers)
    triggers() {
        return procedure(contract.triggers)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const build = yield* ServiceBuildService
                return yield* build.triggers(input.params.serviceId)
            })
    }

    @Implement(contract.createTrigger)
    createTrigger() {
        return procedure(contract.createTrigger)
            .use(requireAuth())
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const build = yield* ServiceBuildService
                return yield* build.createTrigger(
                    input.params.serviceId,
                    input.body
                )
            })
    }

    @Implement(contract.updateTrigger)
    updateTrigger() {
        return procedure(contract.updateTrigger)
            .use(requireAuth())
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const build = yield* ServiceBuildService
                return yield* build.updateTrigger(
                    input.params.serviceId,
                    input.params.triggerId,
                    input.body ?? {}
                )
            })
    }

    @Implement(contract.deleteTrigger)
    deleteTrigger() {
        return procedure(contract.deleteTrigger)
            .use(requireAuth())
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const build = yield* ServiceBuildService
                return yield* build.deleteTrigger(
                    input.params.serviceId,
                    input.params.triggerId
                )
            })
    }
}

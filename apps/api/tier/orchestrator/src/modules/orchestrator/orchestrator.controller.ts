import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { procedure } from '@deployer/nest-effect'
import { orchestratorContract } from '@deployer/orchestrator-contracts'

import { OrchestratorService } from './orchestrator.service'


/** The boot surface, served exactly like every other tier service. */
@Controller()
export class OrchestratorController {
    @Implement(orchestratorContract.status)
    status() {
        return procedure(orchestratorContract.status).effect(function* () {
            const orchestrator = yield* OrchestratorService
            return yield* orchestrator.status()
        })
    }

    @Implement(orchestratorContract.gate)
    gate() {
        return procedure(orchestratorContract.gate).effect(function* ({
            input,
        }) {
            const orchestrator = yield* OrchestratorService
            return yield* orchestrator.gate(input.query.service)
        })
    }

    @Implement(orchestratorContract.boot)
    boot() {
        return procedure(orchestratorContract.boot).effect(function* () {
            const orchestrator = yield* OrchestratorService
            return yield* orchestrator.boot()
        })
    }

    @Implement(orchestratorContract.handover)
    handover() {
        return procedure(orchestratorContract.handover).effect(function* ({
            input,
        }) {
            const orchestrator = yield* OrchestratorService
            return yield* orchestrator.handover(
                input.setupState
            )
        })
    }

    @Implement(orchestratorContract.advance)
    advance() {
        return procedure(orchestratorContract.advance).effect(function* ({
            input,
        }) {
            const orchestrator = yield* OrchestratorService
            return yield* orchestrator.advance(
                input.phase,
                input.detail
            )
        })
    }
}

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { procedure } from '@deployer/nest-effect'
import { orchestratorContract } from '@deployer/orchestrator-contracts'

import { ProvisioningService } from '../provisioning/provisioning.service'

import { OrchestratorService } from './orchestrator.service'
import { PlatformServicesService } from './platform-services.service'
import { SetupCompletionService } from './setup-completion.service'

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

    @Implement(orchestratorContract.services)
    services() {
        return procedure(orchestratorContract.services).effect(function* () {
            const orchestrator = yield* OrchestratorService
            const platform = yield* PlatformServicesService
            const { mode } = yield* orchestrator.status()
            return yield* platform.read(mode)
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
            const completion = yield* SetupCompletionService

            // Persist the durable fact FIRST, then advance. Provisioning is the
            // phase runner's job (it owns the `launching -> ready` edge), not the
            // handover's: scheduling here would do it while the phase is still
            // `collecting`. A node with no row fails typed and does not advance.
            yield* completion.markDone()

            return yield* orchestrator.handover(input.setupState)
        })
    }

    @Implement(orchestratorContract.provision)
    provision() {
        return procedure(orchestratorContract.provision).effect(function* ({
            input,
        }) {
            const provisioning = yield* ProvisioningService
            return yield* provisioning.provision(input.managedWeb ?? null)
        })
    }

    @Implement(orchestratorContract.advance)
    advance() {
        return procedure(orchestratorContract.advance).effect(function* ({
            input,
        }) {
            const orchestrator = yield* OrchestratorService
            return yield* orchestrator.advance(input.phase, input.detail)
        })
    }
}

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect, Option } from 'effect'

import { accessPublic, procedure } from '@deployer/nest-effect'
import {
    orchestratorContract,
    type ManagedWebSupervisorState,
} from '@deployer/orchestrator-contracts'
import { PLATFORM_MANAGED_WEB_SUPERVISOR_ID } from '@deployer/platform-supervisors'
import { SupervisorOrchestrator } from '@deployer/supervision'

import { ProvisioningService } from '../provisioning/provisioning.service'

import { OrchestratorService } from './orchestrator.service'
import { PlatformServicesService } from './platform-services.service'
import { SetupCompletionService } from './setup-completion.service'

const EMPTY_MANAGED_WEB_STATE: ManagedWebSupervisorState = {
    state: null,
    healthy: null,
    detail: null,
}

/** The managed-web supervisor as this (the supervisor host) sees it. */
const managedWebSupervisorState = () =>
    Effect.gen(function* () {
        const orchestrator = yield* Effect.serviceOption(SupervisorOrchestrator)
        if (Option.isNone(orchestrator)) return EMPTY_MANAGED_WEB_STATE
        const supervisor = orchestrator.value
            .list()
            .find((entry) => entry.id === PLATFORM_MANAGED_WEB_SUPERVISOR_ID)
        if (supervisor === undefined) return EMPTY_MANAGED_WEB_STATE
        const snapshot = yield* supervisor.getStateSnapshot
        const health = yield* supervisor.getHealth
        return {
            state: snapshot.state,
            healthy: health.healthy,
            detail: health.detail ?? null,
        } satisfies ManagedWebSupervisorState
    })

/** The boot surface, served exactly like every other tier service. */
@Controller()
export class OrchestratorController {
    @Implement(orchestratorContract.status)
    status() {
        return procedure(orchestratorContract.status)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* () {
                const orchestrator = yield* OrchestratorService
                return yield* orchestrator.status()
            })
    }

    @Implement(orchestratorContract.services)
    services() {
        return procedure(orchestratorContract.services)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* () {
                const orchestrator = yield* OrchestratorService
                const platform = yield* PlatformServicesService
                const { mode } = yield* orchestrator.status()
                return yield* platform.read(mode)
            })
    }

    @Implement(orchestratorContract.gate)
    gate() {
        return procedure(orchestratorContract.gate)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* ({ input }) {
                const orchestrator = yield* OrchestratorService
                return yield* orchestrator.gate(input.query.service)
            })
    }

    @Implement(orchestratorContract.boot)
    boot() {
        return procedure(orchestratorContract.boot)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* () {
                const orchestrator = yield* OrchestratorService
                return yield* orchestrator.boot()
            })
    }

    @Implement(orchestratorContract.handover)
    handover() {
        return procedure(orchestratorContract.handover)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* ({ input }) {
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
        return procedure(orchestratorContract.provision)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* ({ input }) {
                const provisioning = yield* ProvisioningService
                return yield* provisioning.provision(input.managedWeb ?? null)
            })
    }

    @Implement(orchestratorContract.advance)
    advance() {
        return procedure(orchestratorContract.advance)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* ({ input }) {
                const orchestrator = yield* OrchestratorService
                return yield* orchestrator.advance(input.phase, input.detail)
            })
    }

    @Implement(orchestratorContract.managedWebSupervisor)
    managedWebSupervisor() {
        return procedure(orchestratorContract.managedWebSupervisor)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* () {
                return yield* managedWebSupervisorState()
            })
    }

    @Implement(orchestratorContract.managedWebSupervisorConverge)
    managedWebSupervisorConverge() {
        return procedure(orchestratorContract.managedWebSupervisorConverge)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* () {
                const orchestrator = yield* Effect.serviceOption(
                    SupervisorOrchestrator
                )
                if (Option.isNone(orchestrator)) return EMPTY_MANAGED_WEB_STATE
                const supervisor = orchestrator.value
                    .list()
                    .find(
                        (entry) =>
                            entry.id === PLATFORM_MANAGED_WEB_SUPERVISOR_ID
                    )
                if (supervisor === undefined) return EMPTY_MANAGED_WEB_STATE
                yield* supervisor.ensureDesiredState
                const snapshot = yield* supervisor.getStateSnapshot
                const health = yield* supervisor.getHealth
                return {
                    state: snapshot.state,
                    healthy: health.healthy,
                    detail: health.detail ?? null,
                } satisfies ManagedWebSupervisorState
            })
    }

    @Implement(orchestratorContract.quiesce)
    quiesce() {
        return procedure(orchestratorContract.quiesce)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* () {
                yield* Effect.void
                return {
                    ok: true,
                    detail: 'Compose owns the process shutdown; the orchestrator has no swarm work to drain in this shape.',
                    services: [],
                }
            })
    }

    @Implement(orchestratorContract.resume)
    resume() {
        return procedure(orchestratorContract.resume)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* () {
                const orchestrator = yield* OrchestratorService
                return yield* orchestrator.status()
            })
    }

    @Implement(orchestratorContract.platformLogs)
    platformLogs() {
        return procedure(orchestratorContract.platformLogs)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* ({ input }) {
                const platform = yield* PlatformServicesService
                return yield* platform.logs(input.query)
            })
    }

    @Implement(orchestratorContract.restartPlatformService)
    restartPlatformService() {
        return procedure(orchestratorContract.restartPlatformService)
            .use(
                accessPublic(
                    'internal control-plane surface driven by the CLI and system actors; the caller transports a setup claim or signed system actor'
                )
            )
            .effect(function* ({ input }) {
                const orchestrator = yield* OrchestratorService
                const platform = yield* PlatformServicesService
                const { mode } = yield* orchestrator.status()
                return yield* platform.restart(input.service, mode)
            })
    }
}

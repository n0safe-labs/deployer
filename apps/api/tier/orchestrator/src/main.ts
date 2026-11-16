import 'reflect-metadata'
import '@orpc/effect/extensions/effect'
import '@deployer/shared/core/orpc/context'

import { apiServicePort } from '@deployer/env'
import { joinServiceMeshOnNode } from '@deployer/mesh-service'
import { assertRequirementsMet } from '@deployer/nest-effect'
import { orchestratorContract } from '@deployer/orchestrator-contracts'
import { bootstrapApiServer } from '@deployer/shared/server'

import { OrchestratorServiceModule } from './app.module'
import { PhaseRunner } from './modules/orchestrator/phase-runner'
import { SetupSessionService } from './modules/setup-session/setup-session.service'

import type { Server } from 'node:http'

const PORT = apiServicePort('orchestrator')
const NAME = 'svc-orchestrator'

const rootModule = assertRequirementsMet(OrchestratorServiceModule)

void bootstrapApiServer({
    rootModule,
    port: PORT,
    name: NAME,
    dependencies: [],
})
    .then(async (app) => {
        // Listening first: the poller only has work once the orchestrator serves.
        // The setup session is released explicitly — no module does this work at
        // boot — and only after the port is bound, so the wizard is reachable.
        await app
            .get<typeof SetupSessionService, SetupSessionService['Service']>(
                SetupSessionService
            )
            .start()

        const runner = app.get(PhaseRunner)
        runner.start()

        // Re-raise so the container's default termination still applies; the
        // loop only needs to stop its timer on the way out.
        const onSignal = (signal: NodeJS.Signals): void => {
            runner.stop()
            process.removeListener(signal, onSignal)
            process.kill(process.pid, signal)
        }
        process.once('SIGTERM', onSignal)
        process.once('SIGINT', onSignal)

        const membership = joinServiceMeshOnNode({
            service: 'orchestrator',
            port: PORT,
            server: app.getHttpServer() as Server,
            contracts: [orchestratorContract] as never,
        })
        ;(app.getHttpServer() as Server).once(
            'close',
            () => void membership?.stop()
        )
    })
    .catch((error: unknown) => {
        console.error('[Orchestrator] boot failed:', error)
        process.exit(5)
    })

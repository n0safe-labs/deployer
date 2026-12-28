import '@deployer/shared/core/observability/register'
import 'reflect-metadata'
import '@orpc/effect/extensions/effect'
import '@deployer/shared/core/orpc/context'

import { logger } from '@n0safe-labs/logger'

import { apiServicePort } from '@deployer/env'
import { joinServiceMeshOnNode } from '@deployer/mesh-service'
import { assertRequirementsMet } from '@deployer/nest-effect'
import {
    orchestratorContract,
    orchestratorPlatformInternalContract,
} from '@deployer/orchestrator-contracts'
import { bootstrapApiServer, getBootId } from '@deployer/shared/server'

import { OrchestratorServiceModule } from './app.module'
import { PhaseRunner } from './modules/orchestrator/phase-runner'
import { ApiServiceProvisioner } from './modules/provisioning/api-service-provisioner/api-service-provisioner.service'
import { SetupSessionService } from './modules/setup-session/setup-session.service'

import type { Server } from 'node:http'

const PORT = apiServicePort('orchestrator')
const NAME = 'svc-orchestrator'
const appLog = logger.scope(NAME)

const logFailure = (message: string, error: unknown): void => {
    appLog.error(message, {
        app: NAME,
        bootId: getBootId(),
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: (
            error instanceof Error ? error.message : String(error)
        ).slice(0, 500),
    })
}

const rootModule = assertRequirementsMet(OrchestratorServiceModule)

void bootstrapApiServer({
    rootModule,
    port: PORT,
    name: NAME,
    // No dependencies to wait for, but `PreflightModule` IS imported: omitting
    // the key runs its (empty) check suite and binds readiness. Passing `[]`
    // would skip that lookup, leaving `/health/ready` on "checks have not run"
    // forever and the platform tier permanently degraded.
})
    .then(async (app) => {
        // Listening first: the poller only has work once the orchestrator serves.
        // The phase runner goes FIRST: it is the boot decision, and the setup
        // session's ingress work must never delay it.
        const runner = app.get(PhaseRunner)

        // A configured node never provisions the tier again, so the install-time
        // overlay attach is the only one it would ever get. Re-attach on every boot
        // (idempotent, no-op before the overlay exists) or the BFF loses the name
        // `svc-orchestrator` after a restart and the console reports "the engine did
        // not answer". Non-fatal: provisioning still attaches on a fresh install.
        try {
            await app
                .get<ApiServiceProvisioner['Service']>(ApiServiceProvisioner)
                .ensureSelfOnOverlay()
        } catch (error: unknown) {
            logFailure('could not join the platform overlay', error)
        }

        runner.start()

        // The setup session is released explicitly — no module does this work at
        // boot — and only after the port is bound, so the wizard is reachable.
        //
        // A failure here is NOT fatal: the gate must outlive a broken wizard. If
        // the engine refuses the ingress, the session's own phase reports the
        // reason to the operator, and every app can still ask what it may do.
        try {
            await app
                .get<
                    typeof SetupSessionService,
                    SetupSessionService['Service']
                >(SetupSessionService)
                .start()
        } catch (error: unknown) {
            logFailure('the setup session could not start', error)
        }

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
            contracts: [
                orchestratorContract,
                orchestratorPlatformInternalContract,
            ] as never,
        })
        ;(app.getHttpServer() as Server).once(
            'close',
            () => void membership?.stop()
        )
    })
    .catch((error: unknown) => {
        logFailure('boot failed', error)
        process.exit(5)
    })

import '@deployer/shared/core/observability/register'
import 'reflect-metadata'
import '@orpc/effect/extensions/effect'
// The oRPC context augmentation (`context.request`, `context.auth`), imported for
// its side effect and as `@/core/...` so it is the SAME module identity the
// shared code resolves. The package name would load a second copy.
import '@deployer/shared/core/orpc/context'
// Adds `effect/context` to `DefaultInitialContext` for `.effect()` handlers.

import { logger } from '@n0safe-labs/logger'

import { apiServicePort } from '@deployer/env'
import {
    healthContract,
    healthInternalContract,
    healthWorkerTasksContract,
} from '@deployer/health-contracts'
import { joinServiceMeshOnNode } from '@deployer/mesh-service'
import { assertRequirementsMet, EffectRuntime } from '@deployer/nest-effect'
import { waitForGate } from '@deployer/orchestrator'
import {
    DEPENDENCIES,
    DependencyNotReadyError,
    bootstrapApiServer,
    createGateWaitLog,
    getBootId,
} from '@deployer/shared/server'

import { HealthServiceModule } from './app.module'

import type { Server } from 'node:http'

/**
 * The health service's process entry point.
 *
 * The port comes from the SHARED CATALOG (`apiServicePort("health")`) rather than
 * a literal: the same catalog decides where the orchestrator schedules this
 * service and where the BFF calls it, so a service cannot listen on one port and
 * be addressed on another.
 */
if (
    process.env.DEPLOYER_PROCESS_ROLE === 'worker' ||
    process.env.DEPLOYER_WORKER_SCOPE !== undefined
) {
    throw new Error(
        'svc-health main.ts is API-only; run the maintenance worker (@deployer/worker-maintenance) instead.'
    )
}

const PORT = apiServicePort('health')
const NAME = 'svc-health'
const appLog = logger.scope(NAME)

/**
 * The strict check, before a single provider is built.
 *
 * `assertRequirementsMet` is a type gate: it accepts a module only when every `[controller, services]` pair its subtree
 * forwarded is resolved. Here it is empty — `HealthDomainModule` provides `HealthService` and
 * `HealthRegistryRepository` — and a missing provider is a compile error on this line, naming both.
 */
const rootModule = assertRequirementsMet(HealthServiceModule)

// Database-only readiness (`DEPENDENCIES.database`): the service reads the
// database and does not declare Redis — requiring a dependency it never uses
// would make it un-startable for no gain, and the first service to fall over
// would be the one reporting everyone else's health.
const gateUrl = process.env.ORCHESTRATOR_URL

void (
    gateUrl === undefined
        ? bootstrapApiServer({
              rootModule,
              port: PORT,
              name: NAME,
              dependencies: DEPENDENCIES.database,
          })
        : waitForGate({
              baseUrl: gateUrl,
              service: 'health',
              log: createGateWaitLog(NAME),
          }).then(() =>
              bootstrapApiServer({
                  rootModule,
                  port: PORT,
                  name: NAME,
                  dependencies: DEPENDENCIES.database,
              })
          )
)
    .then((app) => {
        // Which services a controller reaches today that its module does not allow once the scope is enforced.
        if (process.env.EFFECT_SCOPE_REPORT === '1') {
            for (const row of app.get(EffectRuntime).scopeReport()) {
                appLog.info(
                    `[scope] ${row.controller} → out of scope: ${row.outOfScope.join(', ')}`,
                    { app: NAME, bootId: getBootId() }
                )
            }
        }

        // The port is bound and the dependencies are proven: take the service onto the mesh of its node, if it has an agent.
        const membership = joinServiceMeshOnNode({
            service: 'health',
            port: PORT,
            server: app.getHttpServer() as Server,
            contracts: [
                healthContract,
                healthInternalContract,
                healthWorkerTasksContract,
            ] as never,
        })
        ;(app.getHttpServer() as Server).once(
            'close',
            () => void membership?.stop()
        )
    })
    .catch((error: unknown) => {
        // A missing dependency is a KNOWN, reportable condition — not an unhandled boot
        // crash. Exit 5 (the documented "dependency unavailable" code) so the
        // orchestrator and the swarm branch on it without parsing a stack trace.
        const errorName = error instanceof Error ? error.name : typeof error
        const errorMessage = (
            error instanceof Error ? error.message : String(error)
        ).slice(0, 500)
        if (error instanceof DependencyNotReadyError) {
            appLog.error(errorMessage, {
                app: NAME,
                bootId: getBootId(),
                errorName,
                errorMessage,
            })
            process.exit(5)
        }
        appLog.error('boot failed', {
            app: NAME,
            bootId: getBootId(),
            errorName,
            errorMessage,
        })
        process.exit(1)
    })

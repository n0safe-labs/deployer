import '@deployer/shared/core/observability/register'
import 'reflect-metadata'
import '@orpc/effect/extensions/effect'
// The oRPC context augmentation (`context.request`, `context.auth`), imported for
// its side effect and as `@/core/...` so it is the SAME module identity the shared
// code resolves. The package name would load a second copy.
import '@deployer/shared/core/orpc/context'
// Adds `effect/context` to `DefaultInitialContext` for `.effect()` handlers.

import { logger } from '@n0safe-labs/logger'

import { apiServicePort } from '@deployer/env'
import {
    analyticsContract,
    identityContract,
    identityGovernanceInternalContract,
    identityInternalReadsContract,
    identityNotificationsInternalContract,
    identityWorkerTasksContract,
} from '@deployer/identity-contracts'
import { joinServiceMeshOnNode } from '@deployer/mesh-service'
import { assertRequirementsMet } from '@deployer/nest-effect'
import { waitForGate } from '@deployer/orchestrator'
import { tenantEdge } from '@deployer/shared/core/modules/tenant/tenant-context'
import {
    DEPENDENCIES,
    DependencyNotReadyError,
    bootstrapApiServer,
    createGateWaitLog,
    getBootId,
} from '@deployer/shared/server'

import { IdentityServiceModule } from './app.module'

import type { Server } from 'node:http'

/**
 * The identity service's process entry point.
 *
 * The port comes from the SHARED CATALOG (`apiServicePort("identity")`) rather than a
 * literal: the same catalog decides where the orchestrator schedules this service
 * and where the BFF calls it, so a service cannot listen on one port and be
 * addressed on another.
 */
const PORT = apiServicePort('identity')
const NAME = 'svc-identity'
const appLog = logger.scope(NAME)
const workerProcessRole = process.env.DEPLOYER_PROCESS_ROLE
const workerScope = process.env.DEPLOYER_WORKER_SCOPE
if (workerProcessRole === 'worker' || workerScope !== undefined) {
    appLog.error(
        'svc-identity is API-only; identity worker tasks run through the internal worker-task contract from @deployer/worker-delivery and @deployer/worker-maintenance',
        { app: NAME, workerProcessRole, workerScope }
    )
    process.exit(1)
}

/**
 * The strict requirement gate: the root only compiles when every `[controller, services]` pair forwarded from its
 * domain modules is resolved. A missing provider names both the controller and the service on this line.
 */
const rootModule = assertRequirementsMet(IdentityServiceModule)

/**
 * Reads and writes the global Postgres. Redis is required: this service's
 * queues/coordination run through it.
 */
const gateUrl = process.env.ORCHESTRATOR_URL

void (
    gateUrl === undefined
        ? bootstrapApiServer({
              rootModule,
              port: PORT,
              name: NAME,
              dependencies: DEPENDENCIES.platform,
              // The active organization rides the internal header the BFF forwards; a direct
              // call without one falls back to the default organization.
              edge: [tenantEdge()],
          })
        : waitForGate({
              baseUrl: gateUrl,
              service: 'identity',
              log: createGateWaitLog(NAME),
          }).then(() =>
              bootstrapApiServer({
                  rootModule,
                  port: PORT,
                  name: NAME,
                  dependencies: DEPENDENCIES.platform,
                  edge: [tenantEdge()],
              })
          )
)
    .then((app) => {
        // The port is bound and the dependencies are proven: take the service onto the mesh of its node, if it has an agent.
        const membership = joinServiceMeshOnNode({
            service: 'identity',
            port: PORT,
            server: app.getHttpServer() as Server,
            contracts: [
                identityContract,
                analyticsContract,
                identityGovernanceInternalContract,
                identityInternalReadsContract,
                identityNotificationsInternalContract,
                identityWorkerTasksContract,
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

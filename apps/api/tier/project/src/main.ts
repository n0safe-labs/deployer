import '@deployer/shared/core/observability/register'
import 'reflect-metadata'
import '@orpc/effect/extensions/effect'
// The oRPC context augmentation (`context.request`, `context.auth`), imported for
// its side effect and as `@/core/...` so it is the SAME module identity the shared
// code resolves. The package name would load a second copy.
import '@deployer/shared/core/orpc/context'

import { logger } from '@n0safe-labs/logger'

import { apiServicePort } from '@deployer/env'
import { joinServiceMeshOnNode } from '@deployer/mesh-service'
import { assertRequirementsMet } from '@deployer/nest-effect'
import { waitForGate } from '@deployer/orchestrator'
import {
    projectInternalContract,
    projectInternalReadsContract,
    projectServiceContract,
    projectWorkerTasksContract,
} from '@deployer/project-contracts'
import { tenantEdge } from '@deployer/shared/core/modules/tenant/tenant-context'
import {
    DEPENDENCIES,
    DependencyNotReadyError,
    bootstrapApiServer,
    createGateWaitLog,
    getBootId,
} from '@deployer/shared/server'

import { ProjectServiceModule } from './app.module'

import type { Server } from 'node:http'

if (
    process.env.DEPLOYER_PROCESS_ROLE === 'worker' ||
    process.env.DEPLOYER_WORKER_SCOPE !== undefined
) {
    throw new Error(
        'svc-project main.ts is API-only; run the reconciliation worker (@deployer/worker-reconciliation) instead.'
    )
}

/**
 * The project service's process entry point.
 *
 * The port comes from the SHARED CATALOG (`apiServicePort("project")`) rather than a
 * literal: the same catalog decides where the orchestrator schedules this service
 * and where the BFF calls it, so a service cannot listen on one port and be
 * addressed on another.
 */
const PORT = apiServicePort('project')
const NAME = 'svc-project'
const appLog = logger.scope(NAME)

/**
 * Reads and writes the global Postgres.
 * No Redis: declaring it would make the service un-startable for a dependency it never uses.
 */
/**
 * The strict requirement gate: the root only compiles when every `[controller, services]` pair forwarded from
 * `ProjectServiceModule` is resolved. A missing provider names both the controller and the service on this line.
 */
const rootModule = assertRequirementsMet(ProjectServiceModule)

const gateUrl = process.env.ORCHESTRATOR_URL

void (
    gateUrl === undefined
        ? bootstrapApiServer({
              rootModule,
              port: PORT,
              name: NAME,
              dependencies: DEPENDENCIES.database,
              // The active organization rides the internal header the BFF forwards; a direct
              // call without one falls back to the default organization.
              edge: [tenantEdge()],
          })
        : waitForGate({
              baseUrl: gateUrl,
              service: 'project',
              log: createGateWaitLog(NAME),
          }).then(() =>
              bootstrapApiServer({
                  rootModule,
                  port: PORT,
                  name: NAME,
                  dependencies: DEPENDENCIES.database,
                  edge: [tenantEdge()],
              })
          )
)
    .then((app) => {
        // The port is bound and the dependencies are proven: take the service onto the mesh of its node, if it has an agent.
        const membership = joinServiceMeshOnNode({
            service: 'project',
            port: PORT,
            server: app.getHttpServer() as Server,
            contracts: [
                projectServiceContract,
                projectInternalContract,
                projectInternalReadsContract,
                projectWorkerTasksContract,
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

import '@deployer/shared/core/observability/register'
import 'reflect-metadata'
import '@orpc/effect/extensions/effect'
// The oRPC context augmentation (`context.request`, `context.auth`), imported for
// its side effect and as `@/core/...` so it is the SAME module identity the
// shared code resolves. The package name would load a second copy.
import '@deployer/shared/core/orpc/context'

import { logger } from '@n0safe-labs/logger'

import { apiServicePort } from '@deployer/env'
import { jobsInternalContract } from '@deployer/jobs-contracts'
import { joinServiceMeshOnNode } from '@deployer/mesh-service'
import { assertRequirementsMet } from '@deployer/nest-effect'
import { waitForGate } from '@deployer/orchestrator'
import {
    DEPENDENCIES,
    DependencyNotReadyError,
    bootstrapApiServer,
    createGateWaitLog,
    getBootId,
} from '@deployer/shared/server'

import { JobsServiceModule } from './app.module'

import type { Server } from 'node:http'

/**
 * The jobs service's process entry point.
 *
 * The port comes from the SHARED CATALOG (`apiServicePort("jobs")`) rather than
 * a literal: the same catalog decides where the orchestrator schedules this
 * service and where the BFF calls it.
 */
const PORT = apiServicePort('jobs')
const NAME = 'svc-jobs'
const appLog = logger.scope(NAME)

/**
 * The strict check, before a single provider is built.
 *
 * `assertRequirementsMet` is a type gate: it accepts a module only when every
 * `[controller, services]` pair its subtree forwarded is resolved.
 */
const rootModule = assertRequirementsMet(JobsServiceModule)

// Database-only readiness (`DEPENDENCIES.database`): the service reads the
// database and does not declare Redis.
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
              service: 'jobs',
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
        // The port is bound and the dependencies are proven: take the service onto the mesh of its node, if it has an agent.
        const membership = joinServiceMeshOnNode({
            service: 'jobs',
            port: PORT,
            server: app.getHttpServer() as Server,
            contracts: [jobsInternalContract] as never,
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

import '@deployer/shared/core/observability/register'
import 'reflect-metadata'
import '@orpc/effect/extensions/effect'
// The oRPC context augmentation (`context.request`, `context.auth`), imported for
// its side effect and as `@/core/...` so it is the SAME module identity the
// shared code resolves. The package name would load a second copy.
import '@deployer/shared/core/orpc/context'
// Adds `effect/context` to `DefaultInitialContext` for `.effect()` handlers.

import { logger } from '@n0safe-labs/logger'

import { agentContract } from '@deployer/agent-contracts'
import { apiServicePort } from '@deployer/env'
import { joinServiceMeshOnNode } from '@deployer/mesh-service'
import { assertRequirementsMet } from '@deployer/nest-effect'
import { waitForGate } from '@deployer/orchestrator'
import { serviceAuthContextEdge } from '@deployer/shared/core/modules/auth/service-auth/service-auth-context.edge'
import { tenantEdge } from '@deployer/shared/core/modules/tenant/tenant-context'
import {
    DEPENDENCIES,
    DependencyNotReadyError,
    bootstrapApiServer,
    createGateWaitLog,
    getBootId,
} from '@deployer/shared/server'

import { AgentServiceModule } from './app.module'

import type { Server } from 'node:http'

/**
 * The agent service's process entry point.
 *
 * The port comes from the SHARED CATALOG (`apiServicePort('agent')`) rather than
 * a literal: the same catalog decides where the orchestrator schedules this
 * service and where its callers address it.
 */
const PORT = apiServicePort('agent')
const NAME = 'svc-agent'
const appLog = logger.scope(NAME)

/** The strict check, before a single provider is built. */
const rootModule = assertRequirementsMet(AgentServiceModule)

const gateUrl = process.env.ORCHESTRATOR_URL

void (
    gateUrl === undefined
        ? bootstrapApiServer({
              rootModule,
              port: PORT,
              name: NAME,
              dependencies: DEPENDENCIES.none,
              edge: [tenantEdge(), serviceAuthContextEdge()],
          })
        : waitForGate({
              baseUrl: gateUrl,
              service: 'agent',
              log: createGateWaitLog(NAME),
          }).then(() =>
              bootstrapApiServer({
                  rootModule,
                  port: PORT,
                  name: NAME,
                  dependencies: DEPENDENCIES.none,
                  edge: [tenantEdge(), serviceAuthContextEdge()],
              })
          )
)
    .then((app) => {
        // The port is bound and the dependencies are proven: take the service onto the mesh of its node, if it has an agent.
        const membership = joinServiceMeshOnNode({
            service: 'agent',
            port: PORT,
            server: app.getHttpServer() as Server,
            contracts: [agentContract] as never,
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

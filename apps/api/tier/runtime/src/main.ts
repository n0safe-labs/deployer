import '@deployer/shared/core/observability/register'
import 'reflect-metadata'
import '@orpc/effect/extensions/effect'
// The oRPC context augmentation (`context.request`, `context.auth`), imported for
// its side effect and as `@/core/...` so it is the SAME module identity the shared
// code resolves. The package name would load a second copy.
import '@deployer/shared/core/orpc/context'
// Adds `effect/context` to `DefaultInitialContext` for `.effect()` handlers.

import { apiServicePort } from '@deployer/env'
import { assertRequirementsMet } from '@deployer/nest-effect'
import { waitForGate } from '@deployer/orchestrator'
import { tenantEdge } from '@deployer/shared/core/modules/tenant/tenant-context'
import {
    DEPENDENCIES,
    DependencyNotReadyError,
    bootstrapApiServer,
} from '@deployer/shared/server'

import { RuntimeServiceModule } from './app.module'
import { joinRuntimeMesh } from './core/mesh/join-runtime-mesh'

import type { Server } from 'node:http'

/**
 * The runtime service's process entry point.
 *
 * The port comes from the SHARED CATALOG (`apiServicePort("runtime")`) rather than a
 * literal: the same catalog decides where the orchestrator schedules this service
 * and where the BFF calls it, so a service cannot listen on one port and be
 * addressed on another.
 */
const PORT = apiServicePort('runtime')
const NAME = 'svc-runtime'

/**
 * The strict check, before a single provider is built.
 *
 * `assertRequirementsMet` is a type gate: it accepts a module only when every `[controller, services]` pair its
 * subtree forwarded is resolved. A missing provider is a compile error on this line, naming the controller and the
 * services, instead of a 500 on the first request.
 */
const rootModule = assertRequirementsMet(RuntimeServiceModule)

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
        : waitForGate({ baseUrl: gateUrl, service: 'runtime' }).then(() =>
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
        // The port is bound and the dependencies are proven: take the runtime into the mesh of its node, if it has an agent.
        const membership = joinRuntimeMesh(app)
        ;(app.getHttpServer() as Server).once(
            'close',
            () => void membership?.stop()
        )
    })
    .catch((error: unknown) => {
        // A missing dependency is a KNOWN, reportable condition — not an unhandled boot
        // crash. Exit 5 (the documented "dependency unavailable" code) so the
        // orchestrator and the swarm branch on it without parsing a stack trace.
        if (error instanceof DependencyNotReadyError) {
            console.error(error.message)
            process.exit(5)
        }
        console.error(error)
        process.exit(1)
    })

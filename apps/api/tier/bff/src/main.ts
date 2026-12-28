import '@deployer/shared/core/observability/register'
import 'reflect-metadata'
// The oRPC context augmentation (`context.request`, `context.auth`) — imported for its side
// effect, and imported as `@/core/...` so it is the SAME module identity the shared code
// resolves. Importing it by the package name would load a second copy and leave this app's
// handlers typed against an un-augmented context.
import '@/core/orpc/context'

import { logger } from '@n0safe-labs/logger'

import { waitForGate } from '@deployer/orchestrator'
import { serviceAuthContextEdge } from '@deployer/shared/core/modules/auth/service-auth/service-auth-context.edge'
import { tenantEdge } from '@deployer/shared/core/modules/tenant/tenant-context'
import {
    bootstrapApiServer,
    createGateWaitLog,
    DependencyNotReadyError,
    DEPENDENCIES,
    getBootId,
} from '@deployer/shared/server'

import { BffModule } from './bff.module'
import { previewWakePageHandler } from './clients/preview-wake.edge'
import { webhookProxyHandler } from './clients/webhook-proxy.edge'

if (
    process.env.DEPLOYER_PROCESS_ROLE === 'worker' ||
    process.env.DEPLOYER_WORKER_SCOPE !== undefined
) {
    throw new Error(
        'svc-bff main.ts is API-only; run the standalone platform worker (@deployer/worker-maintenance) instead.'
    )
}

/**
 * bff's process entry point.
 *
 * It listens beside the old BFF (3005), on its own port, so both can run against the same
 * services during the migration. At the cutover it takes over the old BFF's port and hostname.
 */
const PORT = Number(process.env.BFF_PORT ?? 3007)

const gateUrl = process.env.ORCHESTRATOR_URL
const bootId = getBootId()
const bffLog = logger.scope('bff')
const gateLog = createGateWaitLog('bff', { bootId })

const start = () =>
    bootstrapApiServer({
        rootModule: BffModule,
        port: PORT,
        name: 'bff',
        dependencies: DEPENDENCIES.platform,
        // Binds the CALLER's credentials to the request, so every fan-out the edge makes is made
        // as them. A plain function, not a Nest middleware: see `service-auth-context.edge.ts`.
        // The proxy runs before every parser: a provider's signed body must reach the fleet as it arrived.
        preHandlers: [webhookProxyHandler(), previewWakePageHandler()],
        // The tenant is seeded before the caller's identity: every fan-out the
        // auth edge makes happens on behalf of the organization the browser
        // selected, and the BFF forwards it as `x-organization-id`.
        edge: [tenantEdge(), serviceAuthContextEdge()],
    })

void (
    gateUrl === undefined
        ? start()
        : waitForGate({ baseUrl: gateUrl, service: 'bff', log: gateLog }).then(
              start
          )
).catch((error: unknown) => {
    // A missing dependency is a KNOWN, reportable condition — exit 5 (the documented
    // "dependency unavailable" code) so the orchestrator branches on it without parsing a stack.
    const errorName = error instanceof Error ? error.name : typeof error
    const errorMessage = (
        error instanceof Error ? error.message : String(error)
    ).slice(0, 500)
    if (error instanceof DependencyNotReadyError) {
        bffLog.error(errorMessage, {
            app: 'bff',
            bootId,
            errorName,
            errorMessage,
        })
        process.exit(5)
    }
    bffLog.error('boot failed', {
        app: 'bff',
        bootId,
        errorName,
        errorMessage,
    })
    process.exit(1)
})

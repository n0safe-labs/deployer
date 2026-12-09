import '@deployer/shared/core/observability/register'
import 'reflect-metadata'
// The oRPC context augmentation (`context.request`, `context.auth`) — imported for its side
// effect, and imported as `@/core/...` so it is the SAME module identity the shared code
// resolves. Importing it by the package name would load a second copy and leave this app's
// handlers typed against an un-augmented context.
import '@/core/orpc/context'

import { waitForGate } from '@deployer/orchestrator'
import { tenantEdge } from '@deployer/shared/core/modules/tenant/tenant-context'
import {
    bootstrapApiServer,
    DependencyNotReadyError,
    DEPENDENCIES,
} from '@deployer/shared/server'

import { BffModule } from './bff.module'
import { previewWakePageHandler } from './clients/preview-wake.edge'
import { serviceAuthContextEdge } from './clients/service-auth-context.edge'
import { webhookProxyHandler } from './clients/webhook-proxy.edge'

/**
 * bff's process entry point.
 *
 * It listens beside the old BFF (3005), on its own port, so both can run against the same
 * services during the migration. At the cutover it takes over the old BFF's port and hostname.
 */
const PORT = Number(process.env.BFF_PORT ?? 3007)

const gateUrl = process.env.ORCHESTRATOR_URL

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
        : waitForGate({ baseUrl: gateUrl, service: 'bff' }).then(start)
).catch((error: unknown) => {
    // A missing dependency is a KNOWN, reportable condition — exit 5 (the documented
    // "dependency unavailable" code) so the orchestrator branches on it without parsing a stack.
    if (error instanceof DependencyNotReadyError) {
        console.error(error.message)
        process.exit(5)
    }
    console.error(error)
    process.exit(1)
})

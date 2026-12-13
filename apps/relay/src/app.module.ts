import { ORPCModule } from '@orpc/nest'

import {
    configureBoundary,
    createModuleContext,
    EffectHost,
    EffectHostModule,
    EffectRuntimeModule,
} from '@deployer/nest-effect'

import { RelayConfigModule } from './config/relay-config.module'
import { RelayHealthModule } from './health/relay-health.module'
import { RelayMetricsModule } from './metrics/relay-metrics.module'
import { RelayOpsModule } from './ops/relay-ops.module'
import { RelaySessionModule } from './session/relay-session.module'
import { RelayTunnelRegistryModule } from './tunnel/registry/relay-tunnel-registry.module'
import { RelayTunnelModule } from './tunnel/relay-tunnel.module'

import type { RelayHttpRequest, RelayHttpResponse } from './relay-context'
import type { ExecutionContext } from '@nestjs/common'
import type { DefaultInitialContext } from '@orpc/server'

/**
 * The request boundary shared by every `.effect()` procedure. The relay has no
 * platform domain errors; typed failures are oRPC errors and a defect becomes a
 * correlation id, never a payload echo.
 */
configureBoundary({ service: 'relay', passThroughFailures: true })

/**
 * The relay root.
 *
 * Nest owns DI, lifecycle and the HTTP listener; oRPC owns every product wire
 * surface. There is no platform module here on purpose: no auth database, no
 * Docker, no `node_config`, no `@deployer/shared`.
 */
export class RelayModule extends createModuleContext({
    imports: [
        EffectRuntimeModule,
        EffectHostModule,
        RelayConfigModule,
        RelayMetricsModule,
        RelayTunnelRegistryModule,
        RelaySessionModule,
        RelayTunnelModule,
        RelayOpsModule,
        RelayHealthModule,
        ORPCModule.forRootAsync({
            useFactory: (host: EffectHost['Service']) => ({
                context: (
                    executionContext: ExecutionContext
                ): DefaultInitialContext => {
                    const http = executionContext.switchToHttp()
                    return {
                        request: http.getRequest<RelayHttpRequest>(),
                        response: http.getResponse<RelayHttpResponse>(),
                        'effect/context': host.contextFor(
                            executionContext.getClass()
                        ),
                    }
                },
            }),
            inject: [EffectHost],
        }),
    ],
}) {}

export { RelayModule as AppModule }

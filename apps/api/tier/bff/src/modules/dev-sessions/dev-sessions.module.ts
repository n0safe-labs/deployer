import { createModuleContext } from '@deployer/nest-effect'
import { devSessionsContract } from '@deployer/runtime-contracts/modules/dev-sessions/index'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { DevSessionsController } from './controllers/dev-sessions.controller'
import { DevSessionsRuntimePort } from './dev-sessions.ports'
import { DevSessionsService } from './services/dev-sessions.service'

import type { DevSessionsRuntimeClient } from './dev-sessions.ports'

/**
 * Dev sessions — the dashboard's development-environment procedures.
 *
 * Declares the client it consumes (visibility follows Nest: siblings' providers are not
 * borrowed). The typed runtime client comes from the `@Global()` `ServiceClientModule`
 * registry; the port is the structural seam the service and its specs use.
 *
 * ── THE ACTOR RIDES THE FORWARDED CREDENTIALS ───────────────────────────────
 * The runtime contract bodies carry no actor field: the factory strips the
 * port's `actor` argument before the wire call, because the caller's identity
 * already rides the forwarded auth headers (`serviceAuthHeaders`) and the
 * runtime controller reads it from `context.auth`. The port keeps the actor
 * explicit so the BFF service can never fight over who the caller is.
 * `baseImageTag` likewise maps to the contract's pinned `imageTag` base.
 */
export class DevSessionsModule extends createModuleContext({
    controllers: [DevSessionsController],
    providers: [
        {
            provide: DevSessionsRuntimePort,
            useFactory: (registry: ServiceClientRegistry) => {
                const client = registry.effectFor(
                    'runtime',
                    devSessionsContract
                ) as unknown as {
                    // Body-only procedures take the body flat (releases pattern:
                    // `deployments.trigger({ serviceId, ... })`).
                    readonly startDevSession: (input: {
                        readonly serviceId: string
                        readonly projectId?: string | null
                        readonly imageTag?: string
                    }) => ReturnType<DevSessionsRuntimeClient['start']>
                    readonly stopDevSession: (input: {
                        readonly serviceId: string
                        readonly sessionId?: string
                    }) => ReturnType<DevSessionsRuntimeClient['stop']>
                    readonly heartbeatDevSession: (input: {
                        readonly sessionId: string
                        readonly token: string
                    }) => ReturnType<DevSessionsRuntimeClient['heartbeat']>
                    readonly getDevSession: (input: {
                        readonly query: { readonly serviceId: string }
                    }) => ReturnType<DevSessionsRuntimeClient['current']>
                    readonly getDevSessionHistory: (input: {
                        readonly query: {
                            readonly serviceId: string
                            readonly sessionId: string
                            readonly limit?: number
                        }
                    }) => ReturnType<DevSessionsRuntimeClient['history']>
                    readonly getServiceEnvironmentCapability: (input: {
                        readonly query: {
                            readonly serviceId: string
                            readonly environment: string
                        }
                    }) => ReturnType<DevSessionsRuntimeClient['getCapability']>
                    readonly setServiceEnvironmentCapability: (input: {
                        readonly serviceId: string
                        readonly environment: string
                        readonly kind: string
                        readonly enabled: boolean
                        readonly allowDeployment: boolean
                        readonly allowPreview: boolean
                        readonly allowDevSession: boolean
                    }) => ReturnType<DevSessionsRuntimeClient['setCapability']>
                }
                const runtime: DevSessionsRuntimeClient = {
                    start: ({
                        actor: _actor,
                        baseImageTag,
                        projectId,
                        serviceId,
                    }) =>
                        client.startDevSession({
                            serviceId,
                            ...(projectId === undefined ? {} : { projectId }),
                            ...(baseImageTag === undefined
                                ? {}
                                : { imageTag: baseImageTag }),
                        }),
                    stop: ({ actor: _actor, reason: _reason, serviceId }) =>
                        client.stopDevSession({ serviceId }),
                    heartbeat: ({ actor: _actor, sessionId, token }) =>
                        client.heartbeatDevSession({ sessionId, token }),
                    current: ({ actor: _actor, serviceId }) =>
                        client.getDevSession({ query: { serviceId } }),
                    history: ({ actor: _actor, serviceId, sessionId, limit }) =>
                        client.getDevSessionHistory({
                            query: {
                                serviceId,
                                sessionId,
                                ...(limit === undefined ? {} : { limit }),
                            },
                        }),
                    getCapability: ({
                        actor: _actor,
                        environment,
                        serviceId,
                    }) =>
                        client.getServiceEnvironmentCapability({
                            query: { serviceId, environment },
                        }),
                    setCapability: ({
                        actor: _actor,
                        allowDeployment,
                        allowDevSession,
                        allowPreview,
                        enabled,
                        environment,
                        kind,
                        serviceId,
                    }) =>
                        client.setServiceEnvironmentCapability({
                            serviceId,
                            environment,
                            kind,
                            enabled,
                            allowDeployment,
                            allowPreview,
                            allowDevSession,
                        }),
                }
                return runtime
            },
            inject: [ServiceClientRegistry],
        },
        { provide: DevSessionsService, useClass: DevSessionsService.live },
    ],
}) {}

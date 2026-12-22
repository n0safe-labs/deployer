import { Context, Effect, Result } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import { ProcessEnginePort } from './runtime-app.g04.engine'
import {
    RuntimeAppPortsService,
    type RuntimeAppPortsRequirements,
} from './runtime-app.ports.service'
import { RuntimeAppSidecarsRepository } from './runtime-app.sidecars.repository'
import type {
    RuntimeAppSidecarPatch,
    RuntimeAppSidecarRecord,
} from './runtime-app.sidecars.rules'

/**
 * H04 Feature 5 expiry GC: active sidecars past `expiresAt` are stopped/removed
 * from the engine and persisted as stopped with `ttl_expired`; public port
 * publications past `expiresAt` revoke their route (persisting any revoke
 * refusal), release the node port lease and become `expired`.
 *
 * H02 GC hook: `RuntimeAppGcService.run` (owned by H02) may invoke
 * `RuntimeAppH04GcService.tick(now)` after its port-lease sweep to include
 * sidecar/publication expiry in the same scheduled GC cycle. H04 does not edit
 * H02 GC files.
 */
export type RuntimeAppH04GcServiceRequirements =
    | RuntimeAppSidecarsRepository
    | ProcessEnginePort
    | RuntimeAppPortsService
    | RuntimeAppPortsRequirements

export type RuntimeAppH04GcServiceOptions = {
    readonly now?: () => Date
}

export type RuntimeAppH04GcTickResult = {
    readonly tickedAt: string
    readonly sidecarsExpired: number
    readonly portsExpired: number
    readonly portsRevoked: number
    readonly portsRevokeRefused: number
}

export type RuntimeAppH04GcServiceShape = {
    readonly tick: (
        now?: Date
    ) => Effect.Effect<
        RuntimeAppH04GcTickResult,
        RuntimeAppG03ServiceError,
        RuntimeAppH04GcServiceRequirements
    >
}

function storeCall<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03UnavailableError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) =>
            cause instanceof RuntimeAppG03UnavailableError
                ? cause
                : new RuntimeAppG03UnavailableError(
                      'runtime_store_unavailable'
                  ),
    })
}

export function claimsForH04SidecarRow(
    row: RuntimeAppSidecarRecord
): WorkloadAssertionClaims {
    return {
        v: 1,
        kind: 'workload-delegation',
        aud: 'runtime',
        sub: row.workloadId,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        node: row.nodeId,
        projectId: row.projectId ?? '00000000-0000-0000-0000-000000000000',
        organizationId: row.organizationId,
        environment: row.environment ?? '',
        environmentId:
            row.environmentId ?? '00000000-0000-0000-0000-000000000000',
        scopes: [],
        act: 'node-agent',
        jti: 'h04gc',
        requestId: 'h04gc',
        traceparent: null,
        iat: 0,
        exp: 0,
    }
}

export class RuntimeAppH04GcService extends Context.Service<
    RuntimeAppH04GcService,
    RuntimeAppH04GcServiceShape
>()('runtime/RuntimeAppH04GcService') {
    static readonly live = class RuntimeAppH04GcServiceImpl implements RuntimeAppH04GcServiceShape {
        private readonly nowOverride: (() => Date) | undefined

        constructor(options: RuntimeAppH04GcServiceOptions = {}) {
            this.nowOverride = options.now
        }

        tick(
            nowInput?: Date
        ): Effect.Effect<
            RuntimeAppH04GcTickResult,
            RuntimeAppG03ServiceError,
            RuntimeAppH04GcServiceRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppSidecarsRepository
                const portsService = yield* RuntimeAppPortsService
                const engine = yield* ProcessEnginePort
                const now =
                    nowInput ?? (this.nowOverride ?? (() => new Date()))()
                const expiredSidecars = yield* storeCall(() =>
                    repository.listExpiredSidecars(now, 100)
                )
                let sidecarsExpired = 0
                for (const row of expiredSidecars) {
                    const claims = claimsForH04SidecarRow(row)
                    let engineRemoved = false
                    if (row.containerId !== null) {
                        const removed = yield* Effect.result(
                            Effect.tryPromise({
                                try: async (signal) => {
                                    signal.throwIfAborted()
                                    const result = await engine.removeProcess(
                                        row.containerId!,
                                        {
                                            force: true,
                                        }
                                    )
                                    signal.throwIfAborted()
                                    return result
                                },
                                catch: (cause) => cause,
                            })
                        )
                        engineRemoved = Result.isSuccess(removed)
                    }
                    const patch: RuntimeAppSidecarPatch = {
                        status: 'stopped',
                        containerId: null,
                        stoppedAt: now,
                        lastError: 'ttl_expired',
                        updatedAt: now,
                    }
                    const updated = yield* storeCall(() =>
                        repository.updateSidecar(claims, row.id, patch)
                    )
                    if (updated === null) continue
                    sidecarsExpired += 1
                    yield* Effect.promise(() =>
                        repository
                            .recordAudit({
                                claims,
                                action: 'gc.sidecar.expired',
                                resourceType: 'runtime_sidecar',
                                resourceId: row.id,
                                outcome: 'allowed',
                                reason: 'ttl_expired',
                                metadata: {
                                    previousStatus: row.status,
                                    containerId: row.containerId,
                                    engineRemoved,
                                },
                                createdAt: now,
                            })
                            .catch(() => undefined)
                    )
                }
                const portResult = yield* portsService.expireDue(now)
                return {
                    tickedAt: now.toISOString(),
                    sidecarsExpired,
                    portsExpired: portResult.expired,
                    portsRevoked: portResult.revoked,
                    portsRevokeRefused: portResult.revokeRefused,
                }
            })
        }
    }
}

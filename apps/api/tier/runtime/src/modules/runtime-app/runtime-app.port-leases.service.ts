import { Context, Effect, Result } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import { ProcessEnginePort } from './runtime-app.g04.engine'
import { RuntimeAppG04Repository } from './runtime-app.g04.repository'
import {
    processIdentityFromClaims,
    randomId,
    type RuntimePortLeaseRecord,
} from './runtime-app.g04.rules'

export type RuntimeAppPortLeasesRequirements =
    RuntimeAppG04Config | RuntimeAppG04Repository | ProcessEnginePort

export type AllocatePortLeaseInput = {
    readonly nodeId: string
    readonly port: number
    readonly protocol: 'tcp' | 'udp'
    readonly processId?: string | null
    readonly expiresAt?: Date | null
    readonly reason?: string | null
}

export type RuntimeAppPortLeasesServiceShape = {
    readonly allocatePortLease: (
        claims: WorkloadAssertionClaims,
        input: AllocatePortLeaseInput
    ) => Effect.Effect<
        RuntimePortLeaseRecord,
        RuntimeAppG03ServiceError,
        RuntimeAppPortLeasesRequirements
    >
    readonly releasePortLease: (
        claims: WorkloadAssertionClaims,
        leaseId: string
    ) => Effect.Effect<
        RuntimePortLeaseRecord,
        RuntimeAppG03ServiceError,
        RuntimeAppPortLeasesRequirements
    >
    readonly gcPortLeases: (
        now?: Date
    ) => Effect.Effect<
        RuntimePortLeaseRecord[],
        RuntimeAppG03ServiceError,
        RuntimeAppPortLeasesRequirements
    >
    readonly findNodeConflicts: (
        nodeId: string,
        port: number,
        protocol: 'tcp' | 'udp'
    ) => Effect.Effect<
        boolean,
        RuntimeAppG03ServiceError,
        RuntimeAppPortLeasesRequirements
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
        catch: () =>
            new RuntimeAppG03UnavailableError('runtime_store_unavailable'),
    })
}

/**
 * Node-scoped runtime port lease allocation/release/GC. Internal helper (not a
 * public procedure): child process specs never publish host ports; future
 * workloads can lease a node port only through this conflict-checked path.
 */
export class RuntimeAppPortLeasesService extends Context.Service<
    RuntimeAppPortLeasesService,
    RuntimeAppPortLeasesServiceShape
>()('runtime/RuntimeAppPortLeasesService') {
    static readonly live = class RuntimeAppPortLeasesServiceImpl implements RuntimeAppPortLeasesServiceShape {
        private readonly nowOverride: (() => Date) | undefined

        constructor(options: { readonly now?: () => Date } = {}) {
            this.nowOverride = options.now
        }

        allocatePortLease(
            claims: WorkloadAssertionClaims,
            input: AllocatePortLeaseInput
        ): Effect.Effect<
            RuntimePortLeaseRecord,
            RuntimeAppG03ServiceError,
            RuntimeAppPortLeasesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                if (
                    !Number.isInteger(input.port) ||
                    input.port < 1 ||
                    input.port > 65535
                ) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_port',
                            'Port must be between 1 and 65535'
                        )
                    )
                }
                const protocol: string = input.protocol
                if (protocol !== 'tcp' && protocol !== 'udp') {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_protocol',
                            'Protocol must be tcp or udp'
                        )
                    )
                }
                if (
                    typeof input.nodeId !== 'string' ||
                    input.nodeId.trim() === ''
                ) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_node',
                            'Node id is required'
                        )
                    )
                }
                const repository = yield* RuntimeAppG04Repository
                const engine = yield* ProcessEnginePort
                const config = yield* RuntimeAppG04Config
                const now = (
                    this.nowOverride ??
                    config.now ??
                    (() => new Date())
                )()
                const existing = yield* storeCall(() =>
                    repository.findActivePortLease({
                        nodeId: input.nodeId,
                        port: input.port,
                        protocol: input.protocol,
                    })
                )
                if (existing !== null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'port_lease_conflict',
                            'Port already has an active lease on this node'
                        )
                    )
                }
                const conflictResult = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result = await engine.findPortConflicts({
                                nodeId: input.nodeId,
                                port: input.port,
                                protocol: input.protocol,
                            })
                            signal.throwIfAborted()
                            return result
                        },
                        catch: () =>
                            new RuntimeAppG03UnavailableError(
                                'engine_unavailable'
                            ),
                    })
                )
                if (Result.isFailure(conflictResult)) {
                    return yield* Effect.fail(conflictResult.failure)
                }
                if (conflictResult.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'node_port_conflict',
                            'Port is already held on the node'
                        )
                    )
                }
                const identity = processIdentityFromClaims(claims)
                const expiresAt =
                    input.expiresAt ?? new Date(now.getTime() + 60 * 60 * 1000)
                const row: RuntimePortLeaseRecord = {
                    id: randomId(),
                    organizationId: identity.organizationId,
                    projectId: identity.projectId,
                    environmentId: claims.environmentId,
                    environment: identity.environment,
                    serviceId: identity.serviceId,
                    deploymentId: identity.deploymentId,
                    workloadId: identity.workloadId,
                    nodeId: input.nodeId,
                    processId: input.processId ?? null,
                    port: input.port,
                    protocol: input.protocol,
                    status: 'active',
                    reason: input.reason ?? null,
                    releasedAt: null,
                    expiresAt,
                    createdAt: now,
                    updatedAt: now,
                }
                const inserted = yield* Effect.result(
                    storeCall(() => repository.insertPortLease(row))
                )
                if (Result.isFailure(inserted)) {
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'port_lease_conflict',
                            'Port lease conflicts with an active lease'
                        )
                    )
                }
                return inserted.success
            })
        }

        releasePortLease(
            claims: WorkloadAssertionClaims,
            leaseId: string
        ): Effect.Effect<
            RuntimePortLeaseRecord,
            RuntimeAppG03ServiceError,
            RuntimeAppPortLeasesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now = (
                    this.nowOverride ??
                    config.now ??
                    (() => new Date())
                )()
                const lease = yield* storeCall(() =>
                    repository.getPortLease(claims, leaseId)
                )
                if (lease === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'port_lease_not_found',
                            'Port lease not found'
                        )
                    )
                }
                if (lease.status !== 'active') return lease
                const released = yield* storeCall(() =>
                    repository.releasePortLease(claims, leaseId, now)
                )
                return (
                    released ?? {
                        ...lease,
                        status: 'released' as const,
                        releasedAt: now,
                        updatedAt: now,
                    }
                )
            })
        }

        gcPortLeases(
            nowInput?: Date
        ): Effect.Effect<
            RuntimePortLeaseRecord[],
            RuntimeAppG03ServiceError,
            RuntimeAppPortLeasesRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppG04Repository
                const config = yield* RuntimeAppG04Config
                const now =
                    nowInput ??
                    (this.nowOverride ?? config.now ?? (() => new Date()))()
                return yield* storeCall(() =>
                    repository.gcExpiredPortLeases(now)
                )
            })
        }

        findNodeConflicts(
            nodeId: string,
            port: number,
            protocol: 'tcp' | 'udp'
        ): Effect.Effect<
            boolean,
            RuntimeAppG03ServiceError,
            RuntimeAppPortLeasesRequirements
        > {
            return Effect.gen(function* () {
                const engine = yield* ProcessEnginePort
                const result = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result = await engine.findPortConflicts({
                                nodeId,
                                port,
                                protocol,
                            })
                            signal.throwIfAborted()
                            return result
                        },
                        catch: () =>
                            new RuntimeAppG03UnavailableError(
                                'engine_unavailable'
                            ),
                    })
                )
                if (Result.isFailure(result)) {
                    return yield* Effect.fail(result.failure)
                }
                return result.success
            })
        }
    }
}

import { Context, Effect, Result } from 'effect'

import {
    type RuntimeAppPortsList,
    type RuntimeAppPortPublication,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import { randomId } from './runtime-app.g04.rules'
import {
    RuntimeAppPortLeasesService,
    type RuntimeAppPortLeasesRequirements,
} from './runtime-app.port-leases.service'
import {
    RuntimeAppPortExposurePort,
    RUNTIME_APP_PORT_EXPOSURE_DEPENDENCY,
    RUNTIME_APP_PORT_EXPOSURE_MANUAL_PATH,
    type RuntimeAppPortExposureOutcome,
    type RuntimeAppPortExposurePortShape,
    type RuntimeAppPortExposureRefusal,
    type RuntimeAppPortExposureRequirements,
    type RuntimeAppPortExposureResult,
    type RuntimeAppPortRevokeResult,
} from './runtime-app.ports.exposure'
import {
    RuntimeAppPortsRepository,
    type RuntimeAppPortsRepositoryShape,
} from './runtime-app.ports.repository'
import {
    RUNTIME_APP_PUBLIC_PORT_ALLOCATE_RATE_WINDOW_MS,
    RUNTIME_APP_PUBLIC_PORT_HOST_DEPENDENCY,
    RUNTIME_APP_PUBLIC_PORT_HOST_MANUAL_PATH,
    composePublicPortUrl,
    normalizePublicHost,
    poolUnavailableRefusal,
    resolveRuntimeAppPortsConfig,
    toRuntimePortPublication,
    validatePortAllocationInput,
    type RuntimeAppPortsConfig,
    type RuntimePortPublicationPatch,
    type RuntimePortPublicationRecord,
} from './runtime-app.ports.rules'

export type RuntimeAppPortsRequirements =
    | RuntimeAppPortsRepository
    | RuntimeAppPortLeasesService
    | RuntimeAppPortExposurePort
    | RuntimeAppPortExposureRequirements
    | RuntimeAppPortLeasesRequirements

export type RuntimeAppPortsServiceOptions = {
    readonly now?: () => Date
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly config?: Partial<RuntimeAppPortsConfig>
}

export type RuntimeAppPortsExpiryResult = {
    readonly expired: number
    readonly revoked: number
    readonly revokeRefused: number
}

export type RuntimeAppPortsServiceShape = {
    readonly listPorts: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeAppPortsList,
        RuntimeAppG03ServiceError,
        RuntimeAppPortsRequirements
    >
    readonly allocatePort: (
        claims: WorkloadAssertionClaims,
        input: unknown,
        idempotencyKey?: string | null
    ) => Effect.Effect<
        RuntimeAppPortPublication,
        RuntimeAppG03ServiceError,
        RuntimeAppPortsRequirements
    >
    readonly exposePort: (
        claims: WorkloadAssertionClaims,
        publicationId: string,
        input?: unknown
    ) => Effect.Effect<
        RuntimeAppPortPublication,
        RuntimeAppG03ServiceError,
        RuntimeAppPortsRequirements
    >
    readonly releasePort: (
        claims: WorkloadAssertionClaims,
        publicationId: string
    ) => Effect.Effect<
        RuntimeAppPortPublication,
        RuntimeAppG03ServiceError,
        RuntimeAppPortsRequirements
    >
    readonly expireDue: (
        now?: Date
    ) => Effect.Effect<
        RuntimeAppPortsExpiryResult,
        RuntimeAppG03ServiceError,
        RuntimeAppPortsRequirements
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

function actorMetadata(
    claims: WorkloadAssertionClaims,
    metadata: Record<string, unknown> | null | undefined
): Record<string, unknown> {
    return {
        ...(metadata ?? {}),
        actorId: claims.sub,
        origin: claims.act,
        nodeId: claims.node,
    }
}

function claimsForRow(
    row: RuntimePortPublicationRecord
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

function cleanMetadata(
    metadata: Record<string, unknown>,
    removeKeys: readonly string[],
    additions: Record<string, unknown> = {}
): Record<string, unknown> {
    const removed = new Set(removeKeys)
    const next: Record<string, unknown> = {}
    for (const [key, value] of Object.entries({ ...metadata, ...additions })) {
        if (!removed.has(key)) next[key] = value
    }
    return next
}

function normalizeIdempotencyKey(
    key: string | null | undefined
): string | null {
    if (typeof key !== 'string') return null
    const trimmed = key.trim()
    return trimmed === '' ? null : trimmed.slice(0, 512)
}

function exposureRefusal(message: string): RuntimeAppPortExposureRefusal {
    return {
        code: 'ingress_provider_unavailable',
        dependency: RUNTIME_APP_PORT_EXPOSURE_DEPENDENCY,
        manualPath: RUNTIME_APP_PORT_EXPOSURE_MANUAL_PATH,
        message,
    }
}

export class RuntimeAppPortsService extends Context.Service<
    RuntimeAppPortsService,
    RuntimeAppPortsServiceShape
>()('runtime/RuntimeAppPortsService') {
    static readonly live = class RuntimeAppPortsServiceImpl implements RuntimeAppPortsServiceShape {
        private readonly nowOverride: (() => Date) | undefined
        private readonly config: RuntimeAppPortsConfig

        constructor(options: RuntimeAppPortsServiceOptions = {}) {
            this.nowOverride = options.now
            const resolved = resolveRuntimeAppPortsConfig(
                options.env ?? process.env
            )
            this.config = {
                pool: options.config?.pool ?? resolved.pool,
                defaultPublicHost:
                    options.config?.defaultPublicHost ??
                    resolved.defaultPublicHost,
                scheme: options.config?.scheme ?? resolved.scheme,
                maxActivePerWorkload:
                    options.config?.maxActivePerWorkload ??
                    resolved.maxActivePerWorkload,
                allocateRateLimitPerMinute:
                    options.config?.allocateRateLimitPerMinute ??
                    resolved.allocateRateLimitPerMinute,
                defaultTtlSeconds:
                    options.config?.defaultTtlSeconds ??
                    resolved.defaultTtlSeconds,
            }
        }

        private now(): Date {
            return (this.nowOverride ?? (() => new Date()))()
        }

        private audit(
            repository: Pick<RuntimeAppPortsRepositoryShape, 'recordAudit'>,
            event: {
                readonly claims: WorkloadAssertionClaims
                readonly action: string
                readonly resourceType: string
                readonly resourceId?: string | null
                readonly outcome: 'allowed' | 'denied' | 'failed'
                readonly reason?: string | null
                readonly metadata?: Record<string, unknown> | null
                readonly createdAt?: Date
            }
        ): Promise<void> {
            return repository
                .recordAudit({
                    claims: event.claims,
                    action: event.action,
                    resourceType: event.resourceType,
                    resourceId: event.resourceId ?? null,
                    outcome: event.outcome,
                    reason: event.reason ?? null,
                    metadata: actorMetadata(event.claims, event.metadata),
                    createdAt: event.createdAt,
                })
                .catch(() => undefined)
        }

        private refuse(
            repository: Pick<RuntimeAppPortsRepositoryShape, 'recordAudit'>,
            claims: WorkloadAssertionClaims,
            action: string,
            error: RuntimeAppG03ServiceError,
            resourceId?: string | null,
            metadata?: Record<string, unknown>
        ): Effect.Effect<never, RuntimeAppG03ServiceError> {
            return Effect.gen({ self: this }, function* () {
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action,
                        resourceType: 'runtime_port_publication',
                        resourceId: resourceId ?? null,
                        outcome: 'denied',
                        reason: error.reason,
                        metadata: metadata ?? null,
                    })
                )
                return yield* Effect.fail(error)
            })
        }

        private callExpose(
            port: RuntimeAppPortExposurePortShape,
            claims: WorkloadAssertionClaims,
            publication: RuntimePortPublicationRecord,
            publicHost: string
        ): Effect.Effect<
            RuntimeAppPortExposureResult,
            never,
            RuntimeAppPortExposureRequirements
        > {
            const failed = (message: string): RuntimeAppPortExposureResult => ({
                ok: false,
                refusal: exposureRefusal(message),
            })
            return Effect.suspend(() => {
                let outcome: RuntimeAppPortExposureOutcome<RuntimeAppPortExposureResult>
                try {
                    outcome = port.expose({ claims, publication, publicHost })
                } catch {
                    return Effect.succeed(
                        failed(
                            'Ingress provider call failed while exposing the public port'
                        )
                    )
                }
                if (Effect.isEffect(outcome)) {
                    return (
                        outcome
                    ).pipe(
                        Effect.catch(() =>
                            Effect.succeed(
                                failed(
                                    'Ingress provider call failed while exposing the public port'
                                )
                            )
                        )
                    )
                }
                return Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await outcome
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () => 'ingress_provider_call_failed' as const,
                }).pipe(
                    Effect.catch(() =>
                        Effect.succeed(
                            failed(
                                'Ingress provider call failed while exposing the public port'
                            )
                        )
                    )
                )
            })
        }

        private callRevoke(
            port: RuntimeAppPortExposurePortShape,
            claims: WorkloadAssertionClaims,
            publication: RuntimePortPublicationRecord
        ): Effect.Effect<
            RuntimeAppPortRevokeResult,
            never,
            RuntimeAppPortExposureRequirements
        > {
            const failed = (message: string): RuntimeAppPortRevokeResult => ({
                ok: false,
                refusal: exposureRefusal(message),
            })
            return Effect.suspend(() => {
                let outcome: RuntimeAppPortExposureOutcome<RuntimeAppPortRevokeResult>
                try {
                    outcome = port.revoke({ claims, publication })
                } catch {
                    return Effect.succeed(
                        failed(
                            'Ingress provider call failed while revoking the public port route'
                        )
                    )
                }
                if (Effect.isEffect(outcome)) {
                    return (
                        outcome
                    ).pipe(
                        Effect.catch(() =>
                            Effect.succeed(
                                failed(
                                    'Ingress provider call failed while revoking the public port route'
                                )
                            )
                        )
                    )
                }
                return Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await outcome
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () => 'ingress_provider_call_failed' as const,
                }).pipe(
                    Effect.catch(() =>
                        Effect.succeed(
                            failed(
                                'Ingress provider call failed while revoking the public port route'
                            )
                        )
                    )
                )
            })
        }

        listPorts(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<
            RuntimeAppPortsList,
            RuntimeAppG03ServiceError,
            RuntimeAppPortsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppPortsRepository
                const now = this.now()
                const rows = yield* storeCall(() =>
                    repository.listPublications(claims)
                )
                const active = yield* storeCall(() =>
                    repository.countActivePublications(claims)
                )
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action: 'network.ports.list',
                        resourceType: 'runtime_port_publication',
                        outcome: 'allowed',
                        metadata: { count: rows.length, active },
                    })
                )
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    publications: rows.map(toRuntimePortPublication),
                    quota: {
                        maxActive: this.config.maxActivePerWorkload,
                        active,
                    },
                    generatedAt: now.toISOString(),
                }
            })
        }

        allocatePort(
            claims: WorkloadAssertionClaims,
            input: unknown,
            idempotencyKey?: string | null
        ): Effect.Effect<
            RuntimeAppPortPublication,
            RuntimeAppG03ServiceError,
            RuntimeAppPortsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppPortsRepository
                const leaseService = yield* RuntimeAppPortLeasesService
                const now = this.now()
                const validation = validatePortAllocationInput(input, {
                    config: this.config,
                    now,
                })
                if (!validation.ok) {
                    const error =
                        validation.kind === 'invalid'
                            ? new RuntimeAppG03InvalidArgumentError(
                                  validation.reason,
                                  validation.message
                              )
                            : new RuntimeAppG03PreconditionError(
                                  validation.refusal.code,
                                  validation.refusal.message,
                                  {
                                      dependency: validation.refusal.dependency,
                                      manualPath: validation.refusal.manualPath,
                                  }
                              )
                    return yield* this.refuse(
                        repository,
                        claims,
                        'network.ports.allocate',
                        error
                    )
                }
                const allocation = validation.allocation
                const key = normalizeIdempotencyKey(idempotencyKey)
                if (key !== null) {
                    const existing = yield* storeCall(() =>
                        repository.findPublicationByIdempotency(claims, key)
                    )
                    if (existing !== null) {
                        if (
                            existing.requestFingerprint !==
                            allocation.fingerprint
                        ) {
                            return yield* this.refuse(
                                repository,
                                claims,
                                'network.ports.allocate',
                                new RuntimeAppG03ConflictError(
                                    'idempotency_conflict',
                                    'Idempotency key was already used with a different request body'
                                ),
                                existing.id
                            )
                        }
                        yield* Effect.promise(() =>
                            this.audit(repository, {
                                claims,
                                action: 'network.ports.allocate',
                                resourceType: 'runtime_port_publication',
                                resourceId: existing.id,
                                outcome: 'allowed',
                                metadata: {
                                    publicationId: existing.id,
                                    publicPort: existing.publicPort,
                                    replay: true,
                                },
                            })
                        )
                        return toRuntimePortPublication(existing)
                    }
                }
                if (allocation.sidecarId !== null) {
                    const sidecarId = allocation.sidecarId
                    const sidecar = yield* storeCall(() =>
                        repository.findOwnedSidecarRef(claims, sidecarId)
                    )
                    if (sidecar === null) {
                        return yield* this.refuse(
                            repository,
                            claims,
                            'network.ports.allocate',
                            new RuntimeAppG03NotFoundError(
                                'sidecar_not_found',
                                'Sidecar not found'
                            ),
                            null,
                            { sidecarId }
                        )
                    }
                    if (sidecar.status === 'removed') {
                        return yield* this.refuse(
                            repository,
                            claims,
                            'network.ports.allocate',
                            new RuntimeAppG03PreconditionError(
                                'sidecar_removed',
                                'Sidecar has been removed'
                            ),
                            sidecar.id
                        )
                    }
                }
                if (allocation.processId !== null) {
                    const processId = allocation.processId
                    const processRef = yield* storeCall(() =>
                        repository.findOwnedProcessRef(claims, processId)
                    )
                    if (processRef === null) {
                        return yield* this.refuse(
                            repository,
                            claims,
                            'network.ports.allocate',
                            new RuntimeAppG03NotFoundError(
                                'process_not_found',
                                'Process not found'
                            ),
                            null,
                            { processId }
                        )
                    }
                }
                const active = yield* storeCall(() =>
                    repository.countActivePublications(claims)
                )
                if (active >= this.config.maxActivePerWorkload) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'network.ports.allocate',
                        new RuntimeAppG03QuotaExceededError(
                            'quota_exceeded',
                            'Public port publication quota exceeded',
                            {
                                limit: this.config.maxActivePerWorkload,
                                active,
                            }
                        )
                    )
                }
                const since = new Date(
                    now.getTime() -
                        RUNTIME_APP_PUBLIC_PORT_ALLOCATE_RATE_WINDOW_MS
                )
                const recent = yield* storeCall(() =>
                    repository.countPublicationsSince(claims, since)
                )
                if (recent >= this.config.allocateRateLimitPerMinute) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'network.ports.allocate',
                        new RuntimeAppG03QuotaExceededError(
                            'rate_limit_exceeded',
                            'Public port allocation rate limit exceeded',
                            {
                                limit: this.config.allocateRateLimitPerMinute,
                                windowSeconds:
                                    RUNTIME_APP_PUBLIC_PORT_ALLOCATE_RATE_WINDOW_MS /
                                    1000,
                            }
                        )
                    )
                }
                const pool = this.config.pool
                if (pool === null) {
                    const refusal = poolUnavailableRefusal()
                    return yield* this.refuse(
                        repository,
                        claims,
                        'network.ports.allocate',
                        new RuntimeAppG03PreconditionError(
                            refusal.code,
                            refusal.message,
                            {
                                dependency: refusal.dependency,
                                manualPath: refusal.manualPath,
                            }
                        )
                    )
                }
                const nodeId = claims.node
                const used = yield* storeCall(() =>
                    repository.findUsedPorts({
                        nodeId,
                        protocol: allocation.protocol,
                        rangeStart: pool.start,
                        rangeEnd: pool.end,
                    })
                )
                const usedSet = new Set<number>(used)
                let lease: {
                    readonly id: string
                    readonly port: number
                } | null = null
                for (
                    let candidate = pool.start;
                    candidate <= pool.end;
                    candidate += 1
                ) {
                    if (usedSet.has(candidate)) continue
                    const allocated = yield* Effect.result(
                        leaseService.allocatePortLease(claims, {
                            nodeId,
                            port: candidate,
                            protocol: allocation.protocol,
                            processId: allocation.processId,
                            expiresAt: allocation.expiresAt,
                            reason: 'public-port',
                        })
                    )
                    if (Result.isSuccess(allocated)) {
                        lease = {
                            id: allocated.success.id,
                            port: allocated.success.port,
                        }
                        break
                    }
                    const failure = allocated.failure
                    if (
                        failure instanceof RuntimeAppG03ConflictError &&
                        (failure.reason === 'port_lease_conflict' ||
                            failure.reason === 'node_port_conflict')
                    ) {
                        usedSet.add(candidate)
                        continue
                    }
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'network.ports.allocate',
                            resourceType: 'runtime_port_publication',
                            outcome: 'failed',
                            reason: failure.reason,
                            metadata: {
                                targetPort: allocation.targetPort,
                                protocol: allocation.protocol,
                            },
                        })
                    )
                    return yield* Effect.fail(failure)
                }
                if (lease === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'network.ports.allocate',
                        new RuntimeAppG03ConflictError(
                            'port_pool_exhausted',
                            'No free public port is available in the configured pool'
                        )
                    )
                }
                const identity = claims
                const publicUrl = composePublicPortUrl({
                    scheme: this.config.scheme,
                    publicHost: allocation.publicHost,
                    publicPort: lease.port,
                })
                const publicationId = randomId()
                const row: RuntimePortPublicationRecord = {
                    id: publicationId,
                    organizationId: identity.organizationId,
                    projectId: identity.projectId,
                    environmentId: identity.environmentId,
                    environment: identity.environment,
                    serviceId: identity.serviceId,
                    deploymentId: identity.deploymentId,
                    workloadId: identity.sub,
                    nodeId,
                    portLeaseId: lease.id,
                    processId: allocation.processId,
                    sidecarId: allocation.sidecarId,
                    targetPort: allocation.targetPort,
                    protocol: allocation.protocol,
                    publicHost: allocation.publicHost,
                    publicPort: lease.port,
                    publicUrl,
                    status: 'allocated',
                    ingressProvider: null,
                    ingressRouteId: null,
                    ingressRouteName: null,
                    refusalCode: null,
                    dependency: null,
                    manualPath: null,
                    routeRevokedAt: null,
                    revokeRefusalCode: null,
                    revokeDependency: null,
                    revokeManualPath: null,
                    expiresAt: allocation.expiresAt,
                    releasedAt: null,
                    idempotencyKey: key,
                    requestFingerprint: allocation.fingerprint,
                    metadata: {},
                    createdAt: now,
                    updatedAt: now,
                }
                const inserted = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result =
                                await repository.insertPublication(row)
                            signal.throwIfAborted()
                            return result
                        },
                        catch: (cause) => cause,
                    })
                )
                if (Result.isFailure(inserted)) {
                    yield* leaseService
                        .releasePortLease(claims, lease.id)
                        .pipe(Effect.ignore)
                    const message =
                        inserted.failure instanceof Error
                            ? inserted.failure.message.toLowerCase()
                            : ''
                    const conflict =
                        message.includes('unique') ||
                        message.includes('conflict') ||
                        message.includes('duplicate')
                    const error = conflict
                        ? new RuntimeAppG03ConflictError(
                              'port_lease_conflict',
                              'Public port publication conflicted with an existing allocation'
                          )
                        : new RuntimeAppG03UnavailableError(
                              'runtime_store_unavailable'
                          )
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'network.ports.allocate',
                            resourceType: 'runtime_port_publication',
                            outcome: 'failed',
                            reason: error.reason,
                            metadata: {
                                publicPort: lease.port,
                                targetPort: allocation.targetPort,
                            },
                        })
                    )
                    return yield* Effect.fail(error)
                }
                const stored = inserted.success
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action: 'network.ports.allocate',
                        resourceType: 'runtime_port_publication',
                        resourceId: stored.id,
                        outcome: 'allowed',
                        metadata: {
                            publicationId: stored.id,
                            leaseId: stored.portLeaseId,
                            publicPort: stored.publicPort,
                            targetPort: stored.targetPort,
                            protocol: stored.protocol,
                        },
                    })
                )
                return toRuntimePortPublication(stored)
            })
        }

        exposePort(
            claims: WorkloadAssertionClaims,
            publicationId: string,
            input: unknown
        ): Effect.Effect<
            RuntimeAppPortPublication,
            RuntimeAppG03ServiceError,
            RuntimeAppPortsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppPortsRepository
                const exposure = yield* RuntimeAppPortExposurePort
                const now = this.now()
                const body =
                    typeof input === 'object' && input !== null
                        ? (input as { readonly publicHost?: unknown })
                        : {}
                let overrideHost: string | null = null
                if (body.publicHost !== undefined && body.publicHost !== null) {
                    if (typeof body.publicHost !== 'string') {
                        return yield* this.refuse(
                            repository,
                            claims,
                            'network.ports.expose',
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_public_host',
                                'Public host must be a hostname'
                            ),
                            publicationId
                        )
                    }
                    overrideHost = normalizePublicHost(body.publicHost)
                    if (overrideHost === null) {
                        return yield* this.refuse(
                            repository,
                            claims,
                            'network.ports.expose',
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_public_host',
                                'Public host must be a valid DNS hostname'
                            ),
                            publicationId
                        )
                    }
                }
                const row = yield* storeCall(() =>
                    repository.findPublication(claims, publicationId)
                )
                if (row === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'network.ports.expose',
                        new RuntimeAppG03NotFoundError(
                            'port_publication_not_found',
                            'Public port publication not found'
                        ),
                        publicationId
                    )
                }
                if (row.status === 'released' || row.status === 'expired') {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'network.ports.expose',
                        new RuntimeAppG03PreconditionError(
                            'port_publication_released',
                            'Public port publication has been released'
                        ),
                        publicationId
                    )
                }
                if (row.status === 'exposed') {
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'network.ports.expose',
                            resourceType: 'runtime_port_publication',
                            resourceId: publicationId,
                            outcome: 'allowed',
                            metadata: { alreadyExposed: true },
                        })
                    )
                    return toRuntimePortPublication(row)
                }
                const publicHost = overrideHost ?? row.publicHost
                if (publicHost === null || publicHost === '') {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'network.ports.expose',
                        new RuntimeAppG03PreconditionError(
                            'public_host_unavailable',
                            'Public host is unavailable for this publication',
                            {
                                dependency:
                                    RUNTIME_APP_PUBLIC_PORT_HOST_DEPENDENCY,
                                manualPath:
                                    RUNTIME_APP_PUBLIC_PORT_HOST_MANUAL_PATH,
                            }
                        ),
                        publicationId
                    )
                }
                const effectiveRow =
                    overrideHost === null || overrideHost === row.publicHost
                        ? row
                        : {
                              ...row,
                              publicHost: overrideHost,
                              publicUrl: composePublicPortUrl({
                                  scheme: this.config.scheme,
                                  publicHost: overrideHost,
                                  publicPort: row.publicPort,
                              }),
                          }
                const result = yield* this.callExpose(
                    exposure,
                    claims,
                    effectiveRow,
                    publicHost
                )
                if (!result.ok) {
                    const refusal = result.refusal
                    const patch: RuntimePortPublicationPatch = {
                        ...(effectiveRow.publicHost !== row.publicHost
                            ? {
                                  publicHost: effectiveRow.publicHost,
                                  publicUrl: effectiveRow.publicUrl,
                              }
                            : {}),
                        status: 'refused',
                        refusalCode: refusal.code,
                        dependency: refusal.dependency,
                        manualPath: refusal.manualPath,
                        metadata: cleanMetadata(row.metadata, [], {
                            refusalMessage: refusal.message,
                        }),
                        updatedAt: now,
                    }
                    yield* storeCall(() =>
                        repository.updatePublication(
                            claims,
                            publicationId,
                            patch
                        )
                    )
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'network.ports.expose',
                            resourceType: 'runtime_port_publication',
                            resourceId: publicationId,
                            outcome: 'denied',
                            reason: refusal.code,
                            metadata: {
                                dependency: refusal.dependency,
                                manualPath: refusal.manualPath,
                            },
                        })
                    )
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            'ingress_provider_unavailable',
                            refusal.message,
                            {
                                dependency: refusal.dependency,
                                manualPath: refusal.manualPath,
                            }
                        )
                    )
                }
                const patch: RuntimePortPublicationPatch = {
                    ...(effectiveRow.publicHost !== row.publicHost
                        ? {
                              publicHost: effectiveRow.publicHost,
                              publicUrl: effectiveRow.publicUrl,
                          }
                        : {}),
                    status: 'exposed',
                    ingressProvider: result.provider,
                    ingressRouteId: result.routeId,
                    ingressRouteName: result.routeName,
                    refusalCode: null,
                    dependency: null,
                    manualPath: null,
                    routeRevokedAt: null,
                    revokeRefusalCode: null,
                    revokeDependency: null,
                    revokeManualPath: null,
                    releasedAt: null,
                    metadata: cleanMetadata(row.metadata, [
                        'refusalMessage',
                        'revokeRefusalMessage',
                    ]),
                    updatedAt: now,
                }
                const updated = yield* storeCall(() =>
                    repository.updatePublication(claims, publicationId, patch)
                )
                const finalRow = updated ?? { ...effectiveRow, ...patch }
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action: 'network.ports.expose',
                        resourceType: 'runtime_port_publication',
                        resourceId: publicationId,
                        outcome: 'allowed',
                        metadata: {
                            provider: result.provider,
                            routeId: result.routeId,
                            routeName: result.routeName,
                        },
                    })
                )
                return toRuntimePortPublication(finalRow)
            })
        }

        releasePort(
            claims: WorkloadAssertionClaims,
            publicationId: string
        ): Effect.Effect<
            RuntimeAppPortPublication,
            RuntimeAppG03ServiceError,
            RuntimeAppPortsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppPortsRepository
                const leaseService = yield* RuntimeAppPortLeasesService
                const exposure = yield* RuntimeAppPortExposurePort
                const now = this.now()
                const row = yield* storeCall(() =>
                    repository.findPublication(claims, publicationId)
                )
                if (row === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'network.ports.release',
                        new RuntimeAppG03NotFoundError(
                            'port_publication_not_found',
                            'Public port publication not found'
                        ),
                        publicationId
                    )
                }
                if (row.status === 'released' || row.status === 'expired') {
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'network.ports.release',
                            resourceType: 'runtime_port_publication',
                            resourceId: publicationId,
                            outcome: 'allowed',
                            metadata: { alreadyReleased: true },
                        })
                    )
                    return toRuntimePortPublication(row)
                }
                let routeRevokedAt: Date | null = null
                if (row.status === 'exposed') {
                    const revoked = yield* this.callRevoke(
                        exposure,
                        claims,
                        row
                    )
                    if (!revoked.ok) {
                        const refusal = revoked.refusal
                        yield* storeCall(() =>
                            repository.updatePublication(
                                claims,
                                publicationId,
                                {
                                    revokeRefusalCode: refusal.code,
                                    revokeDependency: refusal.dependency,
                                    revokeManualPath: refusal.manualPath,
                                    metadata: cleanMetadata(row.metadata, [], {
                                        revokeRefusalMessage: refusal.message,
                                    }),
                                    updatedAt: now,
                                }
                            )
                        )
                        yield* Effect.promise(() =>
                            this.audit(repository, {
                                claims,
                                action: 'network.ports.release',
                                resourceType: 'runtime_port_publication',
                                resourceId: publicationId,
                                outcome: 'denied',
                                reason: refusal.code,
                                metadata: {
                                    dependency: refusal.dependency,
                                    manualPath: refusal.manualPath,
                                },
                            })
                        )
                        return yield* Effect.fail(
                            new RuntimeAppG03PreconditionError(
                                'ingress_provider_unavailable',
                                refusal.message,
                                {
                                    dependency: refusal.dependency,
                                    manualPath: refusal.manualPath,
                                }
                            )
                        )
                    }
                    routeRevokedAt = now
                    yield* storeCall(() =>
                        repository.updatePublication(claims, publicationId, {
                            routeRevokedAt: now,
                            updatedAt: now,
                        })
                    )
                }
                const leaseReleased = yield* Effect.result(
                    leaseService.releasePortLease(claims, row.portLeaseId)
                )
                if (
                    Result.isFailure(leaseReleased) &&
                    !(
                        leaseReleased.failure instanceof
                        RuntimeAppG03NotFoundError
                    )
                ) {
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'network.ports.release',
                            resourceType: 'runtime_port_publication',
                            resourceId: publicationId,
                            outcome: 'failed',
                            reason: leaseReleased.failure.reason,
                        })
                    )
                    return yield* Effect.fail(leaseReleased.failure)
                }
                const patch: RuntimePortPublicationPatch = {
                    status: 'released',
                    releasedAt: now,
                    ...(routeRevokedAt === null ? {} : { routeRevokedAt }),
                    revokeRefusalCode: null,
                    revokeDependency: null,
                    revokeManualPath: null,
                    metadata: cleanMetadata(row.metadata, [
                        'revokeRefusalMessage',
                    ]),
                    updatedAt: now,
                }
                const updated = yield* storeCall(() =>
                    repository.updatePublication(claims, publicationId, patch)
                )
                const finalRow = updated ?? { ...row, ...patch }
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action: 'network.ports.release',
                        resourceType: 'runtime_port_publication',
                        resourceId: publicationId,
                        outcome: 'allowed',
                        metadata: {
                            publicPort: row.publicPort,
                            leaseId: row.portLeaseId,
                            routeRevoked: routeRevokedAt !== null,
                        },
                    })
                )
                return toRuntimePortPublication(finalRow)
            })
        }

        expireDue(
            nowInput?: Date
        ): Effect.Effect<
            RuntimeAppPortsExpiryResult,
            RuntimeAppG03ServiceError,
            RuntimeAppPortsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppPortsRepository
                const leaseService = yield* RuntimeAppPortLeasesService
                const exposure = yield* RuntimeAppPortExposurePort
                const now = nowInput ?? this.now()
                const rows = yield* storeCall(() =>
                    repository.listExpiredPublications(now, 200)
                )
                let expired = 0
                let revoked = 0
                let revokeRefused = 0
                for (const row of rows) {
                    const claims = claimsForRow(row)
                    let routeRevokedAt: Date | null = null
                    let revokeRefusal: RuntimeAppPortExposureRefusal | null =
                        null
                    if (row.status === 'exposed') {
                        const result = yield* this.callRevoke(
                            exposure,
                            claims,
                            row
                        )
                        if (result.ok) {
                            revoked += 1
                            routeRevokedAt = now
                        } else {
                            revokeRefused += 1
                            revokeRefusal = result.refusal
                        }
                    }
                    yield* leaseService
                        .releasePortLease(claims, row.portLeaseId)
                        .pipe(Effect.ignore)
                    const patch: RuntimePortPublicationPatch = {
                        status: 'expired',
                        releasedAt: now,
                        ...(routeRevokedAt === null ? {} : { routeRevokedAt }),
                        ...(revokeRefusal === null
                            ? {}
                            : {
                                  revokeRefusalCode: revokeRefusal.code,
                                  revokeDependency: revokeRefusal.dependency,
                                  revokeManualPath: revokeRefusal.manualPath,
                              }),
                        metadata: cleanMetadata(
                            row.metadata,
                            [],
                            revokeRefusal === null
                                ? {}
                                : {
                                      revokeRefusalMessage:
                                          revokeRefusal.message,
                                  }
                        ),
                        updatedAt: now,
                    }
                    const updated = yield* storeCall(() =>
                        repository.updatePublication(claims, row.id, patch)
                    )
                    const finalRow = updated ?? { ...row, ...patch }
                    expired += 1
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'gc.port_publication.expired',
                            resourceType: 'runtime_port_publication',
                            resourceId: row.id,
                            outcome: 'allowed',
                            reason: revokeRefusal?.code ?? 'ttl_expired',
                            metadata: {
                                publicPort: row.publicPort,
                                leaseId: row.portLeaseId,
                                status: finalRow.status,
                                routeRevoked: routeRevokedAt !== null,
                            },
                        })
                    )
                }
                return { expired, revoked, revokeRefused }
            })
        }
    }
}

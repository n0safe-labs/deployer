import { Context, Effect, Option, Result } from 'effect'

import {
    runtimeSidecarCreateInputSchema,
    runtimeSidecarLogsQuerySchema,
    runtimeSidecarStartBodySchema,
    type RuntimeSidecar,
    type RuntimeSidecarHealth,
    type RuntimeSidecarLogLine,
    type RuntimeSidecarLogs,
    type RuntimeSidecarRemove,
    type RuntimeSidecarsList,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03ForbiddenError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import {
    ProcessEnginePort,
    processEngineErrorKind,
    processEngineErrorReason,
    type ProcessEnginePortShape,
} from './runtime-app.g04.engine'
import {
    RUNTIME_APP_PROCESS_DEFAULT_POLICY,
    buildHardenedProcessSpec,
    processIdentityFromClaims,
    sha256Hex,
    randomId,
    type HardenedProcessSpec,
    type RuntimeAppProcessPolicy,
} from './runtime-app.g04.rules'
import {
    PROCESS_ENGINE_HARDENING_MANUAL_PATH,
    PROCESS_ENGINE_MANUAL_PATH,
    applyProcessHardeningToSpec,
    evaluateProcessHardening,
    normalizeHardeningPolicy,
    verifyProcessInspectHardening,
    type ProcessHardeningPolicy,
} from './runtime-app.process-hardening'
import {
    RUNTIME_APP_SIDECAR_ENV_DEPENDENCY,
    RUNTIME_APP_SIDECAR_ENV_MANUAL_PATH,
    RuntimeAppSidecarEnvResolver,
    type RuntimeAppSidecarEnvResolverRequirements,
} from './runtime-app.sidecars.env'
import {
    RuntimeAppSidecarsRepository,
    type RuntimeAppSidecarWorkloadPolicySnapshot,
    type RuntimeAppSidecarsRepositoryShape,
} from './runtime-app.sidecars.repository'
import {
    RUNTIME_SIDECAR_CREATE_RATE_WINDOW_MS,
    compareSidecarLogPositions,
    decodeSidecarLogCursor,
    resolveRuntimeAppSidecarsConfig,
    sidecarContainerNameFor,
    sidecarHealthFromInspect,
    sidecarLabelsFor,
    sidecarLogLineFromEntry,
    sidecarSpecFromRecord,
    toRuntimeSidecar,
    validateSidecarCreate,
    type NormalizedSidecarSpec,
    type RuntimeAppSidecarPatch,
    type RuntimeAppSidecarRecord,
    type RuntimeAppSidecarsConfig,
} from './runtime-app.sidecars.rules'

export type RuntimeAppSidecarsRequirements =
    | RuntimeAppSidecarsRepository
    | ProcessEnginePort
    | RuntimeAppSidecarEnvResolver
    | RuntimeAppSidecarEnvResolverRequirements
    | RuntimeAppG04Config

export type RuntimeAppSidecarsServiceOptions = {
    readonly now?: () => Date
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly config?: Partial<RuntimeAppSidecarsConfig>
}

export type RuntimeAppSidecarsServiceShape = {
    readonly listSidecars: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<
        RuntimeSidecarsList,
        RuntimeAppG03ServiceError,
        RuntimeAppSidecarsRequirements
    >
    readonly createSidecar: (
        claims: WorkloadAssertionClaims,
        input: unknown
    ) => Effect.Effect<
        RuntimeSidecar,
        RuntimeAppG03ServiceError,
        RuntimeAppSidecarsRequirements
    >
    readonly getSidecar: (
        claims: WorkloadAssertionClaims,
        sidecarId: string
    ) => Effect.Effect<
        RuntimeSidecar,
        RuntimeAppG03ServiceError,
        RuntimeAppSidecarsRequirements
    >
    readonly startSidecar: (
        claims: WorkloadAssertionClaims,
        sidecarId: string,
        input?: unknown
    ) => Effect.Effect<
        RuntimeSidecar,
        RuntimeAppG03ServiceError,
        RuntimeAppSidecarsRequirements
    >
    readonly stopSidecar: (
        claims: WorkloadAssertionClaims,
        sidecarId: string
    ) => Effect.Effect<
        RuntimeSidecar,
        RuntimeAppG03ServiceError,
        RuntimeAppSidecarsRequirements
    >
    readonly logsSidecar: (
        claims: WorkloadAssertionClaims,
        sidecarId: string,
        query: unknown
    ) => Effect.Effect<
        RuntimeSidecarLogs,
        RuntimeAppG03ServiceError,
        RuntimeAppSidecarsRequirements
    >
    readonly removeSidecar: (
        claims: WorkloadAssertionClaims,
        sidecarId: string
    ) => Effect.Effect<
        RuntimeSidecarRemove,
        RuntimeAppG03ServiceError,
        RuntimeAppSidecarsRequirements
    >
}

const ENGINE_UNAVAILABLE_DETAILS = {
    dependency: 'process-engine',
    manualPath: PROCESS_ENGINE_MANUAL_PATH,
}

const KILL_SWITCH_DETAILS = {
    dependency: 'process-kill-switch',
    manualPath:
        'Operator → Runtime → workload process policy (disable kill switch)',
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

function mapEngineFailure(cause: unknown): RuntimeAppG03ServiceError {
    const kind = processEngineErrorKind(cause)
    const explicitReason = processEngineErrorReason(cause)
    if (kind === 'not_found') {
        return new RuntimeAppG03NotFoundError(
            'process_not_found',
            'Container not found'
        )
    }
    if (kind === 'ownership_mismatch') {
        return new RuntimeAppG03ForbiddenError(
            'ownership_mismatch',
            'Existing container has foreign or missing ownership labels'
        )
    }
    if (kind === 'conflict') {
        return new RuntimeAppG03ConflictError(
            'sidecar_name_conflict',
            'A sidecar container with this name already exists'
        )
    }
    if (explicitReason === 'hardening_not_applied') {
        return new RuntimeAppG03PreconditionError(
            'hardening_not_applied',
            'Sidecar engine did not honor the hardening spec',
            {
                dependency: 'process-engine',
                manualPath: PROCESS_ENGINE_HARDENING_MANUAL_PATH,
            }
        )
    }
    return new RuntimeAppG03UnavailableError(
        'process_engine_unavailable',
        'Process engine is unavailable',
        ENGINE_UNAVAILABLE_DETAILS
    )
}

function engineCall<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03ServiceError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) => mapEngineFailure(cause),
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

function auditMetadata(row: RuntimeAppSidecarRecord): Record<string, unknown> {
    return {
        sidecarId: row.id,
        name: row.name,
        image: row.image,
        imageDigest: row.imageDigest,
        commandDigest: sha256Hex(JSON.stringify(row.command)),
        status: row.status,
    }
}

function basePolicyFromSnapshot(
    snapshot: RuntimeAppSidecarWorkloadPolicySnapshot | null
): Pick<
    RuntimeAppProcessPolicy,
    'maxCpuNano' | 'maxMemoryBytes' | 'killSwitch'
> {
    return {
        maxCpuNano:
            snapshot?.base?.maxCpuNano ??
            RUNTIME_APP_PROCESS_DEFAULT_POLICY.maxCpuNano,
        maxMemoryBytes:
            snapshot?.base?.maxMemoryBytes ??
            RUNTIME_APP_PROCESS_DEFAULT_POLICY.maxMemoryBytes,
        killSwitch: snapshot?.base?.killSwitch ?? false,
    }
}

function normalizeSpecInput(value: unknown): NormalizedSidecarSpec {
    return sidecarSpecFromRecord({
        spec:
            typeof value === 'object' && value !== null
                ? (value as Record<string, unknown>)
                : {},
    })
}

export class RuntimeAppSidecarsService extends Context.Service<
    RuntimeAppSidecarsService,
    RuntimeAppSidecarsServiceShape
>()('runtime/RuntimeAppSidecarsService') {
    static readonly live = class RuntimeAppSidecarsServiceImpl implements RuntimeAppSidecarsServiceShape {
        private readonly nowOverride: (() => Date) | undefined
        private readonly config: RuntimeAppSidecarsConfig

        constructor(options: RuntimeAppSidecarsServiceOptions = {}) {
            this.nowOverride = options.now
            const resolved = resolveRuntimeAppSidecarsConfig(
                options.env ?? process.env
            )
            this.config = {
                maxSidecarsPerWorkload:
                    options.config?.maxSidecarsPerWorkload ??
                    resolved.maxSidecarsPerWorkload,
                createRateLimitPerMinute:
                    options.config?.createRateLimitPerMinute ??
                    resolved.createRateLimitPerMinute,
            }
        }

        private now(config: { readonly now?: () => Date }): Date {
            return (this.nowOverride ?? config.now ?? (() => new Date()))()
        }

        private audit(
            repository: Pick<RuntimeAppSidecarsRepositoryShape, 'recordAudit'>,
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
            repository: Pick<RuntimeAppSidecarsRepositoryShape, 'recordAudit'>,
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
                        resourceType: 'runtime_sidecar',
                        resourceId: resourceId ?? null,
                        outcome: 'denied',
                        reason: error.reason,
                        metadata: metadata ?? null,
                    })
                )
                return yield* Effect.fail(error)
            })
        }

        private resolveEnv(
            claims: WorkloadAssertionClaims,
            spec: NormalizedSidecarSpec,
            proofs?: Readonly<Record<string, string>>
        ): Effect.Effect<
            | { readonly ok: true; readonly env: Record<string, string> }
            | {
                  readonly ok: false
                  readonly reason: 'secret_binding_unavailable'
                  readonly message: string
                  readonly dependency: string
                  readonly manualPath: string
                  readonly unavailable: boolean
              },
            never,
            | RuntimeAppSidecarEnvResolver
            | RuntimeAppSidecarEnvResolverRequirements
        > {
            return Effect.gen(function* () {
                if (spec.envRefs.length === 0) {
                    return { ok: true as const, env: { ...spec.env } }
                }
                const resolverOption = yield* Effect.serviceOption(
                    RuntimeAppSidecarEnvResolver
                )
                if (Option.isNone(resolverOption)) {
                    return {
                        ok: false as const,
                        reason: 'secret_binding_unavailable' as const,
                        message:
                            'Sidecar secret env references cannot be resolved because no secret binding resolver is wired',
                        dependency: RUNTIME_APP_SIDECAR_ENV_DEPENDENCY,
                        manualPath: RUNTIME_APP_SIDECAR_ENV_MANUAL_PATH,
                        unavailable: false,
                    }
                }
                const resolver = resolverOption.value
                const resolved = yield* resolver
                    .resolve(claims, spec.envRefs, proofs)
                    .pipe(
                        Effect.catchCause(() =>
                            Effect.succeed({
                                ok: false as const,
                                refusal: {
                                    code: 'secret_binding_unavailable' as const,
                                    dependency:
                                        RUNTIME_APP_SIDECAR_ENV_DEPENDENCY,
                                    manualPath:
                                        RUNTIME_APP_SIDECAR_ENV_MANUAL_PATH,
                                    message:
                                        'Sidecar secret env resolution failed',
                                    unavailable: true,
                                },
                            })
                        )
                    )
                if (!resolved.ok) {
                    return {
                        ok: false as const,
                        reason: 'secret_binding_unavailable' as const,
                        message: resolved.refusal.message,
                        dependency: resolved.refusal.dependency,
                        manualPath: resolved.refusal.manualPath,
                        unavailable: resolved.refusal.unavailable === true,
                    }
                }
                return {
                    ok: true as const,
                    env: { ...spec.env, ...resolved.env },
                }
            })
        }

        private buildSpec(
            claims: WorkloadAssertionClaims,
            input: {
                readonly name: string
                readonly image: string
                readonly imageDigest: string
                readonly command: readonly string[]
                readonly spec: NormalizedSidecarSpec
                readonly env: Record<string, string>
                readonly policy: Pick<
                    RuntimeAppProcessPolicy,
                    'maxCpuNano' | 'maxMemoryBytes'
                >
                readonly hardening: ProcessHardeningPolicy
                readonly workloadNetworkPrefix: string
            }
        ): HardenedProcessSpec & { readonly seccompProfile?: string } {
            const containerName = sidecarContainerNameFor(
                claims.sub,
                input.name
            )
            const built = buildHardenedProcessSpec({
                claims,
                workloadId: claims.sub,
                name: containerName,
                image: `${input.image}@${input.imageDigest}`,
                command: input.command,
                env: input.env,
                policy: input.policy,
                pidsLimit: input.spec.resources.pidsLimit,
                memoryBytes: input.spec.resources.memoryBytes,
                nanoCpus: input.spec.resources.nanoCpus,
                workloadNetworkPrefix: input.workloadNetworkPrefix,
            })
            const identity = processIdentityFromClaims(claims)
            const labels = sidecarLabelsFor({
                workloadId: identity.workloadId,
                serviceId: identity.serviceId,
                deploymentId: identity.deploymentId,
                organizationId: identity.organizationId,
                environment: identity.environment,
                projectId: identity.projectId,
            })
            return applyProcessHardeningToSpec(
                { ...built, Labels: labels },
                input.hardening
            )
        }

        private inspectAndVerify(
            engine: ProcessEnginePortShape,
            containerId: string,
            hardening: ProcessHardeningPolicy,
            expectedNetwork: string
        ): Effect.Effect<void, RuntimeAppG03ServiceError> {
            return Effect.gen(function* () {
                const info = yield* engineCall(() =>
                    engine.inspectProcess(containerId)
                )
                const verification = verifyProcessInspectHardening({
                    inspect: info,
                    policy: hardening,
                    expectedNetwork,
                })
                if (verification.ok) return
                if (verification.kind === 'unavailable') {
                    return yield* Effect.fail(
                        new RuntimeAppG03UnavailableError(
                            'process_engine_unavailable',
                            verification.message,
                            ENGINE_UNAVAILABLE_DETAILS
                        )
                    )
                }
                return yield* Effect.fail(
                    new RuntimeAppG03PreconditionError(
                        'hardening_not_applied',
                        verification.message,
                        {
                            dependency: 'process-engine',
                            manualPath: PROCESS_ENGINE_HARDENING_MANUAL_PATH,
                            field: verification.field,
                        }
                    )
                )
            })
        }

        private probeHealth(
            engine: ProcessEnginePortShape,
            row: RuntimeAppSidecarRecord
        ): Promise<RuntimeSidecarHealth> {
            if (row.containerId === null) {
                return Promise.resolve(
                    sidecarHealthFromInspect(null, 'not_running')
                )
            }
            return engine
                .inspectProcess(row.containerId)
                .then((info) => sidecarHealthFromInspect(info))
                .catch((cause: unknown) => {
                    const kind = processEngineErrorKind(cause)
                    return sidecarHealthFromInspect(
                        null,
                        kind === 'not_found'
                            ? 'container_missing'
                            : 'probe_unavailable'
                    )
                })
        }

        listSidecars(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<
            RuntimeSidecarsList,
            RuntimeAppG03ServiceError,
            RuntimeAppSidecarsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppSidecarsRepository
                const configService = yield* RuntimeAppG04Config
                const now = this.now(configService)
                const rows = yield* storeCall(() =>
                    repository.listSidecars(claims)
                )
                const active = yield* storeCall(() =>
                    repository.countActiveSidecars(claims)
                )
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action: 'sidecars.list',
                        resourceType: 'runtime_sidecar',
                        outcome: 'allowed',
                        metadata: { count: rows.length },
                    })
                )
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    sidecars: rows.map((row) => toRuntimeSidecar(row)),
                    quota: {
                        maxSidecars: this.config.maxSidecarsPerWorkload,
                        active,
                    },
                    generatedAt: now.toISOString(),
                }
            })
        }

        createSidecar(
            claims: WorkloadAssertionClaims,
            input: unknown
        ): Effect.Effect<
            RuntimeSidecar,
            RuntimeAppG03ServiceError,
            RuntimeAppSidecarsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppSidecarsRepository
                const engine = yield* ProcessEnginePort
                const configService = yield* RuntimeAppG04Config
                const now = this.now(configService)
                const parsed = runtimeSidecarCreateInputSchema.safeParse(input)
                if (!parsed.success) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.create',
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid sidecar create input'
                        )
                    )
                }
                const body = parsed.data
                const snapshotResult = yield* Effect.result(
                    storeCall(() => repository.getWorkloadPolicy(claims))
                )
                if (Result.isFailure(snapshotResult)) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.create',
                        snapshotResult.failure
                    )
                }
                const snapshot = snapshotResult.success
                const basePolicy = basePolicyFromSnapshot(snapshot)
                const hardening = normalizeHardeningPolicy(
                    snapshot.hardening ?? null
                )
                if (basePolicy.killSwitch) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.create',
                        new RuntimeAppG03PreconditionError(
                            'kill_switch_enabled',
                            'Sidecar creation is disabled by the workload kill switch',
                            KILL_SWITCH_DETAILS
                        )
                    )
                }
                let parent: {
                    readonly id: string
                    readonly status?: string
                } | null = null
                if (body.parentProcessId !== undefined) {
                    const parentProcessId = body.parentProcessId
                    parent = yield* storeCall(() =>
                        repository.findParentProcess(claims, parentProcessId)
                    )
                    if (parent === null) {
                        return yield* this.refuse(
                            repository,
                            claims,
                            'sidecars.create',
                            new RuntimeAppG03NotFoundError(
                                'process_not_found',
                                'Parent process not found'
                            )
                        )
                    }
                }
                const validation = validateSidecarCreate(body, {
                    parent,
                    policy: basePolicy,
                    hardeningPolicy: hardening,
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
                                  validation.reason,
                                  validation.message,
                                  validation.details
                              )
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.create',
                        error,
                        null,
                        { field: validation.details.field ?? null }
                    )
                }
                const active = yield* storeCall(() =>
                    repository.countActiveSidecars(claims)
                )
                if (active >= this.config.maxSidecarsPerWorkload) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.create',
                        new RuntimeAppG03QuotaExceededError(
                            'quota_exceeded',
                            'Sidecar quota exceeded',
                            {
                                limit: this.config.maxSidecarsPerWorkload,
                                active,
                            }
                        )
                    )
                }
                const since = new Date(
                    now.getTime() - RUNTIME_SIDECAR_CREATE_RATE_WINDOW_MS
                )
                const recent = yield* storeCall(() =>
                    repository.countCreatesSince(claims, since)
                )
                if (recent >= this.config.createRateLimitPerMinute) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.create',
                        new RuntimeAppG03QuotaExceededError(
                            'rate_limit_exceeded',
                            'Sidecar create rate limit exceeded',
                            {
                                limit: this.config.createRateLimitPerMinute,
                                windowSeconds:
                                    RUNTIME_SIDECAR_CREATE_RATE_WINDOW_MS /
                                    1000,
                            }
                        )
                    )
                }
                const name =
                    validation.requestedName ??
                    `sidecar-${randomId().slice(0, 6)}`.toLowerCase()
                const existing = yield* storeCall(() =>
                    repository.findSidecarByName(claims, name)
                )
                if (existing !== null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.create',
                        new RuntimeAppG03ConflictError(
                            'sidecar_name_conflict',
                            'A sidecar with this name already exists'
                        ),
                        existing.id
                    )
                }
                const policyGate = evaluateProcessHardening({
                    config: configService,
                    policy: hardening,
                })
                if (policyGate !== null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.create',
                        policyGate
                    )
                }
                const envResult = yield* this.resolveEnv(
                    claims,
                    validation.spec,
                    body.envRefProofs
                )
                if (!envResult.ok) {
                    const error = envResult.unavailable
                        ? new RuntimeAppG03UnavailableError(
                              envResult.reason,
                              envResult.message,
                              {
                                  dependency: envResult.dependency,
                                  manualPath: envResult.manualPath,
                              }
                          )
                        : new RuntimeAppG03PreconditionError(
                              envResult.reason,
                              envResult.message,
                              {
                                  dependency: envResult.dependency,
                                  manualPath: envResult.manualPath,
                              }
                          )
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.create',
                        error
                    )
                }
                const spec = this.buildSpec(claims, {
                    name,
                    image: validation.image,
                    imageDigest: validation.imageDigest,
                    command: validation.command,
                    spec: validation.spec,
                    env: envResult.env,
                    policy: basePolicy,
                    hardening: validation.hardening,
                    workloadNetworkPrefix: configService.workloadNetworkPrefix,
                })
                const specGate = evaluateProcessHardening({
                    config: configService,
                    policy: hardening,
                    spec,
                    expectedNetwork: spec.HostConfig.NetworkMode,
                })
                if (specGate !== null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.create',
                        specGate
                    )
                }
                const identity = processIdentityFromClaims(claims)
                const sidecarId = randomId()
                const row: RuntimeAppSidecarRecord = {
                    id: sidecarId,
                    organizationId: identity.organizationId,
                    projectId: identity.projectId,
                    environmentId: claims.environmentId,
                    environment: identity.environment,
                    serviceId: identity.serviceId,
                    deploymentId: identity.deploymentId,
                    workloadId: identity.workloadId,
                    nodeId: claims.node,
                    parentProcessId: body.parentProcessId ?? null,
                    name,
                    image: validation.image,
                    imageDigest: validation.imageDigest,
                    command: validation.command,
                    spec: validation.spec,
                    ownershipLabels: spec.Labels,
                    status: 'starting',
                    containerId: null,
                    exitCode: null,
                    restartCount: 0,
                    pidsLimit: validation.spec.resources.pidsLimit,
                    memoryBytes: validation.spec.resources.memoryBytes,
                    nanoCpus: validation.spec.resources.nanoCpus,
                    diskBytes: validation.spec.resources.diskBytes,
                    expiresAt: validation.expiresAt,
                    stoppedAt: null,
                    removedAt: null,
                    lastError: null,
                    createdBy: claims.sub,
                    createdAt: now,
                    updatedAt: now,
                }
                const inserted = yield* Effect.result(
                    storeCall(() => repository.insertSidecar(row))
                )
                if (Result.isFailure(inserted)) {
                    const error =
                        inserted.failure instanceof
                        RuntimeAppG03UnavailableError
                            ? inserted.failure
                            : new RuntimeAppG03ConflictError(
                                  'sidecar_name_conflict',
                                  'A sidecar with this name already exists'
                              )
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.create',
                        error
                    )
                }
                const created = yield* Effect.result(
                    engineCall(() =>
                        engine.createProcess({
                            spec,
                            name: sidecarContainerNameFor(claims.sub, name),
                        })
                    )
                )
                if (Result.isFailure(created)) {
                    yield* Effect.promise(() =>
                        repository
                            .updateSidecar(claims, sidecarId, {
                                status: 'failed',
                                lastError: created.failure.reason,
                                updatedAt: now,
                            })
                            .catch(() => undefined)
                    )
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'sidecars.create',
                            resourceType: 'runtime_sidecar',
                            resourceId: sidecarId,
                            outcome: 'failed',
                            reason: created.failure.reason,
                            metadata: auditMetadata(row),
                        })
                    )
                    return yield* Effect.fail(created.failure)
                }
                const containerId = created.success.containerId
                const verified = yield* Effect.result(
                    this.inspectAndVerify(
                        engine,
                        containerId,
                        validation.hardening,
                        spec.HostConfig.NetworkMode
                    )
                )
                if (Result.isFailure(verified)) {
                    yield* Effect.promise(() =>
                        engine
                            .removeProcess(containerId, { force: true })
                            .catch(() => undefined)
                    )
                    yield* Effect.promise(() =>
                        repository
                            .updateSidecar(claims, sidecarId, {
                                status: 'failed',
                                containerId: null,
                                lastError: verified.failure.reason,
                                updatedAt: now,
                            })
                            .catch(() => undefined)
                    )
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'sidecars.create',
                            resourceType: 'runtime_sidecar',
                            resourceId: sidecarId,
                            outcome: 'failed',
                            reason: verified.failure.reason,
                            metadata: auditMetadata(row),
                        })
                    )
                    return yield* Effect.fail(verified.failure)
                }
                const started = yield* Effect.result(
                    engineCall(() => engine.startProcess(containerId))
                )
                if (Result.isFailure(started)) {
                    yield* Effect.promise(() =>
                        engine
                            .removeProcess(containerId, { force: true })
                            .catch(() => undefined)
                    )
                    yield* Effect.promise(() =>
                        repository
                            .updateSidecar(claims, sidecarId, {
                                status: 'failed',
                                containerId: null,
                                lastError: started.failure.reason,
                                updatedAt: now,
                            })
                            .catch(() => undefined)
                    )
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'sidecars.create',
                            resourceType: 'runtime_sidecar',
                            resourceId: sidecarId,
                            outcome: 'failed',
                            reason: started.failure.reason,
                            metadata: auditMetadata(row),
                        })
                    )
                    return yield* Effect.fail(started.failure)
                }
                const patch: RuntimeAppSidecarPatch = {
                    status: 'running',
                    containerId,
                    stoppedAt: null,
                    lastError: null,
                    updatedAt: now,
                }
                const updated = yield* storeCall(() =>
                    repository.updateSidecar(claims, sidecarId, patch)
                )
                const finalRow: RuntimeAppSidecarRecord = updated ?? {
                    ...row,
                    ...patch,
                }
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action: 'sidecars.create',
                        resourceType: 'runtime_sidecar',
                        resourceId: sidecarId,
                        outcome: 'allowed',
                        metadata: auditMetadata(finalRow),
                    })
                )
                const health = yield* Effect.promise(() =>
                    this.probeHealth(engine, finalRow)
                )
                return toRuntimeSidecar(finalRow, health)
            })
        }

        getSidecar(
            claims: WorkloadAssertionClaims,
            sidecarId: string
        ): Effect.Effect<
            RuntimeSidecar,
            RuntimeAppG03ServiceError,
            RuntimeAppSidecarsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppSidecarsRepository
                const engine = yield* ProcessEnginePort
                const row = yield* storeCall(() =>
                    repository.findSidecar(claims, sidecarId)
                )
                if (row === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.get',
                        new RuntimeAppG03NotFoundError(
                            'sidecar_not_found',
                            'Sidecar not found'
                        ),
                        sidecarId
                    )
                }
                const health = yield* Effect.promise(() =>
                    this.probeHealth(engine, row)
                )
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action: 'sidecars.get',
                        resourceType: 'runtime_sidecar',
                        resourceId: sidecarId,
                        outcome: 'allowed',
                    })
                )
                return toRuntimeSidecar(row, health)
            })
        }

        startSidecar(
            claims: WorkloadAssertionClaims,
            sidecarId: string,
            input?: unknown
        ): Effect.Effect<
            RuntimeSidecar,
            RuntimeAppG03ServiceError,
            RuntimeAppSidecarsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppSidecarsRepository
                const engine = yield* ProcessEnginePort
                const configService = yield* RuntimeAppG04Config
                const now = this.now(configService)
                const parsedStart = runtimeSidecarStartBodySchema.safeParse(
                    input ?? {}
                )
                if (!parsedStart.success) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.start',
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid sidecar start input'
                        ),
                        sidecarId
                    )
                }
                const envRefProofs = parsedStart.data.envRefProofs
                let row = yield* storeCall(() =>
                    repository.findSidecar(claims, sidecarId)
                )
                if (row === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.start',
                        new RuntimeAppG03NotFoundError(
                            'sidecar_not_found',
                            'Sidecar not found'
                        ),
                        sidecarId
                    )
                }
                if (row.status === 'removed') {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.start',
                        new RuntimeAppG03PreconditionError(
                            'sidecar_removed',
                            'Sidecar has been removed'
                        ),
                        sidecarId
                    )
                }
                if (row.status === 'running' && row.containerId !== null) {
                    const runningContainerId = row.containerId
                    const runningRow = row
                    const inspected = yield* Effect.result(
                        Effect.tryPromise({
                            try: async (signal) => {
                                signal.throwIfAborted()
                                const result = await engine.inspectProcess(
                                    runningContainerId
                                )
                                signal.throwIfAborted()
                                return result
                            },
                            catch: (cause) => cause,
                        })
                    )
                    if (
                        Result.isSuccess(inspected) &&
                        (inspected.success.status === 'running' ||
                            inspected.success.status === 'starting')
                    ) {
                        const health = sidecarHealthFromInspect(
                            inspected.success
                        )
                        yield* Effect.promise(() =>
                            this.audit(repository, {
                                claims,
                                action: 'sidecars.start',
                                resourceType: 'runtime_sidecar',
                                resourceId: sidecarId,
                                outcome: 'allowed',
                                metadata: {
                                    ...auditMetadata(runningRow),
                                    alreadyRunning: true,
                                },
                            })
                        )
                        return toRuntimeSidecar(runningRow, health)
                    }
                    if (
                        Result.isFailure(inspected) &&
                        processEngineErrorKind(inspected.failure) !==
                            'not_found'
                    ) {
                        return yield* Effect.fail(
                            mapEngineFailure(inspected.failure)
                        )
                    }
                    yield* Effect.promise(() =>
                        engine
                            .removeProcess(runningContainerId, { force: true })
                            .catch(() => undefined)
                    )
                    const cleared = yield* storeCall(() =>
                        repository.updateSidecar(claims, sidecarId, {
                            status: 'failed',
                            containerId: null,
                            lastError: 'container_not_running',
                            stoppedAt: now,
                            updatedAt: now,
                        })
                    )
                    row = cleared ?? {
                        ...row,
                        status: 'failed' as const,
                        containerId: null,
                        lastError: 'container_not_running',
                        stoppedAt: now,
                        updatedAt: now,
                    }
                }
                const snapshot = yield* Effect.result(
                    storeCall(() => repository.getWorkloadPolicy(claims))
                )
                if (Result.isFailure(snapshot)) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.start',
                        snapshot.failure,
                        sidecarId
                    )
                }
                const basePolicy = basePolicyFromSnapshot(snapshot.success)
                if (basePolicy.killSwitch) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.start',
                        new RuntimeAppG03PreconditionError(
                            'kill_switch_enabled',
                            'Sidecar start is disabled by the workload kill switch',
                            KILL_SWITCH_DETAILS
                        ),
                        sidecarId
                    )
                }
                const active = yield* storeCall(() =>
                    repository.countActiveSidecars(claims)
                )
                const selfActive =
                    row.status === 'starting' || row.status === 'running'
                        ? 1
                        : 0
                const activeOthers = Math.max(0, active - selfActive)
                if (activeOthers >= this.config.maxSidecarsPerWorkload) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.start',
                        new RuntimeAppG03QuotaExceededError(
                            'quota_exceeded',
                            'Sidecar quota exceeded',
                            {
                                limit: this.config.maxSidecarsPerWorkload,
                                active: activeOthers,
                            }
                        ),
                        sidecarId
                    )
                }
                const storedSpec = normalizeSpecInput(row.spec)
                const hardening = normalizeHardeningPolicy(
                    snapshot.success.hardening ?? storedSpec.hardening
                )
                const policyGate = evaluateProcessHardening({
                    config: configService,
                    policy: hardening,
                })
                if (policyGate !== null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.start',
                        policyGate,
                        sidecarId
                    )
                }
                const envResult = yield* this.resolveEnv(
                    claims,
                    storedSpec,
                    envRefProofs
                )
                if (!envResult.ok) {
                    const error = envResult.unavailable
                        ? new RuntimeAppG03UnavailableError(
                              envResult.reason,
                              envResult.message,
                              {
                                  dependency: envResult.dependency,
                                  manualPath: envResult.manualPath,
                              }
                          )
                        : new RuntimeAppG03PreconditionError(
                              envResult.reason,
                              envResult.message,
                              {
                                  dependency: envResult.dependency,
                                  manualPath: envResult.manualPath,
                              }
                          )
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.start',
                        error,
                        sidecarId
                    )
                }
                const spec = this.buildSpec(claims, {
                    name: row.name,
                    image: row.image,
                    imageDigest: row.imageDigest,
                    command: row.command,
                    spec: storedSpec,
                    env: envResult.env,
                    policy: basePolicy,
                    hardening,
                    workloadNetworkPrefix: configService.workloadNetworkPrefix,
                })
                const specGate = evaluateProcessHardening({
                    config: configService,
                    policy: hardening,
                    spec,
                    expectedNetwork: spec.HostConfig.NetworkMode,
                })
                if (specGate !== null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.start',
                        specGate,
                        sidecarId
                    )
                }
                const containerName = sidecarContainerNameFor(
                    claims.sub,
                    row.name
                )
                let containerId: string | null = null
                if (row.containerId !== null) {
                    const existingContainerId = row.containerId
                    const inspected = yield* Effect.result(
                        Effect.tryPromise({
                            try: async (signal) => {
                                signal.throwIfAborted()
                                const result = await engine.inspectProcess(
                                    existingContainerId
                                )
                                signal.throwIfAborted()
                                return result
                            },
                            catch: (cause) => cause,
                        })
                    )
                    if (Result.isSuccess(inspected)) {
                        const verified = yield* Effect.result(
                            this.inspectAndVerify(
                                engine,
                                existingContainerId,
                                hardening,
                                spec.HostConfig.NetworkMode
                            )
                        )
                        if (Result.isSuccess(verified)) {
                            containerId = existingContainerId
                        } else {
                            yield* Effect.promise(() =>
                                engine
                                    .removeProcess(existingContainerId, {
                                        force: true,
                                    })
                                    .catch(() => undefined)
                            )
                        }
                    } else if (
                        processEngineErrorKind(inspected.failure) ===
                        'not_found'
                    ) {
                        yield* Effect.promise(() =>
                            engine
                                .removeProcess(existingContainerId, {
                                    force: true,
                                })
                                .catch(() => undefined)
                        )
                    } else {
                        return yield* Effect.fail(
                            mapEngineFailure(inspected.failure)
                        )
                    }
                }
                if (containerId !== null) {
                    const startedContainerId = containerId
                    const started = yield* Effect.result(
                        engineCall(() =>
                            engine.startProcess(startedContainerId)
                        )
                    )
                    if (Result.isFailure(started)) {
                        yield* Effect.promise(() =>
                            engine
                                .removeProcess(startedContainerId, {
                                    force: true,
                                })
                                .catch(() => undefined)
                        )
                        containerId = null
                    }
                }
                if (containerId === null) {
                    const created = yield* Effect.result(
                        engineCall(() =>
                            engine.createProcess({
                                spec,
                                name: containerName,
                            })
                        )
                    )
                    if (Result.isFailure(created)) {
                        yield* Effect.promise(() =>
                            repository
                                .updateSidecar(claims, sidecarId, {
                                    status: 'failed',
                                    containerId: null,
                                    lastError: created.failure.reason,
                                    updatedAt: now,
                                })
                                .catch(() => undefined)
                        )
                        yield* Effect.promise(() =>
                            this.audit(repository, {
                                claims,
                                action: 'sidecars.start',
                                resourceType: 'runtime_sidecar',
                                resourceId: sidecarId,
                                outcome: 'failed',
                                reason: created.failure.reason,
                                metadata: auditMetadata(row),
                            })
                        )
                        return yield* Effect.fail(created.failure)
                    }
                    containerId = created.success.containerId
                    const createdContainerId = created.success.containerId
                    const verified = yield* Effect.result(
                        this.inspectAndVerify(
                            engine,
                            createdContainerId,
                            hardening,
                            spec.HostConfig.NetworkMode
                        )
                    )
                    if (Result.isFailure(verified)) {
                        yield* Effect.promise(() =>
                            engine
                                .removeProcess(createdContainerId, {
                                    force: true,
                                })
                                .catch(() => undefined)
                        )
                        yield* Effect.promise(() =>
                            repository
                                .updateSidecar(claims, sidecarId, {
                                    status: 'failed',
                                    containerId: null,
                                    lastError: verified.failure.reason,
                                    updatedAt: now,
                                })
                                .catch(() => undefined)
                        )
                        yield* Effect.promise(() =>
                            this.audit(repository, {
                                claims,
                                action: 'sidecars.start',
                                resourceType: 'runtime_sidecar',
                                resourceId: sidecarId,
                                outcome: 'failed',
                                reason: verified.failure.reason,
                                metadata: auditMetadata(row),
                            })
                        )
                        return yield* Effect.fail(verified.failure)
                    }
                    const started = yield* Effect.result(
                        engineCall(() =>
                            engine.startProcess(createdContainerId)
                        )
                    )
                    if (Result.isFailure(started)) {
                        yield* Effect.promise(() =>
                            engine
                                .removeProcess(createdContainerId, {
                                    force: true,
                                })
                                .catch(() => undefined)
                        )
                        yield* Effect.promise(() =>
                            repository
                                .updateSidecar(claims, sidecarId, {
                                    status: 'failed',
                                    containerId: null,
                                    lastError: started.failure.reason,
                                    updatedAt: now,
                                })
                                .catch(() => undefined)
                        )
                        yield* Effect.promise(() =>
                            this.audit(repository, {
                                claims,
                                action: 'sidecars.start',
                                resourceType: 'runtime_sidecar',
                                resourceId: sidecarId,
                                outcome: 'failed',
                                reason: started.failure.reason,
                                metadata: auditMetadata(row),
                            })
                        )
                        return yield* Effect.fail(started.failure)
                    }
                }
                const patch: RuntimeAppSidecarPatch = {
                    status: 'running',
                    containerId,
                    restartCount: row.restartCount + 1,
                    stoppedAt: null,
                    lastError: null,
                    updatedAt: now,
                }
                const updated = yield* storeCall(() =>
                    repository.updateSidecar(claims, sidecarId, patch)
                )
                const finalRow = updated ?? { ...row, ...patch }
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action: 'sidecars.start',
                        resourceType: 'runtime_sidecar',
                        resourceId: sidecarId,
                        outcome: 'allowed',
                        metadata: auditMetadata(finalRow),
                    })
                )
                const health = yield* Effect.promise(() =>
                    this.probeHealth(engine, finalRow)
                )
                return toRuntimeSidecar(finalRow, health)
            })
        }

        stopSidecar(
            claims: WorkloadAssertionClaims,
            sidecarId: string
        ): Effect.Effect<
            RuntimeSidecar,
            RuntimeAppG03ServiceError,
            RuntimeAppSidecarsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppSidecarsRepository
                const engine = yield* ProcessEnginePort
                const configService = yield* RuntimeAppG04Config
                const now = this.now(configService)
                const row = yield* storeCall(() =>
                    repository.findSidecar(claims, sidecarId)
                )
                if (row === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.stop',
                        new RuntimeAppG03NotFoundError(
                            'sidecar_not_found',
                            'Sidecar not found'
                        ),
                        sidecarId
                    )
                }
                if (
                    row.status === 'stopped' ||
                    row.status === 'removed' ||
                    row.status === 'failed'
                ) {
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'sidecars.stop',
                            resourceType: 'runtime_sidecar',
                            resourceId: sidecarId,
                            outcome: 'allowed',
                            metadata: auditMetadata(row),
                        })
                    )
                    return toRuntimeSidecar(row)
                }
                let missing = false
                if (row.containerId !== null) {
                    const activeContainerId = row.containerId
                    const signaled = yield* Effect.result(
                        engineCall(() =>
                            engine.signalProcess(
                                activeContainerId,
                                'SIGTERM'
                            )
                        )
                    )
                    if (Result.isFailure(signaled)) {
                        if (
                            signaled.failure instanceof
                            RuntimeAppG03NotFoundError
                        ) {
                            missing = true
                        } else {
                            yield* Effect.promise(() =>
                                this.audit(repository, {
                                    claims,
                                    action: 'sidecars.stop',
                                    resourceType: 'runtime_sidecar',
                                    resourceId: sidecarId,
                                    outcome: 'failed',
                                    reason: signaled.failure.reason,
                                    metadata: auditMetadata(row),
                                })
                            )
                            return yield* Effect.fail(signaled.failure)
                        }
                    } else {
                        yield* Effect.promise(() =>
                            engine
                                .removeProcess(activeContainerId, {
                                    force: true,
                                })
                                .catch(() => undefined)
                        )
                    }
                }
                const patch: RuntimeAppSidecarPatch = {
                    status: 'stopped',
                    stoppedAt: now,
                    containerId: null,
                    lastError: missing ? 'container_missing' : null,
                    updatedAt: now,
                }
                const updated = yield* storeCall(() =>
                    repository.updateSidecar(claims, sidecarId, patch)
                )
                const finalRow = updated ?? { ...row, ...patch }
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action: 'sidecars.stop',
                        resourceType: 'runtime_sidecar',
                        resourceId: sidecarId,
                        outcome: 'allowed',
                        metadata: auditMetadata(finalRow),
                    })
                )
                return toRuntimeSidecar(finalRow)
            })
        }

        logsSidecar(
            claims: WorkloadAssertionClaims,
            sidecarId: string,
            query: unknown
        ): Effect.Effect<
            RuntimeSidecarLogs,
            RuntimeAppG03ServiceError,
            RuntimeAppSidecarsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppSidecarsRepository
                const engine = yield* ProcessEnginePort
                const configService = yield* RuntimeAppG04Config
                const now = this.now(configService)
                const parsed = runtimeSidecarLogsQuerySchema.safeParse(
                    query ?? {}
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_argument',
                            'Invalid sidecar logs query'
                        )
                    )
                }
                const opts = parsed.data
                const afterCursor =
                    opts.after === undefined
                        ? null
                        : decodeSidecarLogCursor(opts.after)
                if (opts.after !== undefined && afterCursor === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_cursor',
                            'Malformed sidecar log cursor'
                        )
                    )
                }
                const row = yield* storeCall(() =>
                    repository.findSidecar(claims, sidecarId)
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'sidecar_not_found',
                            'Sidecar not found'
                        )
                    )
                }
                if (row.containerId === null) {
                    yield* Effect.promise(() =>
                        this.audit(repository, {
                            claims,
                            action: 'sidecars.logs',
                            resourceType: 'runtime_sidecar',
                            resourceId: sidecarId,
                            outcome: 'allowed',
                            metadata: {
                                tail: opts.tail,
                                limit: opts.limit,
                                lineCount: 0,
                            },
                        })
                    )
                    return {
                        sidecarId,
                        lines: [],
                        generatedAt: now.toISOString(),
                    }
                }
                const logContainerId = row.containerId
                const entriesResult = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const iterable = await engine.logsProcess(
                                logContainerId,
                                { tail: opts.tail }
                            )
                            const entries: {
                                readonly at: Date | string
                                readonly stream: 'stdout' | 'stderr'
                                readonly text: string
                            }[] = []
                            for await (const entry of iterable) {
                                entries.push(entry)
                            }
                            return entries
                        },
                        catch: (cause) => mapEngineFailure(cause),
                    })
                )
                if (Result.isFailure(entriesResult)) {
                    if (
                        entriesResult.failure instanceof
                        RuntimeAppG03NotFoundError
                    ) {
                        yield* Effect.promise(() =>
                            this.audit(repository, {
                                claims,
                                action: 'sidecars.logs',
                                resourceType: 'runtime_sidecar',
                                resourceId: sidecarId,
                                outcome: 'allowed',
                                metadata: {
                                    tail: opts.tail,
                                    limit: opts.limit,
                                    lineCount: 0,
                                    containerMissing: true,
                                },
                            })
                        )
                        return {
                            sidecarId,
                            lines: [],
                            generatedAt: now.toISOString(),
                        }
                    }
                    return yield* Effect.fail(entriesResult.failure)
                }
                const lines: RuntimeSidecarLogLine[] = []
                let ordinal = 0
                for (const entry of entriesResult.success) {
                    const built = sidecarLogLineFromEntry(
                        sidecarId,
                        entry,
                        ordinal
                    )
                    ordinal += 1
                    if (
                        afterCursor !== null &&
                        compareSidecarLogPositions(built.cursor, afterCursor) <=
                            0
                    ) {
                        continue
                    }
                    if (lines.length >= opts.limit) break
                    lines.push(built.line)
                }
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action: 'sidecars.logs',
                        resourceType: 'runtime_sidecar',
                        resourceId: sidecarId,
                        outcome: 'allowed',
                        metadata: {
                            tail: opts.tail,
                            limit: opts.limit,
                            lineCount: lines.length,
                        },
                    })
                )
                return {
                    sidecarId,
                    lines,
                    generatedAt: now.toISOString(),
                }
            })
        }

        removeSidecar(
            claims: WorkloadAssertionClaims,
            sidecarId: string
        ): Effect.Effect<
            RuntimeSidecarRemove,
            RuntimeAppG03ServiceError,
            RuntimeAppSidecarsRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppSidecarsRepository
                const engine = yield* ProcessEnginePort
                const configService = yield* RuntimeAppG04Config
                const now = this.now(configService)
                const row = yield* storeCall(() =>
                    repository.findSidecar(claims, sidecarId)
                )
                if (row === null) {
                    return yield* this.refuse(
                        repository,
                        claims,
                        'sidecars.remove',
                        new RuntimeAppG03NotFoundError(
                            'sidecar_not_found',
                            'Sidecar not found'
                        ),
                        sidecarId
                    )
                }
                if (row.status === 'removed') {
                    return { removed: true as const }
                }
                if (row.containerId !== null) {
                    const removeContainerId = row.containerId
                    const removed = yield* Effect.result(
                        engineCall(() =>
                            engine.removeProcess(removeContainerId, {
                                force: true,
                            })
                        )
                    )
                    if (
                        Result.isFailure(removed) &&
                        !(removed.failure instanceof RuntimeAppG03NotFoundError)
                    ) {
                        yield* Effect.promise(() =>
                            this.audit(repository, {
                                claims,
                                action: 'sidecars.remove',
                                resourceType: 'runtime_sidecar',
                                resourceId: sidecarId,
                                outcome: 'failed',
                                reason: removed.failure.reason,
                                metadata: auditMetadata(row),
                            })
                        )
                        return yield* Effect.fail(removed.failure)
                    }
                }
                const patch: RuntimeAppSidecarPatch = {
                    status: 'removed',
                    containerId: null,
                    removedAt: now,
                    stoppedAt: row.stoppedAt ?? now,
                    lastError: null,
                    updatedAt: now,
                }
                yield* storeCall(() =>
                    repository.updateSidecar(claims, sidecarId, patch)
                )
                yield* Effect.promise(() =>
                    this.audit(repository, {
                        claims,
                        action: 'sidecars.remove',
                        resourceType: 'runtime_sidecar',
                        resourceId: sidecarId,
                        outcome: 'allowed',
                        metadata: auditMetadata({ ...row, ...patch }),
                    })
                )
                return { removed: true as const }
            })
        }
    }
}

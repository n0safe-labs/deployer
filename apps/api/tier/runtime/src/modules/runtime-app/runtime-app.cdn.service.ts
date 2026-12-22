import { Context, Effect, Result } from 'effect'

import type {
    RuntimeCdnPurgeCreate,
    RuntimeCdnPurgeCreateInput,
    RuntimeCdnPurgeHostResult,
    RuntimeCdnPurgeList,
    RuntimeCdnPurgeListQuery,
    RuntimeCdnPurgePlan,
    RuntimeCdnPurgeRefusal,
    RuntimeCdnPurgeRequest,
} from '@deployer/runtime-app-contracts/modules/cdn/index'
import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type {
    RuntimeAppCdnPurgeKind,
    RuntimeAppCdnPurgeRequestRow,
    RuntimeAppCdnPurgeStatus,
} from '@deployer/schema/global/runtime/runtime-app-h04-cdn'

import {
    CdnPurgeProviderPort,
    type CdnProviderOutcome,
} from '../cdn/cdn.provider'
import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03Error,
} from './runtime-app.g03.errors'
import {
    CDN_CONFIGURATION_DEPENDENCY,
    CDN_CONFIGURATION_MANUAL_PATH,
    CDN_PROVIDER_DEPENDENCY,
    CDN_PROVIDER_MANUAL_PATH,
    RUNTIME_APP_CDN_PURGE_RATE_LIMIT_PER_HOUR,
    aggregateHostResults,
    cdnPurgeRequestFingerprint,
    resolveTargetHosts,
    validateIdempotencyKey,
    validatePurgeRequest,
    type ResolveTargetHostsResult,
    type RuntimeAppCdnHostResult,
    type ValidatedCdnPurgeRequest,
} from './runtime-app.cdn.rules'
import {
    RuntimeAppCdnRepository,
    type RuntimeAppCdnConfigRecord,
} from './runtime-app.cdn.repository'

export type RuntimeAppCdnPurgeServiceOptions = {
    readonly now?: () => Date
    readonly rateLimitPerHour?: number
    readonly env?: Readonly<Record<string, string | undefined>>
}

export type RuntimeAppCdnPurgeRequirements =
    RuntimeAppCdnRepository | CdnPurgeProviderPort

export type RuntimeAppCdnPurgeServiceShape = {
    readonly createPurge: (
        claims: WorkloadAssertionClaims,
        input: RuntimeCdnPurgeCreateInput,
        idempotencyKey?: string | null
    ) => Effect.Effect<
        RuntimeCdnPurgeCreate,
        RuntimeAppG03Error,
        RuntimeAppCdnPurgeRequirements
    >
    readonly listPurges: (
        claims: WorkloadAssertionClaims,
        query: RuntimeCdnPurgeListQuery
    ) => Effect.Effect<
        RuntimeCdnPurgeList,
        RuntimeAppG03Error,
        RuntimeAppCdnRepository
    >
    readonly getPurge: (
        claims: WorkloadAssertionClaims,
        purgeId: string
    ) => Effect.Effect<
        RuntimeCdnPurgeRequest,
        RuntimeAppG03Error,
        RuntimeAppCdnRepository
    >
}

type BuiltPlan = {
    readonly plan: RuntimeCdnPurgePlan
    readonly resolved: ResolveTargetHostsResult
    readonly requestedHosts: readonly string[]
    readonly configByHost: ReadonlyMap<string, RuntimeAppCdnConfigRecord>
    readonly providerConfigured: boolean
}

const CURSOR_VERSION = 1

function storeUnavailable(): RuntimeAppG03UnavailableError {
    return new RuntimeAppG03UnavailableError(
        'runtime_store_unavailable',
        'Runtime CDN purge store is unavailable',
        { dependency: 'platform-database' }
    )
}

function attemptStore<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03Error> {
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
                : storeUnavailable(),
    })
}

function isUniqueViolation(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const record = error as {
        readonly code?: unknown
        readonly cause?: unknown
        readonly message?: unknown
    }
    if (record.code === '23505') return true
    if (record.cause !== undefined) return isUniqueViolation(record.cause)
    return (
        typeof record.message === 'string' &&
        /duplicate key|unique constraint/i.test(record.message)
    )
}

function normalizeHost(host: string): string {
    return host.trim().toLowerCase().replace(/\.$/u, '')
}

function refusalOf(
    code: string,
    dependency: string,
    manualPath: string,
    message: string
): RuntimeCdnPurgeRefusal {
    return { code, dependency, manualPath, message }
}

function refusalForRow(
    row: RuntimeAppCdnPurgeRequestRow
): RuntimeCdnPurgeRefusal | null {
    if (row.refusalCode === null) return null
    const code = row.refusalCode
    const defaultDependency =
        code === 'cdn_host_unmanaged' || code === 'cdn_configuration_disabled'
            ? CDN_CONFIGURATION_DEPENDENCY
            : CDN_PROVIDER_DEPENDENCY
    const defaultManualPath =
        code === 'cdn_host_unmanaged' || code === 'cdn_configuration_disabled'
            ? CDN_CONFIGURATION_MANUAL_PATH
            : CDN_PROVIDER_MANUAL_PATH
    return {
        code,
        dependency: row.dependency ?? defaultDependency,
        manualPath: row.manualPath ?? defaultManualPath,
        message: row.error ?? 'CDN purge request was refused',
    }
}

function targetsViewOf(
    kind: RuntimeAppCdnPurgeKind,
    targets: readonly string[]
): RuntimeCdnPurgeRequest['targets'] {
    if (kind === 'urls') return { urls: [...targets] }
    if (kind === 'tags') return { tags: [...targets] }
    if (kind === 'prefix') return { prefixes: [...targets] }
    return {}
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hostResultOf(
    record: Record<string, unknown>
): RuntimeCdnPurgeHostResult {
    const rawStatus = record['status']
    const status: RuntimeCdnPurgeHostResult['status'] =
        rawStatus === 'purged' || rawStatus === 'refused' ? rawStatus : 'failed'
    return {
        host: typeof record['host'] === 'string' ? record['host'] : '',
        configId:
            typeof record['configId'] === 'string' ? record['configId'] : null,
        provider:
            typeof record['provider'] === 'string' ? record['provider'] : null,
        status,
        reasonCode:
            typeof record['reasonCode'] === 'string'
                ? record['reasonCode']
                : null,
        detail: isRecord(record['detail']) ? record['detail'] : {},
    }
}

function purgeViewOf(
    row: RuntimeAppCdnPurgeRequestRow
): RuntimeCdnPurgeRequest {
    return {
        id: row.id,
        kind: row.kind,
        targets: targetsViewOf(row.kind, row.targets),
        hosts: [...row.hosts],
        configIds: [...row.configIds],
        status: row.status,
        hostResults: row.hostResults.map(hostResultOf),
        refusal: refusalForRow(row),
        idempotencyKey: row.idempotencyKey,
        requestFingerprint: row.requestFingerprint,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        completedAt:
            row.completedAt === null ? null : row.completedAt.toISOString(),
    }
}

function hostResultsAsRecords(
    results: readonly RuntimeAppCdnHostResult[]
): Record<string, unknown>[] {
    return results.map((result) => ({
        host: result.host,
        configId: result.configId,
        provider: result.provider,
        status: result.status,
        reasonCode: result.reasonCode,
        detail: result.detail,
    }))
}

type CursorPayload = {
    readonly createdAt: Date
    readonly id: string
}

function encodeCursor(
    row: RuntimeAppCdnPurgeRequestRow,
    claims: WorkloadAssertionClaims
): string {
    return Buffer.from(
        JSON.stringify({
            v: CURSOR_VERSION,
            createdAt: row.createdAt.toISOString(),
            id: row.id,
            organizationId: claims.organizationId,
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
            workloadId: claims.sub,
        }),
        'utf8'
    ).toString('base64url')
}

function decodeCursor(
    token: string,
    claims: WorkloadAssertionClaims
): CursorPayload | null {
    try {
        const parsed: unknown = JSON.parse(
            Buffer.from(token, 'base64url').toString('utf8')
        )
        if (!isRecord(parsed)) return null
        if (
            parsed['v'] !== CURSOR_VERSION ||
            parsed['organizationId'] !== claims.organizationId ||
            parsed['serviceId'] !== claims.serviceId ||
            parsed['deploymentId'] !== claims.deploymentId ||
            parsed['workloadId'] !== claims.sub
        ) {
            return null
        }
        const createdAt = new Date(String(parsed['createdAt'] ?? ''))
        const id = parsed['id']
        if (
            !Number.isFinite(createdAt.getTime()) ||
            typeof id !== 'string' ||
            id === ''
        ) {
            return null
        }
        return { createdAt, id }
    } catch {
        return null
    }
}

/**
 * H04 CDN purge self-service: validates a purge request, resolves the app's
 * own hosts and matching CDN configurations, persists the request/operation
 * ledger, and calls the real CdnPurgeProviderPort per host. Dry-run performs
 * no writes and no provider purge calls. A purge is only `purged` when the
 * provider says so.
 */
export class RuntimeAppCdnPurgeService extends Context.Service<
    RuntimeAppCdnPurgeService,
    RuntimeAppCdnPurgeServiceShape
>()('runtime/RuntimeAppCdnPurgeService') {
    static readonly live = class RuntimeAppCdnPurgeServiceImpl implements RuntimeAppCdnPurgeServiceShape {
        private readonly now: () => Date
        private readonly rateLimitPerHour: number

        constructor(options: RuntimeAppCdnPurgeServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
            this.rateLimitPerHour =
                options.rateLimitPerHour ??
                parseRateLimit(options.env ?? process.env)
        }

        private audit(
            claims: WorkloadAssertionClaims,
            input: {
                readonly action: string
                readonly resourceId: string | null
                readonly outcome: 'allowed' | 'denied' | 'failed'
                readonly reason: string | null
                readonly metadata?: Record<string, unknown>
            }
        ): Effect.Effect<void, never, RuntimeAppCdnRepository> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppCdnRepository
                yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        await repository.recordAudit(
                            claims,
                            input.action,
                            'cdn_purge_request',
                            input.resourceId,
                            input.outcome,
                            input.reason,
                            {
                                ...(input.metadata ?? {}),
                                requestedAt: this.now().toISOString(),
                            }
                        )
                        signal.throwIfAborted()
                    },
                    catch: () => null,
                }).pipe(Effect.catch(() => Effect.void))
            })
        }

        private buildPlan(input: {
            readonly validated: ValidatedCdnPurgeRequest
            readonly scopeHosts: readonly string[]
            readonly scopeConfigs: readonly RuntimeAppCdnConfigRecord[]
            readonly providerConfigured: boolean
        }): BuiltPlan {
            const requestedHosts =
                input.validated.kind === 'urls'
                    ? [
                          ...new Set(
                              input.validated.urls.map((entry) => entry.host)
                          ),
                      ].sort((left, right) => left.localeCompare(right))
                    : [
                          ...new Set(
                              input.scopeHosts.map((host) =>
                                  normalizeHost(host)
                              )
                          ),
                      ].sort((left, right) => left.localeCompare(right))
            const resolved = resolveTargetHosts({
                request: input.validated,
                appHosts: input.scopeHosts,
            })
            const configByHost = new Map<string, RuntimeAppCdnConfigRecord>()
            for (const config of input.scopeConfigs) {
                configByHost.set(normalizeHost(config.host), config)
            }
            const configs = requestedHosts
                .map((host) => configByHost.get(host))
                .filter(
                    (config): config is RuntimeAppCdnConfigRecord =>
                        config !== undefined
                )
                .map((config) => ({
                    configId: config.id,
                    host: config.host,
                    provider: config.provider,
                }))

            let refusal: RuntimeCdnPurgeRefusal | null = null
            if (requestedHosts.length === 0) {
                refusal = refusalOf(
                    'cdn_host_unmanaged',
                    CDN_CONFIGURATION_DEPENDENCY,
                    CDN_CONFIGURATION_MANUAL_PATH,
                    'No app host or CDN configuration matched this purge request'
                )
            } else if (resolved.unmanagedHosts.length > 0) {
                refusal = refusalOf(
                    'cdn_host_unmanaged',
                    CDN_CONFIGURATION_DEPENDENCY,
                    CDN_CONFIGURATION_MANUAL_PATH,
                    `Host(s) ${resolved.unmanagedHosts.join(', ')} are not managed by this app`
                )
            } else {
                const missingConfig = requestedHosts.filter(
                    (host) => !configByHost.has(host)
                )
                const disabledConfig = requestedHosts.filter(
                    (host) => configByHost.get(host)?.enabled === false
                )
                const providerNone = requestedHosts.filter(
                    (host) => configByHost.get(host)?.provider === 'none'
                )
                if (missingConfig.length > 0) {
                    refusal = refusalOf(
                        'cdn_host_unmanaged',
                        CDN_CONFIGURATION_DEPENDENCY,
                        CDN_CONFIGURATION_MANUAL_PATH,
                        `No CDN configuration exists for host(s) ${missingConfig.join(', ')}`
                    )
                } else if (disabledConfig.length > 0) {
                    refusal = refusalOf(
                        'cdn_configuration_disabled',
                        CDN_CONFIGURATION_DEPENDENCY,
                        CDN_CONFIGURATION_MANUAL_PATH,
                        `CDN configuration is disabled for host(s) ${disabledConfig.join(', ')}`
                    )
                } else if (
                    !input.providerConfigured ||
                    providerNone.length > 0
                ) {
                    refusal = refusalOf(
                        'cdn_provider_unavailable',
                        CDN_PROVIDER_DEPENDENCY,
                        CDN_PROVIDER_MANUAL_PATH,
                        !input.providerConfigured
                            ? 'CDN purge provider is not configured; set CDN_PURGE_ENDPOINT and CDN_PURGE_TOKEN'
                            : `CDN provider 'none' does not purge host(s) ${providerNone.join(', ')}; configure an HTTP purge provider in Operator → Runtime → CDN`
                    )
                }
            }
            return {
                plan: {
                    hosts: requestedHosts,
                    configs,
                    providerConfigured: input.providerConfigured,
                    refusal,
                },
                resolved,
                requestedHosts,
                configByHost,
                providerConfigured: input.providerConfigured,
            }
        }

        private refusedHostResults(
            built: BuiltPlan
        ): RuntimeAppCdnHostResult[] {
            const refusal = built.plan.refusal
            if (refusal === null) return []
            return built.requestedHosts.map((host) => {
                const config = built.configByHost.get(host)
                let reasonCode = refusal.code
                if (config === undefined) {
                    reasonCode = 'cdn_host_unmanaged'
                } else if (!config.enabled) {
                    reasonCode = 'cdn_configuration_disabled'
                } else if (
                    config.provider === 'none' ||
                    !built.providerConfigured
                ) {
                    reasonCode = 'not_configured'
                }
                return {
                    host,
                    configId: config?.id ?? null,
                    provider: config?.provider ?? null,
                    status: 'refused' as const,
                    reasonCode,
                    detail: {
                        dependency: refusal.dependency,
                        manualPath: refusal.manualPath,
                        reason: refusal.message,
                    },
                }
            })
        }

        createPurge(
            claims: WorkloadAssertionClaims,
            input: RuntimeCdnPurgeCreateInput,
            idempotencyKey?: string | null
        ): ReturnType<RuntimeAppCdnPurgeServiceShape['createPurge']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppCdnRepository
                const provider = yield* CdnPurgeProviderPort
                const action = 'cdn.purge.create'
                const isDryRun = input?.dryRun === true
                const validation = validatePurgeRequest(
                    input as Parameters<typeof validatePurgeRequest>[0]
                )
                if (!validation.ok) {
                    if (!isDryRun) {
                        yield* this.audit(claims, {
                            action,
                            resourceId: null,
                            outcome: 'failed',
                            reason: 'invalid_purge_targets',
                            metadata: {
                                kind:
                                    typeof input?.kind === 'string'
                                        ? input.kind
                                        : null,
                                dryRun: isDryRun,
                            },
                        })
                    }
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_purge_targets',
                            validation.reason
                        )
                    )
                }
                const validated = validation.request
                const keyResult = validateIdempotencyKey(idempotencyKey)
                if (!keyResult.ok) {
                    if (!isDryRun) {
                        yield* this.audit(claims, {
                            action,
                            resourceId: null,
                            outcome: 'failed',
                            reason: keyResult.reason,
                            metadata: {
                                kind: validated.kind,
                                dryRun: isDryRun,
                            },
                        })
                    }
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            keyResult.reason,
                            keyResult.message
                        )
                    )
                }
                const idempotency = keyResult.key
                const fingerprint = cdnPurgeRequestFingerprint(validated)
                const now = this.now()

                // Idempotent replay/conflict is resolved before rate limiting so
                // retrying the same request does not consume quota.
                if (!validated.dryRun && idempotency !== null) {
                    const existing = yield* attemptStore(() =>
                        repository.findByIdempotency(claims, idempotency)
                    )
                    if (existing !== null) {
                        if (existing.requestFingerprint !== fingerprint) {
                            yield* this.audit(claims, {
                                action,
                                resourceId: existing.id,
                                outcome: 'denied',
                                reason: 'idempotency_conflict',
                                metadata: {
                                    kind: validated.kind,
                                    idempotencyKey: idempotency,
                                },
                            })
                            return yield* Effect.fail(
                                new RuntimeAppG03ConflictError(
                                    'idempotency_conflict',
                                    'Idempotency key was already used with a different CDN purge request'
                                )
                            )
                        }
                        const scope = yield* attemptStore(() =>
                            repository.resolveAppHostsAndConfigs(claims)
                        )
                        const built = this.buildPlan({
                            validated,
                            scopeHosts: scope.hosts,
                            scopeConfigs: scope.configs,
                            providerConfigured: provider.configured(),
                        })
                        yield* this.audit(claims, {
                            action,
                            resourceId: existing.id,
                            outcome:
                                existing.status === 'succeeded' ||
                                existing.status === 'partial'
                                    ? 'allowed'
                                    : existing.status === 'refused'
                                      ? 'denied'
                                      : existing.status === 'failed'
                                        ? 'failed'
                                        : 'allowed',
                            reason: existing.refusalCode,
                            metadata: {
                                kind: existing.kind,
                                status: existing.status,
                                idempotentReplay: true,
                            },
                        })
                        return {
                            request: purgeViewOf(existing),
                            dryRun: false,
                            plan: built.plan,
                        }
                    }
                }

                if (!validated.dryRun) {
                    const since = new Date(now.getTime() - 3_600_000)
                    const count = yield* attemptStore(() =>
                        repository.countPurgesSince(claims, since)
                    )
                    if (count >= this.rateLimitPerHour) {
                        yield* this.audit(claims, {
                            action,
                            resourceId: null,
                            outcome: 'denied',
                            reason: 'rate_limit_exceeded',
                            metadata: {
                                kind: validated.kind,
                                limit: this.rateLimitPerHour,
                                count,
                            },
                        })
                        return yield* Effect.fail(
                            new RuntimeAppG03QuotaExceededError(
                                'rate_limit_exceeded',
                                'CDN purge rate limit exceeded; retry later',
                                {
                                    limit: this.rateLimitPerHour,
                                    windowSeconds: 3600,
                                    retryAfterSeconds: 3600,
                                }
                            )
                        )
                    }
                }

                const scope = yield* attemptStore(() =>
                    repository.resolveAppHostsAndConfigs(claims)
                )
                const built = this.buildPlan({
                    validated,
                    scopeHosts: scope.hosts,
                    scopeConfigs: scope.configs,
                    providerConfigured: provider.configured(),
                })
                if (validated.dryRun) {
                    return {
                        request: null,
                        dryRun: true,
                        plan: built.plan,
                    }
                }

                const configIds = built.plan.configs.map(
                    (config) => config.configId
                )
                const insertResult = yield* Effect.result(
                    Effect.tryPromise({
                        try: (signal) => {
                            signal.throwIfAborted()
                            return repository.insertPurgeRequest({
                                organizationId: claims.organizationId,
                                projectId: claims.projectId,
                                environmentId: claims.environmentId,
                                environment: claims.environment,
                                serviceId: claims.serviceId,
                                deploymentId: claims.deploymentId,
                                workloadId: claims.sub,
                                kind: validated.kind,
                                targets: [...validated.targets],
                                hosts: [...built.requestedHosts],
                                configIds,
                                status: 'pending',
                                hostResults: [],
                                refusalCode: null,
                                dependency: null,
                                manualPath: null,
                                error: null,
                                idempotencyKey: idempotency,
                                requestFingerprint: fingerprint,
                                requestedBy: claims.sub,
                                startedAt: now,
                                completedAt: null,
                                createdAt: now,
                                updatedAt: now,
                            })
                        },
                        catch: (cause) => cause,
                    })
                )
                if (Result.isFailure(insertResult)) {
                    if (
                        idempotency !== null &&
                        isUniqueViolation(insertResult.failure)
                    ) {
                        const existing = yield* attemptStore(() =>
                            repository.findByIdempotency(claims, idempotency)
                        )
                        if (existing !== null) {
                            if (existing.requestFingerprint === fingerprint) {
                                yield* this.audit(claims, {
                                    action,
                                    resourceId: existing.id,
                                    outcome: 'allowed',
                                    reason: existing.refusalCode,
                                    metadata: {
                                        kind: existing.kind,
                                        status: existing.status,
                                        idempotentReplay: true,
                                    },
                                })
                                return {
                                    request: purgeViewOf(existing),
                                    dryRun: false,
                                    plan: built.plan,
                                }
                            }
                            yield* this.audit(claims, {
                                action,
                                resourceId: existing.id,
                                outcome: 'denied',
                                reason: 'idempotency_conflict',
                                metadata: {
                                    kind: validated.kind,
                                    idempotencyKey: idempotency,
                                },
                            })
                            return yield* Effect.fail(
                                new RuntimeAppG03ConflictError(
                                    'idempotency_conflict',
                                    'Idempotency key was already used with a different CDN purge request'
                                )
                            )
                        }
                    }
                    return yield* Effect.fail(storeUnavailable())
                }
                const pending = insertResult.success

                let hostResults: RuntimeAppCdnHostResult[]
                let finalStatus: Exclude<RuntimeAppCdnPurgeStatus, 'pending'>
                let refusalCode: string | null = null
                let dependency: string | null = null
                let manualPath: string | null = null
                let error: string | null = null

                if (built.plan.refusal !== null) {
                    hostResults = this.refusedHostResults(built)
                    const refusal = built.plan.refusal
                    finalStatus = 'refused'
                    refusalCode = refusal.code
                    dependency = refusal.dependency
                    manualPath = refusal.manualPath
                    error = refusal.message
                } else {
                    hostResults = []
                    for (const entry of built.resolved.hosts) {
                        const config = built.configByHost.get(
                            normalizeHost(entry.host)
                        )
                        if (config === undefined) {
                            hostResults.push({
                                host: entry.host,
                                configId: null,
                                provider: null,
                                status: 'refused',
                                reasonCode: 'cdn_host_unmanaged',
                                detail: {
                                    dependency: CDN_CONFIGURATION_DEPENDENCY,
                                    manualPath: CDN_CONFIGURATION_MANUAL_PATH,
                                },
                            })
                            continue
                        }
                        const outcome: CdnProviderOutcome = yield* provider
                            .purge({
                                host: entry.host,
                                kind: entry.providerKind,
                                targets: [...entry.providerTargets],
                            })
                            .pipe(
                                Effect.catchCause(() =>
                                    Effect.succeed({
                                        status: 'failed' as const,
                                        reasonCode:
                                            'provider_unreachable' as const,
                                        detail: {
                                            reason: 'CDN purge provider call failed',
                                        },
                                    })
                                )
                            )
                        if (outcome.status === 'purged') {
                            hostResults.push({
                                host: entry.host,
                                configId: config.id,
                                provider: config.provider,
                                status: 'purged',
                                reasonCode: null,
                                detail: outcome.detail,
                            })
                        } else if (outcome.status === 'refused') {
                            hostResults.push({
                                host: entry.host,
                                configId: config.id,
                                provider: config.provider,
                                status: 'refused',
                                reasonCode: outcome.reasonCode,
                                detail: outcome.detail,
                            })
                        } else {
                            hostResults.push({
                                host: entry.host,
                                configId: config.id,
                                provider: config.provider,
                                status: 'failed',
                                reasonCode: outcome.reasonCode,
                                detail: outcome.detail,
                            })
                        }
                    }
                    const aggregate = aggregateHostResults(hostResults)
                    finalStatus = aggregate.status
                    refusalCode = aggregate.refusalCode
                    dependency = aggregate.dependency
                    manualPath = aggregate.manualPath
                    error = aggregate.error
                }

                const completedAt = this.now()
                const updated = yield* attemptStore(() =>
                    repository.updatePurge(claims, pending.id, {
                        status: finalStatus,
                        hosts: [...built.requestedHosts],
                        configIds,
                        hostResults: hostResultsAsRecords(hostResults),
                        refusalCode,
                        dependency,
                        manualPath,
                        error,
                        completedAt,
                        updatedAt: completedAt,
                    })
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03UnavailableError(
                            'runtime_store_unavailable',
                            'CDN purge request could not be recorded',
                            {
                                dependency: 'platform-database',
                                purgeId: pending.id,
                            }
                        )
                    )
                }

                const outcome =
                    finalStatus === 'succeeded' || finalStatus === 'partial'
                        ? 'allowed'
                        : finalStatus === 'refused'
                          ? 'denied'
                          : 'failed'
                yield* this.audit(claims, {
                    action,
                    resourceId: updated.id,
                    outcome,
                    reason:
                        refusalCode ??
                        (finalStatus === 'failed'
                            ? 'cdn_provider_failed'
                            : null),
                    metadata: {
                        kind: updated.kind,
                        status: updated.status,
                        hosts: [...updated.hosts],
                        configIds: [...updated.configIds],
                        ...(idempotency === null
                            ? {}
                            : { idempotencyKey: idempotency }),
                        ...(refusalCode === null ? {} : { refusalCode }),
                        ...(dependency === null ? {} : { dependency }),
                        ...(manualPath === null ? {} : { manualPath }),
                    },
                })
                return {
                    request: purgeViewOf(updated),
                    dryRun: false,
                    plan: built.plan,
                }
            })
        }

        listPurges(
            claims: WorkloadAssertionClaims,
            query: RuntimeCdnPurgeListQuery
        ): ReturnType<RuntimeAppCdnPurgeServiceShape['listPurges']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppCdnRepository
                const now = this.now()
                const rawLimit = Number(query.limit ?? 50)
                if (
                    !Number.isInteger(rawLimit) ||
                    rawLimit < 1 ||
                    rawLimit > 100
                ) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_query',
                            'CDN purge list limit must be between 1 and 100'
                        )
                    )
                }
                const limit = rawLimit
                let cursor: CursorPayload | null = null
                if (query.cursor !== undefined) {
                    cursor = decodeCursor(query.cursor, claims)
                    if (cursor === null) {
                        return yield* Effect.fail(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_cursor',
                                'CDN purge cursor is invalid'
                            )
                        )
                    }
                }
                const rows = yield* attemptStore(() =>
                    repository.listPurges(claims, {
                        status: query.status,
                        limit: limit + 1,
                        cursor,
                    })
                )
                const page = rows.slice(0, limit)
                const last = page[page.length - 1]
                const nextCursor =
                    rows.length > limit && last !== undefined
                        ? encodeCursor(last, claims)
                        : null
                return {
                    purges: page.map(purgeViewOf),
                    nextCursor,
                    generatedAt: now.toISOString(),
                }
            })
        }

        getPurge(
            claims: WorkloadAssertionClaims,
            purgeId: string
        ): ReturnType<RuntimeAppCdnPurgeServiceShape['getPurge']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppCdnRepository
                const row = yield* attemptStore(() =>
                    repository.findPurge(claims, purgeId)
                )
                if (row === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'cdn_purge_not_found',
                            'CDN purge request not found'
                        )
                    )
                }
                return purgeViewOf(row)
            })
        }
    }
}

function parseRateLimit(
    env: Readonly<Record<string, string | undefined>>
): number {
    const raw = env['RUNTIME_APP_CDN_PURGE_RATE_LIMIT_PER_HOUR']
    if (raw === undefined || raw.trim() === '') {
        return RUNTIME_APP_CDN_PURGE_RATE_LIMIT_PER_HOUR
    }
    const parsed = Number(raw)
    return Number.isInteger(parsed) && parsed > 0
        ? parsed
        : RUNTIME_APP_CDN_PURGE_RATE_LIMIT_PER_HOUR
}

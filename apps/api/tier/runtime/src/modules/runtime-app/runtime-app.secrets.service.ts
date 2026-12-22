import { randomBytes, randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type {
    RuntimeSecretKind,
    RuntimeSecretLease,
    RuntimeSecretMetadata,
    RuntimeSecretRead,
    RuntimeSecretReadInput,
    RuntimeSecretRefusal,
    RuntimeSecretRotate,
    RuntimeSecretRotateInput,
    RuntimeSecretsList,
    RuntimeSecretsListQuery,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { RuntimeAppSecretAction } from '@deployer/schema/global/runtime/runtime-app-secrets'

import {
    externalSecretProviderFor,
    parseExternalSecretReference,
} from '../secrets-providers/external-secret-reference'

import {
    appSecretRef,
    parseAppSecretRef,
} from './runtime-app.secret-write.rules'
import {
    RuntimeAppSecretsRepository,
    type RuntimeAppSecretsRepositoryShape,
    type RuntimeSecretEnvironmentVariableRow,
    type RuntimeSecretReferenceBindingRow,
} from './runtime-app.secrets.repository'
import {
    classifySecretValue,
    envRef,
    parsePlatformSecretRef,
    platformSecretRef,
    resolveSecretGrant,
    resolveSecretGrantPolicy,
    secretNameRef,
} from './runtime-app.secrets.rules'

/** Typed 400: malformed or missing secret ref input. */
export class RuntimeAppSecretsInvalidArgumentError extends Error {
    readonly reason: string

    constructor(reason: string, message: string) {
        super(message)
        this.name = 'RuntimeAppSecretsInvalidArgumentError'
        this.reason = reason
    }
}

/** Typed 403: bulk read or a grant forbids the action. */
export class RuntimeAppSecretsForbiddenError extends Error {
    readonly reason: string

    constructor(reason: string, message: string) {
        super(message)
        this.name = 'RuntimeAppSecretsForbiddenError'
        this.reason = reason
    }
}

/** Typed 404: the ref does not resolve inside the workload's own scope. */
export class RuntimeAppSecretsNotFoundError extends Error {
    readonly reason: string

    constructor(reason = 'secret_not_found') {
        super('Secret not found')
        this.name = 'RuntimeAppSecretsNotFoundError'
        this.reason = reason
    }
}

/** Typed 412: policy or capability precondition refused the action. */
export class RuntimeAppSecretsPreconditionError extends Error {
    readonly reason: string
    readonly details: Record<string, unknown>

    constructor(
        reason: string,
        message: string,
        details: Record<string, unknown> = {}
    ) {
        super(message)
        this.name = 'RuntimeAppSecretsPreconditionError'
        this.reason = reason
        this.details = details
    }
}

/** Typed 409: concurrent rotation changed the secret version. */
export class RuntimeAppSecretsConflictError extends Error {
    readonly reason: string

    constructor(reason: string, message: string) {
        super(message)
        this.name = 'RuntimeAppSecretsConflictError'
        this.reason = reason
    }
}

/** Typed 503: the store, provider or audit trail could not be used. */
export class RuntimeAppSecretsUnavailableError extends Error {
    readonly reason: string
    readonly details: Record<string, unknown>

    constructor(
        reason = 'store_unavailable',
        details: Record<string, unknown> = {},
        message = 'Runtime app secret service is unavailable'
    ) {
        super(message)
        this.name = 'RuntimeAppSecretsUnavailableError'
        this.reason = reason
        this.details = details
    }
}

export type RuntimeAppSecretsServiceError =
    | RuntimeAppSecretsInvalidArgumentError
    | RuntimeAppSecretsForbiddenError
    | RuntimeAppSecretsNotFoundError
    | RuntimeAppSecretsPreconditionError
    | RuntimeAppSecretsConflictError
    | RuntimeAppSecretsUnavailableError

export type RuntimeAppSecretsServiceOptions = {
    readonly now?: () => Date
    readonly ttlSeconds?: number
    readonly readTtlSeconds?: number
    readonly rotateTtlSeconds?: number
}

export type RuntimeAppSecretsServiceShape = {
    readonly list: (
        claims: WorkloadAssertionClaims,
        query: RuntimeSecretsListQuery
    ) => Effect.Effect<
        RuntimeSecretsList,
        RuntimeAppSecretsServiceError,
        RuntimeAppSecretsRepository
    >
    readonly read: (
        claims: WorkloadAssertionClaims,
        input: RuntimeSecretReadInput
    ) => Effect.Effect<
        RuntimeSecretRead,
        RuntimeAppSecretsServiceError,
        RuntimeAppSecretsRepository
    >
    readonly rotate: (
        claims: WorkloadAssertionClaims,
        input: RuntimeSecretRotateInput
    ) => Effect.Effect<
        RuntimeSecretRotate,
        RuntimeAppSecretsServiceError,
        RuntimeAppSecretsRepository
    >
}

const DEFAULT_READ_TTL_SECONDS = 300
const DEFAULT_ROTATE_TTL_SECONDS = 300

const PLATFORM_BINDING_REASON =
    'Platform secret bindings are managed by the operator secrets store; use the operator secret workflow'
const PLATFORM_SECRET_MANUAL_PATH = 'Operator settings → Secrets'
const EXTERNAL_ROTATE_REASON =
    'External secret provider rotation is not supported for this reference; rotate at the provider'
const EXTERNAL_ROTATE_MANUAL_PATH =
    'Rotate the value in the external secrets provider'
const EXTERNAL_ROTATE_ERROR_MANUAL_PATH =
    'Rotate in the external secrets provider'
const DYNAMIC_ROTATE_REASON = 'Dynamic variable templates cannot be rotated'
const STEP_UP_MANUAL_PATH =
    'Pass a critical step-up proof through the operator console; workload assertions cannot satisfy step-up'
const PROVIDER_UNAVAILABLE_MANUAL_PATH =
    'Configure and enable the provider, then retry'

const platformRefusal = (): RuntimeSecretRefusal => ({
    code: 'platform_secret_binding',
    reason: PLATFORM_BINDING_REASON,
    dependency: 'platform-secrets',
    manualPath: PLATFORM_SECRET_MANUAL_PATH,
})

const externalRefusal = (provider: string): RuntimeSecretRefusal => ({
    code: 'unsupported',
    reason: EXTERNAL_ROTATE_REASON,
    dependency: provider,
    manualPath: EXTERNAL_ROTATE_MANUAL_PATH,
})

const dynamicRefusal = (): RuntimeSecretRefusal => ({
    code: 'unsupported',
    reason: DYNAMIC_ROTATE_REASON,
    dependency: null,
    manualPath: null,
})

const readForbiddenRefusal = (): RuntimeSecretRefusal => ({
    code: 'forbidden',
    reason: 'Workload grant does not allow reading this secret',
    dependency: null,
    manualPath: null,
})

const rotateForbiddenRefusal = (): RuntimeSecretRefusal => ({
    code: 'forbidden',
    reason: 'Workload grant does not allow rotating this secret',
    dependency: null,
    manualPath: null,
})

type SecretScope = {
    readonly visibleEnv: Map<string, RuntimeSecretEnvironmentVariableRow>
    readonly bindings: Map<string, RuntimeSecretReferenceBindingRow>
    readonly serviceMap: Record<string, string> | null
}

type ResolvedSecretTarget = {
    readonly ref: string
    readonly kind: RuntimeSecretKind
    readonly key: string
    readonly name: string | null
    readonly scope: 'service' | 'environment' | 'project_secret'
    readonly dynamic: boolean
    readonly value: string | null
    readonly variable: {
        readonly id: string
        readonly secretVersion: number
        readonly value: string
    } | null
    readonly externalReference: ReturnType<typeof parseExternalSecretReference>
    readonly platformKey: string | null
}

type AuditEventParams = {
    readonly action: string
    readonly outcome: 'allowed' | 'denied' | 'failed'
    readonly resourceId: string | null
    readonly reason?: string | null
    readonly leaseId?: string | null
    readonly metadata?: Record<string, unknown> | null
}

type FailAuditParams = {
    readonly action: string
    readonly outcome: 'denied' | 'failed'
    readonly resourceId: string | null
    readonly leaseId?: string | null
    readonly metadata?: Record<string, unknown> | null
}

function toIso(value: Date | string): string {
    return (value instanceof Date ? value : new Date(value)).toISOString()
}

function isoOrNull(value: Date | string | null | undefined): string | null {
    return value === null || value === undefined ? null : toIso(value)
}

function isOwnEnvRow(
    row: RuntimeSecretEnvironmentVariableRow,
    claims: WorkloadAssertionClaims
): boolean {
    if (row.serviceId !== null && row.serviceId !== claims.serviceId) {
        return false
    }
    if (row.isPreview === true) return false
    if (
        row.organizationId !== undefined &&
        row.organizationId !== claims.organizationId
    ) {
        return false
    }
    if (
        row.environmentId !== undefined &&
        row.environmentId !== claims.environmentId
    ) {
        return false
    }
    return true
}

function isOwnBinding(
    binding: RuntimeSecretReferenceBindingRow,
    claims: WorkloadAssertionClaims
): boolean {
    if (
        binding.organizationId !== undefined &&
        binding.organizationId !== claims.organizationId
    ) {
        return false
    }
    if (
        binding.environmentId !== undefined &&
        binding.environmentId !== claims.environmentId
    ) {
        return false
    }
    if (
        binding.projectId !== undefined &&
        binding.projectId !== claims.projectId
    ) {
        return false
    }
    return true
}

function buildScope(
    claims: WorkloadAssertionClaims,
    envRows: readonly RuntimeSecretEnvironmentVariableRow[],
    bindingRows: readonly RuntimeSecretReferenceBindingRow[],
    serviceMap: Record<string, string> | null
): SecretScope {
    const visibleEnv = new Map<string, RuntimeSecretEnvironmentVariableRow>()
    for (const row of envRows) {
        if (!isOwnEnvRow(row, claims)) continue
        const existing = visibleEnv.get(row.key)
        if (
            existing === undefined ||
            (existing.serviceId === null && row.serviceId === claims.serviceId)
        ) {
            visibleEnv.set(row.key, row)
        }
    }
    const bindings = new Map<string, RuntimeSecretReferenceBindingRow>()
    for (const binding of bindingRows) {
        if (!isOwnBinding(binding, claims)) continue
        bindings.set(binding.name, binding)
    }
    return { visibleEnv, bindings, serviceMap }
}

function envScope(
    row: RuntimeSecretEnvironmentVariableRow,
    claims: WorkloadAssertionClaims
): 'service' | 'environment' {
    return row.serviceId === claims.serviceId ? 'service' : 'environment'
}

function envRowTarget(
    row: RuntimeSecretEnvironmentVariableRow,
    claims: WorkloadAssertionClaims,
    refOverride?: string
): ResolvedSecretTarget {
    const scope = envScope(row, claims)
    const classification = classifySecretValue(row.value)
    if (classification?.kind === 'platform_secret') {
        return {
            ref: refOverride ?? envRef(row.key),
            kind: 'platform_secret',
            key: row.key,
            name: null,
            scope,
            dynamic: row.isDynamic,
            value: null,
            variable: null,
            externalReference: null,
            platformKey: classification.key,
        }
    }
    if (classification?.kind === 'external_provider') {
        return {
            ref: classification.ref,
            kind: 'external_provider',
            key: row.key,
            name: null,
            scope,
            dynamic: row.isDynamic,
            value: null,
            variable: null,
            externalReference: classification.reference,
            platformKey: null,
        }
    }
    return {
        ref: envRef(row.key),
        kind: 'environment_variable',
        key: row.key,
        name: null,
        scope,
        dynamic: row.isDynamic,
        value: row.value,
        variable: row.isDynamic
            ? null
            : {
                  id: row.id,
                  secretVersion: row.secretVersion,
                  value: row.value,
              },
        externalReference: null,
        platformKey: null,
    }
}

function bindingTarget(
    binding: RuntimeSecretReferenceBindingRow
): ResolvedSecretTarget {
    const classification = classifySecretValue(binding.value)
    if (classification?.kind === 'platform_secret') {
        return {
            ref: secretNameRef(binding.name),
            kind: 'platform_secret',
            key: binding.name,
            name: binding.name,
            scope: 'project_secret',
            dynamic: binding.isDynamic,
            value: null,
            variable: null,
            externalReference: null,
            platformKey: classification.key,
        }
    }
    if (classification?.kind === 'external_provider') {
        return {
            ref: secretNameRef(binding.name),
            kind: 'external_provider',
            key: binding.name,
            name: binding.name,
            scope: 'project_secret',
            dynamic: binding.isDynamic,
            value: null,
            variable: null,
            externalReference: classification.reference,
            platformKey: null,
        }
    }
    return {
        ref: secretNameRef(binding.name),
        kind: 'secret_reference',
        key: binding.name,
        name: binding.name,
        scope: 'project_secret',
        dynamic: binding.isDynamic,
        value: binding.value,
        variable: binding.isDynamic
            ? null
            : {
                  id: binding.variableId,
                  secretVersion: binding.secretVersion,
                  value: binding.value,
              },
        externalReference: null,
        platformKey: null,
    }
}

function serviceMapTarget(
    key: string,
    value: string
): ResolvedSecretTarget | null {
    const classification = classifySecretValue(value)
    if (classification === null) return null
    if (classification.kind === 'platform_secret') {
        return {
            ref: classification.ref,
            kind: 'platform_secret',
            key,
            name: null,
            scope: 'service',
            dynamic: false,
            value: null,
            variable: null,
            externalReference: null,
            platformKey: classification.key,
        }
    }
    return {
        ref: classification.ref,
        kind: 'external_provider',
        key,
        name: null,
        scope: 'service',
        dynamic: false,
        value: null,
        variable: null,
        externalReference: classification.reference,
        platformKey: null,
    }
}

function resolveTarget(
    rawRef: string,
    scope: SecretScope,
    claims: WorkloadAssertionClaims
): ResolvedSecretTarget | null {
    const trimmed = rawRef.trim()
    if (trimmed.startsWith('env:')) {
        const key = trimmed.slice('env:'.length)
        if (key.length === 0) return null
        const row = scope.visibleEnv.get(key)
        if (row === undefined) return null
        return envRowTarget(row, claims, envRef(key))
    }
    if (trimmed.startsWith('secret:')) {
        const name = trimmed.slice('secret:'.length)
        if (name.length === 0) return null
        const binding = scope.bindings.get(name)
        if (binding === undefined) return null
        return bindingTarget(binding)
    }

    const platformKey = parsePlatformSecretRef(trimmed)
    if (platformKey !== null) {
        for (const row of scope.visibleEnv.values()) {
            const classification = classifySecretValue(row.value)
            if (
                classification?.kind === 'platform_secret' &&
                classification.key === platformKey
            ) {
                return envRowTarget(row, claims, platformSecretRef(platformKey))
            }
        }
        for (const binding of scope.bindings.values()) {
            const classification = classifySecretValue(binding.value)
            if (
                classification?.kind === 'platform_secret' &&
                classification.key === platformKey
            ) {
                return {
                    ...bindingTarget(binding),
                    ref: platformSecretRef(platformKey),
                }
            }
        }
        if (scope.serviceMap !== null) {
            for (const [key, value] of Object.entries(scope.serviceMap)) {
                const classification = classifySecretValue(value)
                if (
                    classification?.kind === 'platform_secret' &&
                    classification.key === platformKey
                ) {
                    return serviceMapTarget(key, value)
                }
            }
        }
        return null
    }

    const externalReference = parseExternalSecretReference(trimmed)
    if (externalReference !== null) {
        const canonical = classifySecretValue(trimmed)
        if (canonical?.kind !== 'external_provider') return null
        for (const row of scope.visibleEnv.values()) {
            const classification = classifySecretValue(row.value)
            if (
                classification?.kind === 'external_provider' &&
                classification.ref === canonical.ref
            ) {
                return envRowTarget(row, claims)
            }
        }
        for (const binding of scope.bindings.values()) {
            const classification = classifySecretValue(binding.value)
            if (
                classification?.kind === 'external_provider' &&
                classification.ref === canonical.ref
            ) {
                return bindingTarget(binding)
            }
        }
        if (scope.serviceMap !== null) {
            for (const [key, value] of Object.entries(scope.serviceMap)) {
                const classification = classifySecretValue(value)
                if (
                    classification?.kind === 'external_provider' &&
                    classification.ref === canonical.ref
                ) {
                    return serviceMapTarget(key, value)
                }
            }
        }
        return null
    }

    return null
}

function buildMetadataEntries(
    scope: SecretScope,
    claims: WorkloadAssertionClaims,
    now: Date
): Map<string, RuntimeSecretMetadata> {
    const entries = new Map<string, RuntimeSecretMetadata>()
    const add = (entry: RuntimeSecretMetadata): void => {
        if (!entries.has(entry.ref)) entries.set(entry.ref, entry)
    }

    for (const row of scope.visibleEnv.values()) {
        const shared = {
            scope: envScope(row, claims),
            isSecret: row.isSecret,
            secretVersion: row.secretVersion,
            rotatedAt: isoOrNull(row.rotatedAt),
            updatedAt: toIso(row.updatedAt),
        }
        const classification = classifySecretValue(row.value)
        if (classification?.kind === 'platform_secret') {
            add({
                ref: envRef(row.key),
                kind: 'platform_secret',
                key: row.key,
                name: null,
                ...shared,
                readable: false,
                rotatable: false,
                refusal: platformRefusal(),
            })
        } else if (classification?.kind === 'external_provider') {
            add({
                ref: classification.ref,
                kind: 'external_provider',
                key: row.key,
                name: null,
                ...shared,
                readable: true,
                rotatable: false,
                refusal: externalRefusal(classification.provider),
            })
        } else {
            add({
                ref: envRef(row.key),
                kind: 'environment_variable',
                key: row.key,
                name: null,
                ...shared,
                readable: true,
                rotatable: !row.isDynamic,
                refusal: row.isDynamic ? dynamicRefusal() : null,
            })
        }
    }

    for (const binding of scope.bindings.values()) {
        const shared = {
            isSecret: binding.isSecret,
            secretVersion: binding.secretVersion,
            rotatedAt: isoOrNull(binding.rotatedAt),
            updatedAt: toIso(binding.updatedAt),
        }
        const classification = classifySecretValue(binding.value)
        if (classification?.kind === 'platform_secret') {
            add({
                ref: secretNameRef(binding.name),
                kind: 'platform_secret',
                key: binding.name,
                name: binding.name,
                scope: 'project_secret',
                ...shared,
                readable: false,
                rotatable: false,
                refusal: platformRefusal(),
            })
        } else if (classification?.kind === 'external_provider') {
            add({
                ref: secretNameRef(binding.name),
                kind: 'external_provider',
                key: binding.name,
                name: binding.name,
                scope: 'project_secret',
                ...shared,
                readable: true,
                rotatable: false,
                refusal: externalRefusal(classification.provider),
            })
        } else {
            add({
                ref: secretNameRef(binding.name),
                kind: 'secret_reference',
                key: binding.name,
                name: binding.name,
                scope: 'project_secret',
                ...shared,
                readable: true,
                rotatable: !binding.isDynamic,
                refusal: binding.isDynamic ? dynamicRefusal() : null,
            })
        }
    }

    if (scope.serviceMap !== null) {
        for (const [key, value] of Object.entries(scope.serviceMap)) {
            const classification = classifySecretValue(value)
            if (classification === null) continue
            if (classification.kind === 'platform_secret') {
                add({
                    ref: classification.ref,
                    kind: 'platform_secret',
                    key,
                    name: null,
                    scope: 'service',
                    isSecret: true,
                    secretVersion: null,
                    rotatedAt: null,
                    updatedAt: toIso(now),
                    readable: false,
                    rotatable: false,
                    refusal: platformRefusal(),
                })
            } else {
                add({
                    ref: classification.ref,
                    kind: 'external_provider',
                    key,
                    name: null,
                    scope: 'service',
                    isSecret: true,
                    secretVersion: null,
                    rotatedAt: null,
                    updatedAt: toIso(now),
                    readable: true,
                    rotatable: false,
                    refusal: externalRefusal(classification.provider),
                })
            }
        }
    }

    return entries
}

function attemptStore<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppSecretsServiceError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) => {
            if (
                cause instanceof RuntimeAppSecretsInvalidArgumentError ||
                cause instanceof RuntimeAppSecretsForbiddenError ||
                cause instanceof RuntimeAppSecretsNotFoundError ||
                cause instanceof RuntimeAppSecretsPreconditionError ||
                cause instanceof RuntimeAppSecretsConflictError ||
                cause instanceof RuntimeAppSecretsUnavailableError
            ) {
                return cause
            }
            return new RuntimeAppSecretsUnavailableError('store_unavailable')
        },
    })
}

function auditEvent(
    claims: WorkloadAssertionClaims,
    now: Date,
    params: AuditEventParams
) {
    return {
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        action: params.action,
        resourceType: 'secret',
        resourceId: params.resourceId,
        outcome: params.outcome,
        reason: params.reason ?? null,
        requestId: claims.requestId,
        traceparent: claims.traceparent,
        leaseId: params.leaseId ?? null,
        metadata: params.metadata ?? null,
        createdAt: now,
    }
}

function recordAuditBestEffort(
    repository: RuntimeAppSecretsRepositoryShape,
    event: ReturnType<typeof auditEvent>
): Effect.Effect<void> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            await repository.recordAudit(event)
            signal.throwIfAborted()
        },
        catch: (cause) => cause,
    }).pipe(Effect.catch(() => Effect.succeed(undefined)))
}

function failAudited(
    repository: RuntimeAppSecretsRepositoryShape,
    claims: WorkloadAssertionClaims,
    now: Date,
    params: FailAuditParams,
    error: RuntimeAppSecretsServiceError
): Effect.Effect<never, RuntimeAppSecretsServiceError> {
    const event = auditEvent(claims, now, {
        action: params.action,
        outcome: params.outcome,
        resourceId: params.resourceId,
        reason: error.reason,
        leaseId: params.leaseId ?? null,
        metadata: params.metadata ?? null,
    })
    return Effect.gen(function* () {
        yield* recordAuditBestEffort(repository, event)
        return yield* Effect.fail(error)
    })
}

function leaseView(params: {
    readonly id: string
    readonly action: RuntimeAppSecretAction
    readonly status: RuntimeSecretLease['status']
    readonly issuedAt: Date
    readonly expiresAt: Date
    readonly revokedAt: Date | null
    readonly usedAt: Date | null
}): RuntimeSecretLease {
    return {
        id: params.id,
        action: params.action,
        status: params.status,
        issuedAt: toIso(params.issuedAt),
        expiresAt: toIso(params.expiresAt),
        revokedAt: params.revokedAt === null ? null : toIso(params.revokedAt),
        usedAt: params.usedAt === null ? null : toIso(params.usedAt),
    }
}

/**
 * Runtime-app secrets service: scoped metadata, single-ref reveal and
 * rotation with short-lived leases and an append-only audit trail.
 */
export class RuntimeAppSecretsService extends Context.Service<
    RuntimeAppSecretsService,
    RuntimeAppSecretsServiceShape
>()('runtime/RuntimeAppSecretsService') {
    static readonly live = class RuntimeAppSecretsServiceImpl implements RuntimeAppSecretsServiceShape {
        private readonly now: () => Date
        private readonly readTtlSeconds: number
        private readonly rotateTtlSeconds: number

        constructor(options: RuntimeAppSecretsServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
            const fallbackTtl = options.ttlSeconds ?? DEFAULT_READ_TTL_SECONDS
            this.readTtlSeconds = options.readTtlSeconds ?? fallbackTtl
            this.rotateTtlSeconds =
                options.rotateTtlSeconds ??
                options.ttlSeconds ??
                DEFAULT_ROTATE_TTL_SECONDS
        }

        list(
            claims: WorkloadAssertionClaims,
            query: RuntimeSecretsListQuery
        ): ReturnType<RuntimeAppSecretsServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppSecretsRepository
                const now = this.now()
                if (query.includeValues === true) {
                    return yield* failAudited(
                        repository,
                        claims,
                        now,
                        {
                            action: 'secrets.list',
                            outcome: 'denied',
                            resourceId: null,
                        },
                        new RuntimeAppSecretsForbiddenError(
                            'bulk_read_forbidden',
                            'Bulk secret value reads are not allowed'
                        )
                    )
                }
                const envRows = yield* attemptStore(() =>
                    repository.environmentVariableRows(claims)
                )
                const serviceMap = yield* attemptStore(() =>
                    repository.serviceEnvironmentMap(claims)
                )
                const bindingRows = yield* attemptStore(() =>
                    repository.secretReferenceBindings(claims)
                )
                const scope = buildScope(
                    claims,
                    envRows,
                    bindingRows,
                    serviceMap
                )
                const entries = buildMetadataEntries(scope, claims, now)
                if (repository.ownedSecrets !== undefined) {
                    const ownedRows = yield* attemptStore(() => {
                        if (repository.ownedSecrets === undefined) {
                            return Promise.reject(
                                new Error('ownedSecrets unavailable')
                            )
                        }
                        return repository.ownedSecrets(claims)
                    })
                    for (const row of ownedRows) {
                        const ref = appSecretRef(row.name)
                        if (entries.has(ref)) continue
                        const binding =
                            repository.ownedBindingForDeployment === undefined
                                ? null
                                : yield* attemptStore(() => {
                                      if (
                                          repository.ownedBindingForDeployment ===
                                          undefined
                                      ) {
                                          return Promise.reject(
                                              new Error(
                                                  'ownedBindingForDeployment unavailable'
                                              )
                                          )
                                      }
                                      return repository.ownedBindingForDeployment(
                                          claims,
                                          row.id
                                      )
                                  })
                        const bindingActive =
                            binding !== null &&
                            binding.status === 'active' &&
                            (binding.expiresAt === null ||
                                binding.expiresAt.getTime() > now.getTime())
                        entries.set(ref, {
                            ref,
                            kind: 'app_owned',
                            key: row.name,
                            name: row.name,
                            scope: 'service',
                            isSecret: true,
                            secretVersion: row.version,
                            rotatedAt: isoOrNull(row.rotatedAt),
                            updatedAt: toIso(row.updatedAt),
                            readable: bindingActive,
                            rotatable: false,
                            refusal: bindingActive
                                ? null
                                : {
                                      code: 'binding_inactive',
                                      reason: 'The app-owned secret is not actively bound to this deployment',
                                      dependency: null,
                                      manualPath: null,
                                  },
                        })
                    }
                }
                const secrets: RuntimeSecretMetadata[] = []
                for (const ref of [...entries.keys()].sort()) {
                    const entry = entries.get(ref)
                    if (entry === undefined) continue
                    const grants = yield* attemptStore(() =>
                        repository.secretGrants(claims, ref)
                    )
                    const decision = resolveSecretGrant(grants, claims, ref)
                    let readable = entry.readable
                    let rotatable = entry.rotatable
                    let refusal = entry.refusal
                    if (!decision.allowRead) {
                        readable = false
                        refusal ??= readForbiddenRefusal();
                    }
                    if (!decision.allowRotate) {
                        rotatable = false
                        refusal ??= rotateForbiddenRefusal();
                    }
                    secrets.push({
                        ...entry,
                        readable,
                        rotatable,
                        refusal,
                    })
                }
                return {
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    secrets,
                    generatedAt: toIso(now),
                }
            })
        }

        read(
            claims: WorkloadAssertionClaims,
            input: RuntimeSecretReadInput
        ): ReturnType<RuntimeAppSecretsServiceShape['read']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppSecretsRepository
                const now = this.now()
                const fail = (
                    outcome: 'denied' | 'failed',
                    resourceId: string | null,
                    error: RuntimeAppSecretsServiceError
                ) =>
                    failAudited(
                        repository,
                        claims,
                        now,
                        {
                            action: 'secrets.read',
                            outcome,
                            resourceId,
                        },
                        error
                    )

                if (input.refs !== undefined && input.refs.length > 1) {
                    return yield* fail(
                        'denied',
                        null,
                        new RuntimeAppSecretsForbiddenError(
                            'bulk_read_forbidden',
                            'Bulk secret value reads are not allowed'
                        )
                    )
                }
                const rawRef = (input.ref ?? input.refs?.[0] ?? '').trim()
                if (rawRef.length === 0) {
                    return yield* fail(
                        'failed',
                        null,
                        new RuntimeAppSecretsInvalidArgumentError(
                            'invalid_secret_ref',
                            'A secret ref is required'
                        )
                    )
                }

                const appSecretName = parseAppSecretRef(rawRef)
                if (appSecretName !== null) {
                    const ref = appSecretRef(appSecretName)
                    const owned =
                        repository.ownedSecretByName === undefined
                            ? null
                            : yield* attemptStore(() => {
                                  if (
                                      repository.ownedSecretByName === undefined
                                  ) {
                                      return Promise.reject(
                                          new Error(
                                              'ownedSecretByName unavailable'
                                          )
                                      )
                                  }
                                  return repository.ownedSecretByName(
                                      claims,
                                      appSecretName
                                  )
                              })
                    if (owned?.status !== 'active') {
                        return yield* fail(
                            'failed',
                            ref,
                            new RuntimeAppSecretsNotFoundError(
                                'secret_not_found'
                            )
                        )
                    }
                    const binding =
                        repository.ownedBindingForDeployment === undefined
                            ? null
                            : yield* attemptStore(() => {
                                  if (
                                      repository.ownedBindingForDeployment ===
                                      undefined
                                  ) {
                                      return Promise.reject(
                                          new Error(
                                              'ownedBindingForDeployment unavailable'
                                          )
                                      )
                                  }
                                  return repository.ownedBindingForDeployment(
                                      claims,
                                      owned.id
                                  )
                              })
                    if (binding === null) {
                        return yield* fail(
                            'failed',
                            ref,
                            new RuntimeAppSecretsNotFoundError(
                                'secret_binding_not_found'
                            )
                        )
                    }
                    if (
                        binding.status !== 'active' ||
                        (binding.expiresAt !== null &&
                            binding.expiresAt.getTime() <= now.getTime())
                    ) {
                        const expired =
                            binding.status === 'expired' ||
                            (binding.expiresAt !== null &&
                                binding.expiresAt.getTime() <= now.getTime())
                        return yield* fail(
                            'denied',
                            ref,
                            new RuntimeAppSecretsPreconditionError(
                                expired
                                    ? 'secret_binding_expired'
                                    : 'secret_binding_revoked',
                                expired
                                    ? 'The secret binding has expired'
                                    : 'The secret binding is revoked',
                                { dependency: null, manualPath: null }
                            )
                        )
                    }
                    const grants = yield* attemptStore(() =>
                        repository.secretGrants(claims, ref)
                    )
                    const decision = resolveSecretGrantPolicy(
                        grants,
                        claims,
                        ref,
                        now
                    )
                    if (decision.deniedReason !== null || !decision.allowRead) {
                        return yield* fail(
                            'denied',
                            ref,
                            new RuntimeAppSecretsForbiddenError(
                                decision.deniedReason ?? 'forbidden',
                                decision.deniedReason === 'grant_revoked'
                                    ? 'Workload grant for this secret is revoked'
                                    : decision.deniedReason === 'grant_expired'
                                      ? 'Workload grant for this secret is expired'
                                      : 'Workload grant does not allow reading this secret'
                            )
                        )
                    }
                    if (decision.stepUpRequired) {
                        return yield* fail(
                            'denied',
                            ref,
                            new RuntimeAppSecretsPreconditionError(
                                'step_up_required',
                                'A critical step-up proof is required to access this secret',
                                {
                                    dependency: 'identity-step-up',
                                    manualPath: STEP_UP_MANUAL_PATH,
                                }
                            )
                        )
                    }
                    const value = owned.valueCiphertext
                    if (
                        typeof value !== 'string' ||
                        value.trim().length === 0
                    ) {
                        return yield* fail(
                            'failed',
                            ref,
                            new RuntimeAppSecretsNotFoundError(
                                'secret_not_found'
                            )
                        )
                    }
                    const reusableLease =
                        repository.activeReadLeaseForBinding === undefined
                            ? null
                            : yield* attemptStore(() => {
                                  if (
                                      repository.activeReadLeaseForBinding ===
                                      undefined
                                  ) {
                                      return Promise.reject(
                                          new Error(
                                              'activeReadLeaseForBinding unavailable'
                                          )
                                      )
                                  }
                                  return repository.activeReadLeaseForBinding(
                                      claims,
                                      ref,
                                      binding.id,
                                      now
                                  )
                              })
                    let leaseId: string
                    let issuedAt: Date
                    let expiresAt: Date
                    if (reusableLease !== null) {
                        leaseId = reusableLease.id
                        issuedAt = reusableLease.issuedAt
                        expiresAt = reusableLease.expiresAt
                        yield* attemptStore(() =>
                            repository.updateLeaseStatus(leaseId, 'used', {
                                usedAt: now,
                            })
                        )
                    } else {
                        yield* attemptStore(() =>
                            repository.revokeActiveLeases({
                                claims,
                                ref,
                                action: 'read',
                                now,
                            })
                        )
                        expiresAt = new Date(
                            now.getTime() + this.readTtlSeconds * 1000
                        )
                        leaseId = randomUUID()
                        issuedAt = now
                        yield* attemptStore(() =>
                            repository.insertLease({
                                id: leaseId,
                                organizationId: claims.organizationId,
                                projectId: claims.projectId,
                                environmentId: claims.environmentId,
                                environment: claims.environment,
                                serviceId: claims.serviceId,
                                deploymentId: claims.deploymentId,
                                workloadId: claims.sub,
                                secretRef: ref,
                                secretKind: 'app_owned',
                                secretVersion: owned.version,
                                bindingId: binding.id,
                                action: 'read',
                                status: 'used',
                                issuedAt: now,
                                expiresAt,
                                revokedAt: null,
                                usedAt: now,
                                reason: null,
                                metadata: null,
                                createdAt: now,
                            })
                        )
                    }
                    yield* Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            await repository.recordAudit(
                                auditEvent(claims, now, {
                                    action: 'secrets.read',
                                    outcome: 'allowed',
                                    resourceId: ref,
                                    leaseId,
                                    metadata: {
                                        kind: 'app_owned',
                                        secretVersion: owned.version,
                                        bindingId: binding.id,
                                    },
                                })
                            )
                            signal.throwIfAborted()
                        },
                        catch: () =>
                            new RuntimeAppSecretsUnavailableError(
                                'audit_unavailable'
                            ),
                    })
                    return {
                        ref,
                        kind: 'app_owned' as const,
                        value,
                        lease: leaseView({
                            id: leaseId,
                            action: 'read',
                            status: 'used',
                            issuedAt,
                            expiresAt,
                            revokedAt: null,
                            usedAt: now,
                        }),
                        revealedAt: toIso(now),
                    }
                }

                const envRows = yield* attemptStore(() =>
                    repository.environmentVariableRows(claims)
                )
                const serviceMap = yield* attemptStore(() =>
                    repository.serviceEnvironmentMap(claims)
                )
                const bindingRows = yield* attemptStore(() =>
                    repository.secretReferenceBindings(claims)
                )
                const scope = buildScope(
                    claims,
                    envRows,
                    bindingRows,
                    serviceMap
                )
                const target = resolveTarget(rawRef, scope, claims)
                if (target === null) {
                    return yield* fail(
                        'failed',
                        rawRef,
                        new RuntimeAppSecretsNotFoundError('secret_not_found')
                    )
                }
                if (target.kind === 'platform_secret') {
                    return yield* fail(
                        'denied',
                        target.ref,
                        new RuntimeAppSecretsPreconditionError(
                            'platform_secret_binding',
                            PLATFORM_BINDING_REASON,
                            {
                                dependency: 'platform-secrets',
                                manualPath: PLATFORM_SECRET_MANUAL_PATH,
                            }
                        )
                    )
                }
                if (target.dynamic) {
                    return yield* fail(
                        'denied',
                        target.ref,
                        new RuntimeAppSecretsPreconditionError(
                            'unsupported',
                            'Dynamic variable templates cannot be revealed',
                            { dependency: null, manualPath: null }
                        )
                    )
                }
                const grants = yield* attemptStore(() =>
                    repository.secretGrants(claims, target.ref)
                )
                const decision = resolveSecretGrantPolicy(
                    grants,
                    claims,
                    target.ref,
                    now
                )
                if (decision.deniedReason !== null || !decision.allowRead) {
                    return yield* fail(
                        'denied',
                        target.ref,
                        new RuntimeAppSecretsForbiddenError(
                            decision.deniedReason ?? 'forbidden',
                            'Workload grant does not allow reading this secret'
                        )
                    )
                }
                if (decision.stepUpRequired) {
                    return yield* fail(
                        'denied',
                        target.ref,
                        new RuntimeAppSecretsPreconditionError(
                            'step_up_required',
                            'A critical step-up proof is required to access this secret',
                            {
                                dependency: 'identity-step-up',
                                manualPath: STEP_UP_MANUAL_PATH,
                            }
                        )
                    )
                }

                let value: string
                if (target.kind === 'external_provider') {
                    const reference = target.externalReference
                    const provider =
                        reference === null
                            ? null
                            : externalSecretProviderFor(reference.provider)
                    if (reference === null || provider === null) {
                        const dependency =
                            reference?.provider ?? 'external_provider'
                        return yield* fail(
                            'failed',
                            target.ref,
                            new RuntimeAppSecretsUnavailableError(
                                'provider_unavailable',
                                {
                                    dependency,
                                    manualPath:
                                        PROVIDER_UNAVAILABLE_MANUAL_PATH,
                                }
                            )
                        )
                    }
                    const resolved = yield* Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const value = await provider.resolve(reference)
                            signal.throwIfAborted()
                            return value
                        },
                        catch: () => null,
                    }).pipe(Effect.catch(() => Effect.succeed(null)))
                    if (
                        resolved === null ||
                        resolved.trim().length === 0
                    ) {
                        return yield* fail(
                            'failed',
                            target.ref,
                            new RuntimeAppSecretsUnavailableError(
                                'provider_unavailable',
                                {
                                    dependency: reference.provider,
                                    manualPath:
                                        PROVIDER_UNAVAILABLE_MANUAL_PATH,
                                }
                            )
                        )
                    }
                    value = resolved
                } else {
                    if (target.value === null) {
                        return yield* fail(
                            'failed',
                            target.ref,
                            new RuntimeAppSecretsNotFoundError(
                                'secret_not_found'
                            )
                        )
                    }
                    value = target.value
                }

                yield* attemptStore(() =>
                    repository.revokeActiveLeases({
                        claims,
                        ref: target.ref,
                        action: 'read',
                        now,
                    })
                )
                const expiresAt = new Date(
                    now.getTime() + this.readTtlSeconds * 1000
                )
                const leaseId = randomUUID()
                yield* attemptStore(() =>
                    repository.insertLease({
                        id: leaseId,
                        organizationId: claims.organizationId,
                        projectId: claims.projectId,
                        environmentId: claims.environmentId,
                        environment: claims.environment,
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        workloadId: claims.sub,
                        secretRef: target.ref,
                        secretKind: target.kind,
                        action: 'read',
                        status: 'used',
                        issuedAt: now,
                        expiresAt,
                        revokedAt: null,
                        usedAt: now,
                        reason: null,
                        metadata: null,
                        createdAt: now,
                    })
                )
                yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        await repository.recordAudit(
                            auditEvent(claims, now, {
                                action: 'secrets.read',
                                outcome: 'allowed',
                                resourceId: target.ref,
                                leaseId,
                                metadata: null,
                            })
                        )
                        signal.throwIfAborted()
                    },
                    catch: () =>
                        new RuntimeAppSecretsUnavailableError(
                            'audit_unavailable'
                        ),
                })
                return {
                    ref: target.ref,
                    kind: target.kind,
                    value,
                    lease: leaseView({
                        id: leaseId,
                        action: 'read',
                        status: 'used',
                        issuedAt: now,
                        expiresAt,
                        revokedAt: null,
                        usedAt: now,
                    }),
                    revealedAt: toIso(now),
                }
            })
        }

        rotate(
            claims: WorkloadAssertionClaims,
            input: RuntimeSecretRotateInput
        ): ReturnType<RuntimeAppSecretsServiceShape['rotate']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppSecretsRepository
                const now = this.now()
                const fail = (
                    outcome: 'denied' | 'failed',
                    resourceId: string | null,
                    error: RuntimeAppSecretsServiceError
                ) =>
                    failAudited(
                        repository,
                        claims,
                        now,
                        {
                            action: 'secrets.rotate',
                            outcome,
                            resourceId,
                        },
                        error
                    )

                const rawRef = input.ref.trim()
                if (rawRef.length === 0) {
                    return yield* fail(
                        'failed',
                        null,
                        new RuntimeAppSecretsInvalidArgumentError(
                            'invalid_secret_ref',
                            'A secret ref is required'
                        )
                    )
                }
                const envRows = yield* attemptStore(() =>
                    repository.environmentVariableRows(claims)
                )
                const serviceMap = yield* attemptStore(() =>
                    repository.serviceEnvironmentMap(claims)
                )
                const bindingRows = yield* attemptStore(() =>
                    repository.secretReferenceBindings(claims)
                )
                const scope = buildScope(
                    claims,
                    envRows,
                    bindingRows,
                    serviceMap
                )
                const target = resolveTarget(rawRef, scope, claims)
                if (target === null) {
                    return yield* fail(
                        'failed',
                        rawRef,
                        new RuntimeAppSecretsNotFoundError('secret_not_found')
                    )
                }
                if (target.kind === 'platform_secret') {
                    return yield* fail(
                        'denied',
                        target.ref,
                        new RuntimeAppSecretsPreconditionError(
                            'platform_secret_binding',
                            PLATFORM_BINDING_REASON,
                            {
                                dependency: 'platform-secrets',
                                manualPath: PLATFORM_SECRET_MANUAL_PATH,
                            }
                        )
                    )
                }
                if (target.kind === 'external_provider') {
                    const provider =
                        target.externalReference?.provider ??
                        'external_provider'
                    return yield* fail(
                        'denied',
                        target.ref,
                        new RuntimeAppSecretsPreconditionError(
                            'unsupported',
                            EXTERNAL_ROTATE_REASON,
                            {
                                dependency: provider,
                                manualPath: EXTERNAL_ROTATE_ERROR_MANUAL_PATH,
                            }
                        )
                    )
                }
                const grants = yield* attemptStore(() =>
                    repository.secretGrants(claims, target.ref)
                )
                const decision = resolveSecretGrant(grants, claims, target.ref)
                if (!decision.allowRotate) {
                    return yield* fail(
                        'denied',
                        target.ref,
                        new RuntimeAppSecretsForbiddenError(
                            'forbidden',
                            'Workload grant does not allow rotating this secret'
                        )
                    )
                }
                if (decision.stepUpRequired) {
                    return yield* fail(
                        'denied',
                        target.ref,
                        new RuntimeAppSecretsPreconditionError(
                            'step_up_required',
                            'A critical step-up proof is required to rotate this secret',
                            {
                                dependency: 'identity-step-up',
                                manualPath: STEP_UP_MANUAL_PATH,
                            }
                        )
                    )
                }
                if (target.dynamic) {
                    return yield* fail(
                        'denied',
                        target.ref,
                        new RuntimeAppSecretsPreconditionError(
                            'unsupported',
                            DYNAMIC_ROTATE_REASON,
                            { dependency: null, manualPath: null }
                        )
                    )
                }
                if (target.variable === null) {
                    return yield* fail(
                        'denied',
                        target.ref,
                        new RuntimeAppSecretsPreconditionError(
                            'unsupported',
                            'This secret reference cannot be rotated',
                            { dependency: null, manualPath: null }
                        )
                    )
                }

                const variable = target.variable
                const newValue = randomBytes(32).toString('base64url')
                const updated = yield* attemptStore(() =>
                    repository.rotateEnvironmentVariable({
                        id: variable.id,
                        expectedVersion: variable.secretVersion,
                        previousValue: variable.value,
                        newValue,
                        now,
                    })
                )
                if (updated === null) {
                    return yield* fail(
                        'failed',
                        target.ref,
                        new RuntimeAppSecretsConflictError(
                            'rotation_conflict',
                            'Secret changed while rotating; retry with the latest version'
                        )
                    )
                }
                const revokedLeaseIds = yield* attemptStore(() =>
                    repository.revokeActiveLeases({
                        claims,
                        ref: target.ref,
                        now,
                    })
                )
                const expiresAt = new Date(
                    now.getTime() + this.rotateTtlSeconds * 1000
                )
                const leaseId = randomUUID()
                yield* attemptStore(() =>
                    repository.insertLease({
                        id: leaseId,
                        organizationId: claims.organizationId,
                        projectId: claims.projectId,
                        environmentId: claims.environmentId,
                        environment: claims.environment,
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        workloadId: claims.sub,
                        secretRef: target.ref,
                        secretKind: target.kind,
                        action: 'rotate',
                        status: 'active',
                        issuedAt: now,
                        expiresAt,
                        revokedAt: null,
                        usedAt: null,
                        reason: null,
                        metadata: null,
                        createdAt: now,
                    })
                )
                yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        await repository.recordAudit(
                            auditEvent(claims, now, {
                                action: 'secrets.rotate',
                                outcome: 'allowed',
                                resourceId: target.ref,
                                leaseId,
                                metadata: {
                                    secretVersion: updated.secretVersion,
                                    kind: target.kind,
                                },
                            })
                        )
                        signal.throwIfAborted()
                    },
                    catch: () =>
                        new RuntimeAppSecretsUnavailableError(
                            'audit_unavailable'
                        ),
                })
                return {
                    ref: target.ref,
                    kind: target.kind,
                    rotated: true as const,
                    secretVersion: updated.secretVersion,
                    rotatedAt: toIso(now),
                    lease: leaseView({
                        id: leaseId,
                        action: 'rotate',
                        status: 'active',
                        issuedAt: now,
                        expiresAt,
                        revokedAt: null,
                        usedAt: null,
                    }),
                    revokedLeaseIds,
                }
            })
        }
    }
}

import { Context, Effect, Option } from 'effect'

import {
    RUNTIME_DATABASE_CREDENTIAL_QUOTA_PER_DATABASE,
    type RuntimeDatabaseConnectionDelivery,
    type RuntimeDatabaseCredentialLease,
    type RuntimeDatabaseCredentialLeaseInput,
    type RuntimeDatabaseCredentialLeaseStatus,
    type RuntimeDatabaseCredentialRedeem,
    type RuntimeDatabaseCredentialRedeemInput,
    type RuntimeDatabaseCredentialRevoke,
    type RuntimeDatabaseCredentialRevokeInput,
    type RuntimeDatabaseCredentialsList,
    type RuntimeDatabaseCredentialsListQuery,
    type RuntimeDatabaseEngine,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import { databaseConnectionString } from '../database/managed-database/managed-database.rules'
import {
    DatabaseConnectionDeliveryError,
    DatabaseConnectionDeliveryWriter,
} from '../deployment/services/database-connection-delivery/database-connection-delivery.writer'
import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import {
    RuntimeAppG03Repository,
    recordRuntimeAppG03Audit,
} from './runtime-app.g03.repository'
import {
    databaseCredentialRef,
    databaseHostForRow,
    selectWorkloadDatabase,
    type WorkloadManagedDatabaseRow,
} from './runtime-app.g03.rules'
import {
    DATABASE_CONNECTION_HELPER_DEPENDENCY,
    DATABASE_CONNECTION_HELPER_MANUAL_PATH,
    DATABASE_CREDENTIAL_MANUAL_PATH,
    DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
    DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH,
    DATABASE_SECRET_STORE_DEPENDENCY,
    DATABASE_SECRET_STORE_MANUAL_PATH,
    buildCredentialEnvelope,
    credentialRequestHash,
    credentialSecretRef,
    decodeLeaseCursor,
    effectiveCredentialLeaseStatus,
    encodeLeaseCursor,
    isCredentialLeaseExpired,
    parseCredentialEnvelope,
    resolveCredentialOverlap,
    resolveCredentialTtl,
    sanitizeRevokeReason,
} from './runtime-app.database-credentials.rules'
import {
    RuntimeDatabaseCredentialLeaseIdempotencyConflictError,
    RuntimeDatabaseCredentialRepository,
    RuntimeDatabaseCredentialSourcePort,
    toRuntimeDatabaseCredentialLease,
    type RuntimeDatabaseCredentialLeaseRecord,
} from './runtime-app.database-credentials.repository'
import {
    DATABASE_CONNECTION_DELIVERY_TARGET_DIR,
    RuntimeDatabaseConnectionDeliveryConfigPort,
    buildDatabaseConnectionDeliveryPlan,
    validateDeliveryPath,
} from './runtime-app.database-delivery.rules'

export type RuntimeAppDatabaseCredentialsServiceOptions = {
    readonly now?: () => Date
}

export type RuntimeDatabaseCredentialLeaseOptions = {
    readonly idempotencyKey?: string | null
}

const LEASE_IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7e]{1,200}$/

export function normalizeDatabaseCredentialLeaseIdempotencyKey(
    raw: string | null | undefined
):
    | { readonly ok: true; readonly value: string | null }
    | {
          readonly ok: false
          readonly reason: string
          readonly message: string
      } {
    if (raw === undefined || raw === null) return { ok: true, value: null }
    if (
        typeof raw !== 'string' ||
        raw.length === 0 ||
        raw.length > 200 ||
        !LEASE_IDEMPOTENCY_KEY_PATTERN.test(raw)
    ) {
        return {
            ok: false,
            reason: 'invalid_idempotency_key',
            message:
                'Idempotency key must be 1-200 printable ASCII characters without whitespace',
        }
    }
    return { ok: true, value: raw }
}

export type RuntimeAppDatabaseCredentialsRequirements =
    RuntimeAppG03Repository | RuntimeDatabaseCredentialRepository

export type RuntimeAppDatabaseCredentialsServiceShape = {
    readonly list: (
        claims: WorkloadAssertionClaims,
        query: RuntimeDatabaseCredentialsListQuery
    ) => Effect.Effect<
        RuntimeDatabaseCredentialsList,
        RuntimeAppG03ServiceError,
        RuntimeAppDatabaseCredentialsRequirements
    >
    readonly lease: (
        claims: WorkloadAssertionClaims,
        input: RuntimeDatabaseCredentialLeaseInput,
        options?: RuntimeDatabaseCredentialLeaseOptions
    ) => Effect.Effect<
        RuntimeDatabaseCredentialLease,
        RuntimeAppG03ServiceError,
        RuntimeAppDatabaseCredentialsRequirements
    >
    readonly redeem: (
        claims: WorkloadAssertionClaims,
        input: RuntimeDatabaseCredentialRedeemInput
    ) => Effect.Effect<
        RuntimeDatabaseCredentialRedeem,
        RuntimeAppG03ServiceError,
        RuntimeAppDatabaseCredentialsRequirements
    >
    readonly revoke: (
        claims: WorkloadAssertionClaims,
        input: RuntimeDatabaseCredentialRevokeInput
    ) => Effect.Effect<
        RuntimeDatabaseCredentialRevoke,
        RuntimeAppG03ServiceError,
        RuntimeAppDatabaseCredentialsRequirements
    >
    readonly connectionDelivery: (
        claims: WorkloadAssertionClaims,
        query: { readonly databaseId?: string | undefined }
    ) => Effect.Effect<
        RuntimeDatabaseConnectionDelivery,
        RuntimeAppG03ServiceError,
        RuntimeAppDatabaseCredentialsRequirements
    >
}

function attemptStore<T>(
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
            new RuntimeAppG03UnavailableError(
                'database_store_unavailable',
                'The database credential store is unavailable'
            ),
    })
}

function selectDatabase(
    rows: readonly WorkloadManagedDatabaseRow[],
    databaseId: string | undefined
): Effect.Effect<WorkloadManagedDatabaseRow, RuntimeAppG03ServiceError> {
    const selection = selectWorkloadDatabase(
        rows,
        databaseId,
        'database_not_bound'
    )
    if (selection.ok) return Effect.succeed(selection.row)
    if (selection.code === 'invalid_argument') {
        return Effect.fail(
            new RuntimeAppG03InvalidArgumentError(
                selection.reason || 'database_id_required',
                selection.message
            )
        )
    }
    return Effect.fail(
        new RuntimeAppG03NotFoundError(
            'database_not_bound',
            'Managed database is not bound to this workload'
        )
    )
}

function ensureDatabaseRunning(
    row: Pick<WorkloadManagedDatabaseRow, 'status'>
): Effect.Effect<void, RuntimeAppG03PreconditionError> {
    if (row.status === 'running') return Effect.succeed(undefined)
    return Effect.fail(
        new RuntimeAppG03PreconditionError(
            'database_not_ready',
            'Managed database is not ready for credential delivery',
            {
                dependency: 'managed-database',
                manualPath: DATABASE_CREDENTIAL_MANUAL_PATH,
            }
        )
    )
}

function credentialUnavailable(): RuntimeAppG03PreconditionError {
    return new RuntimeAppG03PreconditionError(
        'database_credential_unavailable',
        'The managed database credential is unavailable',
        {
            dependency: 'managed-database',
            manualPath: DATABASE_CREDENTIAL_MANUAL_PATH,
        }
    )
}

export class RuntimeAppDatabaseCredentialsService extends Context.Service<
    RuntimeAppDatabaseCredentialsService,
    RuntimeAppDatabaseCredentialsServiceShape
>()('runtime/RuntimeAppDatabaseCredentialsService') {
    static readonly live = class RuntimeAppDatabaseCredentialsServiceImpl implements RuntimeAppDatabaseCredentialsServiceShape {
        private readonly now: () => Date

        constructor(options: RuntimeAppDatabaseCredentialsServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
        }

        private loadRows(
            claims: WorkloadAssertionClaims
        ): Effect.Effect<
            WorkloadManagedDatabaseRow[],
            RuntimeAppG03ServiceError,
            RuntimeAppG03Repository
        > {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppG03Repository
                return yield* attemptStore(() =>
                    repository.managedDatabasesForWorkload(claims)
                )
            })
        }

        private resolveSource(
            claims: WorkloadAssertionClaims,
            selected: WorkloadManagedDatabaseRow
        ): Effect.Effect<
            {
                readonly engine: RuntimeDatabaseEngine
                readonly databaseName: string
                readonly username: string
                readonly password: string
                readonly host: string
                readonly port: number
            },
            RuntimeAppG03ServiceError
        > {
            return Effect.gen(function* () {
                const maybeSource = yield* Effect.serviceOption(
                    RuntimeDatabaseCredentialSourcePort
                )
                if (Option.isNone(maybeSource)) {
                    return yield* Effect.fail(
                        new RuntimeAppG03UnavailableError(
                            'database_secret_store_unavailable',
                            'The managed database credential secret store is unavailable',
                            {
                                dependency: DATABASE_SECRET_STORE_DEPENDENCY,
                                manualPath: DATABASE_SECRET_STORE_MANUAL_PATH,
                            }
                        )
                    )
                }
                const resolved = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await maybeSource.value.resolve({
                            organizationId: claims.organizationId,
                            projectId: selected.projectId,
                            serviceId: selected.serviceId,
                            managedDatabaseId: selected.id,
                        })
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () =>
                        new RuntimeAppG03UnavailableError(
                            'database_secret_store_unavailable',
                            'The managed database credential secret store is unavailable',
                            {
                                dependency: DATABASE_SECRET_STORE_DEPENDENCY,
                                manualPath: DATABASE_SECRET_STORE_MANUAL_PATH,
                            }
                        ),
                })
                if (resolved === null) {
                    return yield* Effect.fail(credentialUnavailable())
                }
                if (resolved.status !== 'running') {
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            'database_not_ready',
                            'Managed database is not running',
                            {
                                dependency: 'managed-database',
                                manualPath: DATABASE_CREDENTIAL_MANUAL_PATH,
                            }
                        )
                    )
                }
                if (
                    typeof resolved.password !== 'string' ||
                    resolved.password.length === 0 ||
                    typeof resolved.host !== 'string' ||
                    resolved.host.trim() === '' ||
                    typeof resolved.port !== 'number' ||
                    !Number.isInteger(resolved.port) ||
                    resolved.port <= 0
                ) {
                    return yield* Effect.fail(credentialUnavailable())
                }
                return {
                    engine: resolved.engine,
                    databaseName: resolved.databaseName,
                    username: resolved.username,
                    password: resolved.password,
                    host: resolved.host,
                    port: resolved.port,
                }
            })
        }

        private audit(
            claims: WorkloadAssertionClaims,
            input: {
                readonly action: string
                readonly outcome: 'allowed' | 'denied' | 'failed'
                readonly leaseId?: string | null
                readonly reason?: string | null
                readonly metadata?: Record<string, unknown>
                readonly now: Date
            }
        ): Effect.Effect<void, never, RuntimeAppG03Repository> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeAppG03Repository
                yield* recordRuntimeAppG03Audit(repository, {
                    claims,
                    action: input.action,
                    resourceType: 'database_credential_lease',
                    resourceId: input.leaseId ?? null,
                    outcome: input.outcome,
                    reason: input.reason ?? null,
                    leaseId: input.leaseId ?? null,
                    metadata: input.metadata ?? null,
                    createdAt: input.now,
                })
            })
        }

        list(
            claims: WorkloadAssertionClaims,
            query: RuntimeDatabaseCredentialsListQuery
        ): ReturnType<RuntimeAppDatabaseCredentialsServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const limit = query.limit ?? 20
                if (
                    typeof limit !== 'number' ||
                    !Number.isInteger(limit) ||
                    limit < 1 ||
                    limit > 100
                ) {
                    return yield* Effect.fail(
                        new RuntimeAppG03InvalidArgumentError(
                            'invalid_limit',
                            'Credential lease list limit must be between 1 and 100'
                        )
                    )
                }
                let cursor:
                    { readonly issuedAt: Date; readonly id: string } | undefined
                if (query.cursor !== undefined && query.cursor.trim() !== '') {
                    const decoded = decodeLeaseCursor(query.cursor.trim())
                    if (decoded === null) {
                        return yield* Effect.fail(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_cursor',
                                'Credential lease cursor is invalid'
                            )
                        )
                    }
                    cursor = decoded
                }
                const repository = yield* RuntimeDatabaseCredentialRepository
                const collected: RuntimeDatabaseCredentialLeaseRecord[] = []
                let rawCursor = cursor
                for (let page = 0; page < 10; page += 1) {
                    const rows = yield* attemptStore(() =>
                        repository.listLeases({
                            claims,
                            limit: limit + 1,
                            ...(rawCursor === undefined
                                ? {}
                                : { cursor: rawCursor }),
                            ...(query.status === undefined
                                ? {}
                                : { status: query.status }),
                        })
                    )
                    if (rows.length === 0) break
                    for (const row of rows) {
                        const status = effectiveCredentialLeaseStatus(row, now)
                        if (
                            query.status === undefined ||
                            status === query.status
                        ) {
                            collected.push(row)
                        }
                    }
                    const last = rows[rows.length - 1]
                    if (rows.length <= limit || last === undefined) break
                    rawCursor = { issuedAt: last.issuedAt, id: last.id }
                    if (collected.length > limit) break
                }
                const hasMore = collected.length > limit
                const pageRows = collected.slice(0, limit)
                const lastRow = pageRows[pageRows.length - 1]
                const nextCursor =
                    hasMore && lastRow !== undefined
                        ? encodeLeaseCursor({
                              issuedAt: lastRow.issuedAt,
                              id: lastRow.id,
                          })
                        : null
                return {
                    leases: pageRows.map((row) =>
                        toRuntimeDatabaseCredentialLease(
                            row,
                            effectiveCredentialLeaseStatus(row, now)
                        )
                    ),
                    nextCursor,
                    generatedAt: now.toISOString(),
                }
            })
        }

        lease(
            claims: WorkloadAssertionClaims,
            input: RuntimeDatabaseCredentialLeaseInput,
            options?: RuntimeDatabaseCredentialLeaseOptions
        ): ReturnType<RuntimeAppDatabaseCredentialsServiceShape['lease']> {
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const action = 'database.credential.lease'
                const service = this
                const fail = (
                    error: RuntimeAppG03ServiceError,
                    metadata: Record<string, unknown>
                ) =>
                    Effect.gen(function* () {
                        yield* service.audit(claims, {
                            action,
                            outcome: 'failed',
                            reason: error.reason,
                            metadata,
                            now,
                        })
                        return yield* Effect.fail(error)
                    })
                const keyResult =
                    normalizeDatabaseCredentialLeaseIdempotencyKey(
                        options?.idempotencyKey
                    )
                if (!keyResult.ok) {
                    return yield* fail(
                        new RuntimeAppG03InvalidArgumentError(
                            keyResult.reason,
                            keyResult.message
                        ),
                        { databaseId: input.databaseId ?? null }
                    )
                }
                const idempotencyKey = keyResult.value
                const ttl = resolveCredentialTtl(input.ttlSeconds)
                if (!ttl.ok) {
                    return yield* fail(
                        new RuntimeAppG03InvalidArgumentError(
                            ttl.reason,
                            ttl.message
                        ),
                        { databaseId: input.databaseId ?? null }
                    )
                }
                const overlap = resolveCredentialOverlap(input.overlapSeconds)
                if (!overlap.ok) {
                    return yield* fail(
                        new RuntimeAppG03InvalidArgumentError(
                            overlap.reason,
                            overlap.message
                        ),
                        { databaseId: input.databaseId ?? null }
                    )
                }
                const rows = yield* this.loadRows(claims)
                const selected = yield* selectDatabase(rows, input.databaseId)
                const auditMeta = { databaseId: selected.id }
                const requestHash = credentialRequestHash({
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    environmentId: claims.environmentId,
                    environment: claims.environment,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    workloadId: claims.sub,
                    databaseId: selected.id,
                    ttlSeconds: ttl.value,
                    overlapSeconds: overlap.value,
                    role: input.role ?? null,
                })
                const repository = yield* RuntimeDatabaseCredentialRepository
                if (idempotencyKey !== null) {
                    const existing = yield* attemptStore(() =>
                        repository.findLeaseByIdempotencyKey(
                            claims,
                            idempotencyKey
                        )
                    )
                    if (existing !== null) {
                        if ((existing.requestHash ?? null) !== requestHash) {
                            return yield* fail(
                                new RuntimeAppG03ConflictError(
                                    'idempotency_conflict',
                                    'Idempotency key was already used with a different database credential lease request'
                                ),
                                {
                                    ...auditMeta,
                                    idempotencyKeyPresent: true,
                                }
                            )
                        }
                        yield* this.audit(claims, {
                            action,
                            outcome: 'allowed',
                            leaseId: existing.id,
                            metadata: {
                                databaseId: selected.id,
                                generation: existing.generation,
                                ttlSeconds: ttl.value,
                                overlapSeconds: overlap.value,
                                ...(input.role === undefined
                                    ? {}
                                    : { role: input.role }),
                                requestHash,
                                idempotencyKeyPresent: true,
                                idempotentReplay: true,
                            },
                            now,
                        })
                        return toRuntimeDatabaseCredentialLease(
                            existing,
                            effectiveCredentialLeaseStatus(existing, now)
                        )
                    }
                }
                yield* ensureDatabaseRunning(selected)
                const source = yield* this.resolveSource(claims, selected)
                const active = yield* attemptStore(() =>
                    repository.activeLeaseCount(claims, selected.id, now)
                )
                if (active >= RUNTIME_DATABASE_CREDENTIAL_QUOTA_PER_DATABASE) {
                    return yield* fail(
                        new RuntimeAppG03QuotaExceededError(
                            'quota_exceeded',
                            `Database credential lease quota of ${String(RUNTIME_DATABASE_CREDENTIAL_QUOTA_PER_DATABASE)} exceeded for this database`,
                            {
                                limit: RUNTIME_DATABASE_CREDENTIAL_QUOTA_PER_DATABASE,
                                databaseId: selected.id,
                            }
                        ),
                        auditMeta
                    )
                }
                const generation = yield* attemptStore(() =>
                    repository.nextGeneration(claims, selected.id)
                )
                const secretRef = credentialSecretRef(selected.id, generation)
                const envelope = buildCredentialEnvelope({
                    password: source.password,
                    host: source.host,
                    port: source.port,
                    databaseName: source.databaseName,
                    username: source.username,
                    engine: source.engine,
                })
                const issuedResult = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result = await repository.issueLease({
                                claims,
                                managedDatabaseId: selected.id,
                                databaseName: source.databaseName,
                                engine: source.engine,
                                username: source.username,
                                role: input.role ?? null,
                                generation,
                                secretRef,
                                ttlSeconds: ttl.value,
                                overlapSeconds: overlap.value,
                                envelope,
                                now,
                                idempotencyKey,
                                requestHash:
                                    idempotencyKey === null
                                        ? null
                                        : requestHash,
                            })
                            signal.throwIfAborted()
                            return result
                        },
                        catch: (cause) =>
                            cause instanceof
                            RuntimeDatabaseCredentialLeaseIdempotencyConflictError
                                ? new RuntimeAppG03ConflictError(
                                      'idempotency_conflict',
                                      cause.message
                                  )
                                : new RuntimeAppG03UnavailableError(
                                      'database_store_unavailable',
                                      'The database credential store is unavailable'
                                  ),
                    })
                )
                if (issuedResult._tag === 'Failure') {
                    return yield* fail(issuedResult.failure, {
                        ...auditMeta,
                        ...(issuedResult.failure.reason ===
                        'idempotency_conflict'
                            ? { idempotencyKeyPresent: true }
                            : {}),
                    })
                }
                const created = issuedResult.success
                yield* this.audit(claims, {
                    action,
                    outcome: 'allowed',
                    leaseId: created.id,
                    metadata: {
                        databaseId: selected.id,
                        generation: created.generation,
                        ttlSeconds: ttl.value,
                        overlapSeconds: overlap.value,
                        ...(input.role === undefined
                            ? {}
                            : { role: input.role }),
                        requestHash,
                        ...(idempotencyKey === null
                            ? {}
                            : { idempotencyKeyPresent: true }),
                    },
                    now,
                })
                return toRuntimeDatabaseCredentialLease(
                    created,
                    effectiveCredentialLeaseStatus(created, now)
                )
            })
        }

        redeem(
            claims: WorkloadAssertionClaims,
            input: RuntimeDatabaseCredentialRedeemInput
        ): ReturnType<RuntimeAppDatabaseCredentialsServiceShape['redeem']> {
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const action = 'database.credential.redeem'
                const service = this
                const repository = yield* RuntimeDatabaseCredentialRepository
                const row = yield* attemptStore(() =>
                    repository.findLease(claims, input.leaseId)
                )
                const fail = (
                    error: RuntimeAppG03ServiceError,
                    metadata: Record<string, unknown>
                ) =>
                    Effect.gen(function* () {
                        yield* service.audit(claims, {
                            action,
                            outcome: 'failed',
                            leaseId: input.leaseId,
                            reason: error.reason,
                            metadata: {
                                leaseId: input.leaseId,
                                ...metadata,
                            },
                            now,
                        })
                        return yield* Effect.fail(error)
                    })
                const meta = (
                    lease: RuntimeDatabaseCredentialLeaseRecord | null
                ) => ({
                    ...(lease === null
                        ? {}
                        : {
                              databaseId: lease.managedDatabaseId,
                              generation: lease.generation,
                          }),
                })
                if (row === null) {
                    return yield* fail(
                        new RuntimeAppG03NotFoundError(
                            'lease_not_found',
                            'Database credential lease not found'
                        ),
                        {}
                    )
                }
                if (row.status === 'used' || row.redeemedAt !== null) {
                    return yield* fail(
                        new RuntimeAppG03ConflictError(
                            'lease_already_redeemed',
                            'Database credential lease was already redeemed'
                        ),
                        meta(row)
                    )
                }
                if (row.status === 'revoked' || row.revokedAt !== null) {
                    return yield* fail(
                        new RuntimeAppG03PreconditionError(
                            'lease_revoked',
                            'Database credential lease was revoked'
                        ),
                        meta(row)
                    )
                }
                if (row.status === 'failed') {
                    return yield* fail(
                        new RuntimeAppG03PreconditionError(
                            'lease_failed',
                            'Database credential lease failed'
                        ),
                        meta(row)
                    )
                }
                if (isCredentialLeaseExpired(row, now)) {
                    return yield* fail(
                        new RuntimeAppG03PreconditionError(
                            'lease_expired',
                            'Database credential lease has expired'
                        ),
                        meta(row)
                    )
                }
                if (row.status !== 'active' && row.status !== 'overlap') {
                    return yield* fail(
                        new RuntimeAppG03PreconditionError(
                            'lease_expired',
                            'Database credential lease is not redeemable'
                        ),
                        meta(row)
                    )
                }
                const redeemed = yield* attemptStore(() =>
                    repository.redeemLeaseAtomic({
                        claims,
                        leaseId: input.leaseId,
                        now,
                    })
                )
                if (redeemed === null) {
                    return yield* fail(
                        new RuntimeAppG03ConflictError(
                            'lease_already_redeemed',
                            'Database credential lease was already redeemed'
                        ),
                        meta(row)
                    )
                }
                const envelope = parseCredentialEnvelope(
                    redeemed.credentialCiphertext
                )
                if (envelope === null) {
                    return yield* fail(credentialUnavailable(), meta(redeemed))
                }
                const url = databaseConnectionString({
                    engine: envelope.engine,
                    host: envelope.host,
                    port: envelope.port,
                    databaseName: envelope.databaseName,
                    username: envelope.username,
                    password: envelope.password,
                })
                yield* this.audit(claims, {
                    action,
                    outcome: 'allowed',
                    leaseId: redeemed.id,
                    metadata: {
                        leaseId: redeemed.id,
                        databaseId: redeemed.managedDatabaseId,
                        generation: redeemed.generation,
                    },
                    now,
                })
                return {
                    leaseId: redeemed.id,
                    databaseId: redeemed.managedDatabaseId,
                    engine: envelope.engine,
                    host: envelope.host,
                    port: envelope.port,
                    databaseName: envelope.databaseName,
                    username: envelope.username,
                    password: envelope.password,
                    url,
                    generation: redeemed.generation,
                    expiresAt: redeemed.expiresAt.toISOString(),
                    status: row.status === 'overlap' ? 'overlap' : 'active',
                }
            })
        }

        revoke(
            claims: WorkloadAssertionClaims,
            input: RuntimeDatabaseCredentialRevokeInput
        ): ReturnType<RuntimeAppDatabaseCredentialsServiceShape['revoke']> {
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const action = 'database.credential.revoke'
                const repository = yield* RuntimeDatabaseCredentialRepository
                const row = yield* attemptStore(() =>
                    repository.findLease(claims, input.leaseId)
                )
                if (row === null) {
                    yield* this.audit(claims, {
                        action,
                        outcome: 'failed',
                        leaseId: input.leaseId,
                        reason: 'lease_not_found',
                        metadata: { leaseId: input.leaseId },
                        now,
                    })
                    return yield* Effect.fail(
                        new RuntimeAppG03NotFoundError(
                            'lease_not_found',
                            'Database credential lease not found'
                        )
                    )
                }
                if (row.status === 'revoked' || row.revokedAt !== null) {
                    const revokedAt = row.revokedAt ?? now
                    yield* this.audit(claims, {
                        action,
                        outcome: 'allowed',
                        leaseId: row.id,
                        metadata: {
                            leaseId: row.id,
                            databaseId: row.managedDatabaseId,
                            generation: row.generation,
                            idempotent: true,
                        },
                        now,
                    })
                    return {
                        leaseId: row.id,
                        revoked: true as const,
                        revokedAt: revokedAt.toISOString(),
                    }
                }
                if (row.status === 'used' || row.status === 'failed') {
                    yield* this.audit(claims, {
                        action,
                        outcome: 'denied',
                        leaseId: row.id,
                        reason: 'lease_not_revocable',
                        metadata: {
                            leaseId: row.id,
                            databaseId: row.managedDatabaseId,
                            generation: row.generation,
                            status: row.status,
                        },
                        now,
                    })
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'lease_not_revocable',
                            'Database credential lease cannot be revoked in its current state'
                        )
                    )
                }
                const reason = sanitizeRevokeReason(input.reason)
                if (
                    row.status === 'active' ||
                    row.status === 'overlap' ||
                    row.status === 'expired' ||
                    isCredentialLeaseExpired(row, now)
                ) {
                    const updated = yield* attemptStore(() =>
                        repository.revokeLease({
                            claims,
                            leaseId: input.leaseId,
                            reason,
                            now,
                        })
                    )
                    if (updated !== null) {
                        yield* this.audit(claims, {
                            action,
                            outcome: 'allowed',
                            leaseId: updated.id,
                            reason,
                            metadata: {
                                leaseId: updated.id,
                                databaseId: updated.managedDatabaseId,
                                generation: updated.generation,
                            },
                            now,
                        })
                        return {
                            leaseId: updated.id,
                            revoked: true as const,
                            revokedAt: (updated.revokedAt ?? now).toISOString(),
                        }
                    }
                    const reread = yield* attemptStore(() =>
                        repository.findLease(claims, input.leaseId)
                    )
                    if (
                        reread !== null &&
                        reread.status === 'revoked' &&
                        reread.revokedAt !== null
                    ) {
                        yield* this.audit(claims, {
                            action,
                            outcome: 'allowed',
                            leaseId: reread.id,
                            reason,
                            metadata: {
                                leaseId: reread.id,
                                databaseId: reread.managedDatabaseId,
                                generation: reread.generation,
                                idempotent: true,
                            },
                            now,
                        })
                        return {
                            leaseId: reread.id,
                            revoked: true as const,
                            revokedAt: reread.revokedAt.toISOString(),
                        }
                    }
                    yield* this.audit(claims, {
                        action,
                        outcome: 'failed',
                        leaseId: row.id,
                        reason: 'lease_not_revocable',
                        metadata: {
                            leaseId: row.id,
                            databaseId: row.managedDatabaseId,
                            generation: row.generation,
                            status: reread?.status ?? row.status,
                        },
                        now,
                    })
                    return yield* Effect.fail(
                        new RuntimeAppG03ConflictError(
                            'lease_not_revocable',
                            'Database credential lease could not be revoked in its current state'
                        )
                    )
                }
                yield* this.audit(claims, {
                    action,
                    outcome: 'denied',
                    leaseId: row.id,
                    reason: 'lease_not_revocable',
                    metadata: {
                        leaseId: row.id,
                        databaseId: row.managedDatabaseId,
                        generation: row.generation,
                        status: row.status,
                    },
                    now,
                })
                return yield* Effect.fail(
                    new RuntimeAppG03ConflictError(
                        'lease_not_revocable',
                        'Database credential lease cannot be revoked in its current state'
                    )
                )
            })
        }

        connectionDelivery(
            claims: WorkloadAssertionClaims,
            query: { readonly databaseId?: string | undefined }
        ): ReturnType<
            RuntimeAppDatabaseCredentialsServiceShape['connectionDelivery']
        > {
            return Effect.gen({ self: this }, function* () {
                const now = this.now()
                const action = 'database.credential.connection_delivery'
                const rows = yield* this.loadRows(claims)
                const selected = yield* selectDatabase(rows, query.databaseId)
                yield* ensureDatabaseRunning(selected)
                const repository = yield* RuntimeDatabaseCredentialRepository
                const lease = yield* attemptStore(() =>
                    repository.latestLeaseForDelivery({
                        claims,
                        managedDatabaseId: selected.id,
                        now,
                    })
                )
                if (lease === null) {
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            'database_credential_lease_required',
                            'A database credential lease is required before connection files can be delivered',
                            {
                                dependency: 'managed-database',
                                manualPath: DATABASE_CREDENTIAL_MANUAL_PATH,
                            }
                        )
                    )
                }
                const maybeConfig = yield* Effect.serviceOption(
                    RuntimeDatabaseConnectionDeliveryConfigPort
                )
                if (Option.isNone(maybeConfig)) {
                    return yield* Effect.fail(
                        new RuntimeAppG03UnavailableError(
                            'connection_delivery_unavailable',
                            'The database connection delivery helper is unavailable',
                            {
                                dependency:
                                    DATABASE_CONNECTION_HELPER_DEPENDENCY,
                                manualPath:
                                    DATABASE_CONNECTION_HELPER_MANUAL_PATH,
                            }
                        )
                    )
                }
                const config = maybeConfig.value
                const mountDir =
                    typeof config.mountDir === 'string'
                        ? config.mountDir.trim()
                        : ''
                if (mountDir === '') {
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            'connection_delivery_unavailable',
                            'No database credential mount directory is configured',
                            {
                                dependency:
                                    DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
                                manualPath:
                                    DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH,
                            }
                        )
                    )
                }
                const mount = validateDeliveryPath(mountDir, 'mountDir')
                if (!mount.ok) {
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            'connection_delivery_unavailable',
                            mount.message,
                            {
                                dependency:
                                    DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
                                manualPath:
                                    DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH,
                            }
                        )
                    )
                }
                const target = validateDeliveryPath(
                    config.targetDir ?? DATABASE_CONNECTION_DELIVERY_TARGET_DIR,
                    'targetDir'
                )
                if (!target.ok) {
                    return yield* Effect.fail(
                        new RuntimeAppG03PreconditionError(
                            'connection_delivery_unavailable',
                            target.message,
                            {
                                dependency:
                                    DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
                                manualPath:
                                    DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH,
                            }
                        )
                    )
                }
                const envelope = parseCredentialEnvelope(
                    lease.credentialCiphertext
                )
                if (envelope === null) {
                    yield* this.audit(claims, {
                        action,
                        outcome: 'failed',
                        leaseId: lease.id,
                        reason: 'connection_delivery_unavailable',
                        metadata: {
                            databaseId: selected.id,
                            generation: lease.generation,
                        },
                        now,
                    })
                    return yield* Effect.fail(credentialUnavailable())
                }
                const written = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result =
                            await new DatabaseConnectionDeliveryWriter({
                                now: () => now,
                            }).write({
                                sourceDir: mount.value,
                                targetDir: target.value,
                                databaseId: selected.id,
                                engine: envelope.engine,
                                host: envelope.host,
                                port: envelope.port,
                                databaseName: envelope.databaseName,
                                username: envelope.username,
                                password: envelope.password,
                            })
                        signal.throwIfAborted()
                        return result
                    },
                    catch: (cause) =>
                        cause instanceof DatabaseConnectionDeliveryError
                            ? new RuntimeAppG03PreconditionError(
                                  'connection_delivery_unavailable',
                                  cause.message,
                                  {
                                      dependency: cause.dependency,
                                      manualPath: cause.manualPath,
                                  }
                              )
                            : new RuntimeAppG03PreconditionError(
                                  'connection_delivery_unavailable',
                                  'The database connection files could not be delivered',
                                  {
                                      dependency:
                                          DATABASE_CREDENTIAL_MOUNT_DEPENDENCY,
                                      manualPath:
                                          DATABASE_CREDENTIAL_MOUNT_MANUAL_PATH,
                                  }
                              ),
                })
                const plan = buildDatabaseConnectionDeliveryPlan({
                    databaseId: selected.id,
                    engine: selected.engine,
                    host: databaseHostForRow(selected),
                    port: selected.port,
                    databaseName: selected.databaseName,
                    username: selected.username,
                    credentialRef: databaseCredentialRef(selected.id),
                    mountDir: mount.value,
                    targetDir: target.value,
                    generatedAt: now,
                })
                yield* this.audit(claims, {
                    action,
                    outcome: 'allowed',
                    leaseId: lease.id,
                    metadata: {
                        databaseId: selected.id,
                        generation: lease.generation,
                        fileCount: written.files.length,
                        previousPreserved: written.previousPreserved,
                    },
                    now,
                })
                return plan
            })
        }
    }
}

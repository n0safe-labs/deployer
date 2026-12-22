import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Context, Effect, Result } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'

import {
    RuntimeDatabaseCredentialRepository,
    RuntimeDatabaseCredentialSourcePort,
    type RuntimeDatabaseCredentialLeaseRecord,
    type RuntimeDatabaseCredentialRepositoryShape,
    type RuntimeDatabaseCredentialSource,
} from './runtime-app.database-credentials.repository'
import {
    credentialRequestHash,
    credentialSecretRef,
    decodeLeaseCursor,
    effectiveCredentialLeaseStatus,
    encodeLeaseCursor,
    isLeaseRedeemable,
    overlapDeadline,
    parseCredentialEnvelope,
    resolveCredentialOverlap,
    resolveCredentialTtl,
} from './runtime-app.database-credentials.rules'
import { RuntimeAppDatabaseCredentialsService } from './runtime-app.database-credentials.service'
import {
    RuntimeDatabaseConnectionDeliveryConfigPort,
    type RuntimeDatabaseConnectionDeliveryConfig,
} from './runtime-app.database-delivery.rules'
import {
    RuntimeAppG03Repository,
    type RuntimeAppG03AuditEvent,
    type RuntimeAppG03RepositoryShape,
} from './runtime-app.g03.repository'

import type { WorkloadManagedDatabaseRow } from './runtime-app.g03.rules'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const DB_ID = '66666666-6666-4666-8666-666666666666'
const OTHER_DB_ID = '66666666-6666-4666-8666-666666666667'
const ACTUAL_PASSWORD = 'ACTUAL-SECRET-PASSWORD-123'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '11111111-1111-4111-8111-111111111111',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    node: 'node_a',
    projectId: '33333333-3333-4333-8333-333333333333',
    organizationId: '44444444-4444-4444-8444-444444444444',
    environment: 'production',
    environmentId: '55555555-5555-4555-8555-555555555555',
    scopes: ['database.read', 'database.write'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

function dbRow(
    overrides: Partial<WorkloadManagedDatabaseRow> = {}
): WorkloadManagedDatabaseRow {
    return {
        id: DB_ID,
        projectId: claims.projectId,
        serviceId: claims.serviceId,
        name: 'shop-db',
        engine: 'postgres',
        port: 5432,
        databaseName: 'shop',
        username: 'app',
        status: 'running',
        publicPort: null,
        publicPortExpiresAt: null,
        metadata: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...overrides,
    }
}

function source(
    overrides: Partial<RuntimeDatabaseCredentialSource> = {}
): RuntimeDatabaseCredentialSource {
    return {
        engine: 'postgres',
        databaseName: 'shop',
        username: 'app',
        password: ACTUAL_PASSWORD,
        host: 'db-shop.internal',
        port: 5432,
        status: 'running',
        ...overrides,
    }
}

class FakeLeaseRepository implements RuntimeDatabaseCredentialRepositoryShape {
    rows: RuntimeDatabaseCredentialLeaseRecord[] = []

    async activeLeaseCount(
        c: WorkloadAssertionClaims,
        databaseId: string,
        now: Date
    ): Promise<number> {
        await Promise.resolve();
        return this.rows.filter(
            (row) =>
                this.inScope(c, row) &&
                row.managedDatabaseId === databaseId &&
                (row.status === 'active' || row.status === 'overlap') &&
                isLeaseRedeemable(
                    { ...row, redeemedAt: null, revokedAt: null },
                    now
                )
        ).length
    }

    async nextGeneration(
        c: WorkloadAssertionClaims,
        databaseId: string
    ): Promise<number> {
        await Promise.resolve();
        const matching = this.rows.filter(
            (row) =>
                this.inScope(c, row) && row.managedDatabaseId === databaseId
        )
        return Math.max(0, ...matching.map((row) => row.generation)) + 1
    }

    async issueLease(
        input: Parameters<
            RuntimeDatabaseCredentialRepositoryShape['issueLease']
        >[0]
    ): Promise<RuntimeDatabaseCredentialLeaseRecord> {
        await Promise.resolve();
        for (const row of this.rows) {
            if (
                this.inScope(input.claims, row) &&
                row.managedDatabaseId === input.managedDatabaseId &&
                row.status === 'active'
            ) {
                row.status = 'overlap'
                row.overlapExpiresAt = overlapDeadline(
                    input.now,
                    input.overlapSeconds,
                    row.expiresAt
                )
                row.updatedAt = input.now
            }
        }
        const created: RuntimeDatabaseCredentialLeaseRecord = {
            id: randomUUID(),
            organizationId: input.claims.organizationId,
            projectId: input.claims.projectId,
            environmentId: input.claims.environmentId,
            environment: input.claims.environment,
            serviceId: input.claims.serviceId,
            deploymentId: input.claims.deploymentId,
            workloadId: input.claims.sub,
            managedDatabaseId: input.managedDatabaseId,
            databaseName: input.databaseName,
            engine: input.engine,
            username: input.username,
            role: input.role,
            secretRef: input.secretRef,
            generation: input.generation,
            status: 'active',
            issuedAt: input.now,
            expiresAt: new Date(input.now.getTime() + input.ttlSeconds * 1000),
            overlapExpiresAt: null,
            redeemedAt: null,
            revokedAt: null,
            credentialCiphertext: input.envelope,
            idempotencyKey: input.idempotencyKey ?? null,
            requestHash: input.requestHash ?? null,
            metadata: {},
            createdAt: input.now,
            updatedAt: input.now,
        }
        this.rows.push(created)
        return { ...created }
    }

    async findLease(
        c: WorkloadAssertionClaims,
        leaseId: string
    ): Promise<RuntimeDatabaseCredentialLeaseRecord | null> {
        await Promise.resolve();
        const row = this.rows.find(
            (candidate) =>
                this.inScope(c, candidate) && candidate.id === leaseId
        )
        return row === undefined ? null : { ...row }
    }

    async findLeaseByIdempotencyKey(
        c: WorkloadAssertionClaims,
        idempotencyKey: string
    ): Promise<RuntimeDatabaseCredentialLeaseRecord | null> {
        await Promise.resolve();
        const row = this.rows.find(
            (candidate) =>
                this.inScope(c, candidate) &&
                candidate.idempotencyKey === idempotencyKey
        )
        return row === undefined ? null : { ...row }
    }

    async redeemLeaseAtomic(input: {
        readonly claims: WorkloadAssertionClaims
        readonly leaseId: string
        readonly now: Date
    }): Promise<RuntimeDatabaseCredentialLeaseRecord | null> {
        await Promise.resolve();
        const row = this.rows.find(
            (candidate) =>
                this.inScope(input.claims, candidate) &&
                candidate.id === input.leaseId
        )
        if (row === undefined) return null
        if (row.redeemedAt !== null || row.revokedAt !== null) return null
        if (row.status !== 'active' && row.status !== 'overlap') return null
        if (row.expiresAt.getTime() <= input.now.getTime()) return null
        if (
            row.status === 'overlap' &&
            row.overlapExpiresAt !== null &&
            row.overlapExpiresAt.getTime() <= input.now.getTime()
        ) {
            return null
        }
        row.status = 'used'
        row.redeemedAt = input.now
        row.updatedAt = input.now
        return { ...row }
    }

    async revokeLease(input: {
        readonly claims: WorkloadAssertionClaims
        readonly leaseId: string
        readonly reason: string | null
        readonly now: Date
    }): Promise<RuntimeDatabaseCredentialLeaseRecord | null> {
        await Promise.resolve();
        const row = this.rows.find(
            (candidate) =>
                this.inScope(input.claims, candidate) &&
                candidate.id === input.leaseId
        )
        if (row === undefined) return null
        if (
            row.status !== 'active' &&
            row.status !== 'overlap' &&
            row.status !== 'expired'
        ) {
            return null
        }
        row.status = 'revoked'
        row.revokedAt = input.now
        if (input.reason !== null) {
            row.metadata = { ...row.metadata, revokeReason: input.reason }
        }
        row.updatedAt = input.now
        return { ...row }
    }

    async listLeases(
        input: Parameters<
            RuntimeDatabaseCredentialRepositoryShape['listLeases']
        >[0]
    ): Promise<RuntimeDatabaseCredentialLeaseRecord[]> {
        await Promise.resolve();
        let rows = this.rows.filter((row) => this.inScope(input.claims, row))
        if (input.status !== undefined) {
            if (input.status === 'expired') {
                rows = rows.filter((row) =>
                    ['expired', 'active', 'overlap'].includes(row.status)
                )
            } else if (
                input.status === 'active' ||
                input.status === 'overlap'
            ) {
                rows = rows.filter((row) =>
                    ['active', 'overlap'].includes(row.status)
                )
            } else {
                rows = rows.filter((row) => row.status === input.status)
            }
        }
        rows = rows.sort((left, right) => {
            const byTime = right.issuedAt.getTime() - left.issuedAt.getTime()
            if (byTime !== 0) return byTime
            return right.id.localeCompare(left.id)
        })
        if (input.cursor !== undefined) {
            const cursor = input.cursor
            rows = rows.filter(
                (row) =>
                    row.issuedAt.getTime() < cursor.issuedAt.getTime() ||
                    (row.issuedAt.getTime() === cursor.issuedAt.getTime() &&
                        row.id.localeCompare(cursor.id) < 0)
            )
        }
        return rows.slice(0, input.limit).map((row) => ({ ...row }))
    }

    async latestLeaseForDelivery(input: {
        readonly claims: WorkloadAssertionClaims
        readonly managedDatabaseId: string
        readonly now: Date
    }): Promise<RuntimeDatabaseCredentialLeaseRecord | null> {
        await Promise.resolve();
        const rows = this.rows
            .filter(
                (row) =>
                    this.inScope(input.claims, row) &&
                    row.managedDatabaseId === input.managedDatabaseId &&
                    ['active', 'overlap', 'used'].includes(row.status) &&
                    row.expiresAt.getTime() > input.now.getTime() &&
                    row.revokedAt === null &&
                    (row.status !== 'overlap' ||
                        row.overlapExpiresAt === null ||
                        row.overlapExpiresAt.getTime() > input.now.getTime())
            )
            .sort(
                (left, right) =>
                    right.issuedAt.getTime() - left.issuedAt.getTime()
            )
        const row = rows[0]
        return row === undefined ? null : { ...row }
    }

    private inScope(
        c: WorkloadAssertionClaims,
        row: RuntimeDatabaseCredentialLeaseRecord
    ): boolean {
        return (
            row.organizationId === c.organizationId &&
            row.serviceId === c.serviceId &&
            row.deploymentId === c.deploymentId &&
            row.workloadId === c.sub
        )
    }
}

function harness(
    options: {
        rows?: WorkloadManagedDatabaseRow[]
        source?: RuntimeDatabaseCredentialSource | null
        withSourcePort?: boolean
        deliveryConfig?: RuntimeDatabaseConnectionDeliveryConfig | null
    } = {}
) {
    const audits: RuntimeAppG03AuditEvent[] = []
    const rows = options.rows ?? [dbRow()]
    const leaseRepository = new FakeLeaseRepository()
    const g03Repository: RuntimeAppG03RepositoryShape = {
        workloadStorageSource: async () => {
            await Promise.resolve();
            return null
        },
        findProjectBucket: async () => {
            await Promise.resolve();
            return null
        },
        countAllowedPresigns: async () => {
            await Promise.resolve();
            return 0
        },
        recordAudit: async (event) => {
            await Promise.resolve();
            audits.push(event)
        },
        activeLeasesForWorkloadBucket: async () => {
            await Promise.resolve();
            return []
        },
        markLeaseStatus: async () => {
            await Promise.resolve();
            return undefined
        },
        insertLease: async () => {
            await Promise.resolve();
            return { id: DB_ID }
        },
        managedDatabasesForWorkload: async (c) =>
            {
            await Promise.resolve();
            return rows.filter(
                (row) =>
                    row.projectId === c.projectId &&
                    row.serviceId === c.serviceId
            )
        },
    }
    let now = NOW
    const service = new RuntimeAppDatabaseCredentialsService.live({
        now: () => now,
    })
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            RuntimeAppG03Repository | RuntimeDatabaseCredentialRepository
        >
    ) => {
        const base = Context.empty().pipe(
            Context.add(RuntimeAppG03Repository, g03Repository),
            Context.add(RuntimeDatabaseCredentialRepository, leaseRepository)
        )
        const withSource =
            options.withSourcePort === false
                ? base
                : base.pipe(
                      Context.add(RuntimeDatabaseCredentialSourcePort, {
                          resolve: async () =>
                              {
                              await Promise.resolve();
                              return options.source === undefined
                                  ? source()
                                  : options.source
                          },
                      })
                  )
        const context =
            options.deliveryConfig === null
                ? withSource
                : withSource.pipe(
                      Context.add(
                          RuntimeDatabaseConnectionDeliveryConfigPort,
                          options.deliveryConfig ?? {
                              mountDir: '/var/lib/deployer/secrets',
                              targetDir: null,
                          }
                      )
                  )
        return Effect.runPromise(Effect.provide(effect, context))
    }
    const either = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            RuntimeAppG03Repository | RuntimeDatabaseCredentialRepository
        >
    ) =>
        Effect.runPromise(
            Effect.result(
                Effect.provide(
                    effect,
                    (options.withSourcePort === false
                        ? Context.empty().pipe(
                              Context.add(
                                  RuntimeAppG03Repository,
                                  g03Repository
                              ),
                              Context.add(
                                  RuntimeDatabaseCredentialRepository,
                                  leaseRepository
                              )
                          )
                        : Context.empty().pipe(
                              Context.add(
                                  RuntimeAppG03Repository,
                                  g03Repository
                              ),
                              Context.add(
                                  RuntimeDatabaseCredentialRepository,
                                  leaseRepository
                              ),
                              Context.add(RuntimeDatabaseCredentialSourcePort, {
                                  resolve: async () =>
                                      {
                                      await Promise.resolve();
                                      return options.source === undefined
                                          ? source()
                                          : options.source
                                  },
                              })
                          )
                    ).pipe((ctx) =>
                        options.deliveryConfig === null
                            ? ctx
                            : ctx.pipe(
                                  Context.add(
                                      RuntimeDatabaseConnectionDeliveryConfigPort,
                                      options.deliveryConfig ?? {
                                          mountDir: '/var/lib/deployer/secrets',
                                          targetDir: null,
                                      }
                                  )
                              )
                    )
                )
            )
        )
    return {
        service,
        leaseRepository,
        audits,
        run,
        either,
        advance: (ms: number) => {
            now = new Date(now.getTime() + ms)
        },
        setNow: (date: Date) => {
            now = date
        },
    }
}

describe('H03 credential rules', () => {
    it('validates TTL, overlap, envelopes, cursors and effective status', () => {
        expect(resolveCredentialTtl(undefined)).toEqual({
            ok: true,
            value: 900,
        })
        expect(resolveCredentialTtl(59).ok).toBe(false)
        expect(resolveCredentialTtl(86401).ok).toBe(false)
        expect(resolveCredentialOverlap(undefined)).toEqual({
            ok: true,
            value: 300,
        })
        expect(resolveCredentialOverlap(3601).ok).toBe(false)
        expect(resolveCredentialOverlap(0)).toEqual({ ok: true, value: 0 })
        expect(
            parseCredentialEnvelope(
                JSON.stringify({
                    password: 'pw',
                    host: 'db',
                    port: 5432,
                    databaseName: 'app',
                    username: 'app',
                    engine: 'postgres',
                })
            )
        ).toMatchObject({ password: 'pw', engine: 'postgres' })
        expect(parseCredentialEnvelope('not-json')).toBeNull()
        const cursor = encodeLeaseCursor({
            issuedAt: NOW,
            id: DB_ID,
        })
        expect(decodeLeaseCursor(cursor)).toEqual({
            issuedAt: NOW,
            id: DB_ID,
        })
        expect(decodeLeaseCursor('bogus')).toBeNull()
        expect(
            effectiveCredentialLeaseStatus(
                {
                    status: 'overlap',
                    expiresAt: new Date(NOW.getTime() + 1000),
                    overlapExpiresAt: new Date(NOW.getTime() - 1),
                },
                NOW
            )
        ).toBe('expired')
        expect(
            isLeaseRedeemable(
                {
                    status: 'overlap',
                    expiresAt: new Date(NOW.getTime() + 1000),
                    overlapExpiresAt: new Date(NOW.getTime() + 500),
                    redeemedAt: null,
                    revokedAt: null,
                },
                NOW
            )
        ).toBe(true)
        expect(credentialSecretRef(DB_ID, 2)).toBe(
            `managed-database:${DB_ID}:lease:2`
        )
        expect(credentialRequestHash({ a: 1, b: 2 })).toBe(
            credentialRequestHash({ b: 2, a: 1 })
        )
    })
})

describe('RuntimeAppDatabaseCredentialsService', () => {
    it('leases, demotes prior active leases to overlap, and enforces quota', async () => {
        const h = harness({ rows: [dbRow()] })
        const first = await h.run(
            h.service.lease(claims, { ttlSeconds: 900, overlapSeconds: 300 })
        )
        expect(first).toMatchObject({
            databaseId: DB_ID,
            engine: 'postgres',
            status: 'active',
            generation: 1,
            secretRef: `managed-database:${DB_ID}:lease:1`,
        })
        expect(first.overlapExpiresAt).toBeNull()
        expect(JSON.stringify(first)).not.toContain(ACTUAL_PASSWORD)
        const stored = h.leaseRepository.rows[0]
        expect(stored?.credentialCiphertext).toContain(ACTUAL_PASSWORD)

        const second = await h.run(
            h.service.lease(claims, { ttlSeconds: 900, overlapSeconds: 300 })
        )
        expect(second.generation).toBe(2)
        expect(second.status).toBe('active')
        expect(h.leaseRepository.rows[0]?.status).toBe('overlap')
        expect(h.leaseRepository.rows[0]?.overlapExpiresAt?.toISOString()).toBe(
            new Date(NOW.getTime() + 300_000).toISOString()
        )

        for (let i = 0; i < 3; i += 1) {
            await h.run(
                h.service.lease(claims, {
                    ttlSeconds: 900,
                    overlapSeconds: 300,
                })
            )
        }
        const quota = await h.either(
            h.service.lease(claims, { ttlSeconds: 900, overlapSeconds: 300 })
        )
        expect(Result.isFailure(quota)).toBe(true)
        if (Result.isFailure(quota)) {
            expect(quota.failure).toMatchObject({
                code: 'RESOURCE_EXHAUSTED',
                statusCode: 429,
                reason: 'quota_exceeded',
            })
        }
        expect(
            h.audits.filter(
                (audit) =>
                    audit.action === 'database.credential.lease' &&
                    audit.outcome === 'allowed'
            )
        ).toHaveLength(5)
        expect(
            h.audits.filter(
                (audit) =>
                    audit.action === 'database.credential.lease' &&
                    audit.outcome === 'failed'
            )
        ).toHaveLength(1)
        expect(JSON.stringify(h.audits)).not.toContain(ACTUAL_PASSWORD)
    })

    it('replays database credential leases by idempotency key and rejects conflicting requests', async () => {
        const h = harness()
        const input = { ttlSeconds: 900, overlapSeconds: 300 }
        const first = await h.run(
            h.service.lease(claims, input, { idempotencyKey: 'lease-idem-1' })
        )
        expect(first).toMatchObject({
            databaseId: DB_ID,
            generation: 1,
            status: 'active',
        })
        expect(JSON.stringify(first)).not.toContain(ACTUAL_PASSWORD)
        expect(JSON.stringify(first)).not.toContain('credentialCiphertext')
        expect(h.leaseRepository.rows).toHaveLength(1)
        expect(h.leaseRepository.rows[0]).toMatchObject({
            idempotencyKey: 'lease-idem-1',
            requestHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        })

        const replay = await h.run(
            h.service.lease(claims, input, { idempotencyKey: 'lease-idem-1' })
        )
        expect(replay).toEqual(first)
        expect(h.leaseRepository.rows).toHaveLength(1)
        expect(h.leaseRepository.rows[0]?.generation).toBe(1)
        expect(
            h.audits.some(
                (audit) =>
                    audit.action === 'database.credential.lease' &&
                    audit.outcome === 'allowed' &&
                    audit.metadata?.idempotentReplay === true &&
                    audit.leaseId === first.id
            )
        ).toBe(true)

        const conflict = await h.either(
            h.service.lease(
                claims,
                { ttlSeconds: 901, overlapSeconds: 300 },
                { idempotencyKey: 'lease-idem-1' }
            )
        )
        expect(Result.isFailure(conflict)).toBe(true)
        if (Result.isFailure(conflict)) {
            expect(conflict.failure).toMatchObject({
                code: 'CONFLICT',
                statusCode: 409,
                reason: 'idempotency_conflict',
            })
        }
        expect(h.leaseRepository.rows).toHaveLength(1)

        const invalid = await h.either(
            h.service.lease(claims, input, {
                idempotencyKey: 'invalid key',
            })
        )
        expect(Result.isFailure(invalid)).toBe(true)
        if (Result.isFailure(invalid)) {
            expect(invalid.failure).toMatchObject({
                code: 'INVALID_ARGUMENT',
                statusCode: 400,
                reason: 'invalid_idempotency_key',
            })
        }
        expect(h.leaseRepository.rows).toHaveLength(1)

        const keyless = await h.run(h.service.lease(claims, input))
        expect(keyless.generation).toBe(2)
        expect(h.leaseRepository.rows).toHaveLength(2)
        expect(h.leaseRepository.rows[1]?.idempotencyKey).toBeNull()
        expect(JSON.stringify(h.audits)).not.toContain(ACTUAL_PASSWORD)
    })

    it('requires a running own database and reports typed dependency gaps', async () => {
        const h = harness({ rows: [dbRow()] })
        const foreign = await h.either(
            h.service.lease(claims, { databaseId: OTHER_DB_ID })
        )
        expect(Result.isFailure(foreign)).toBe(true)
        if (Result.isFailure(foreign)) {
            expect(foreign.failure).toMatchObject({
                statusCode: 404,
                reason: 'database_not_bound',
            })
        }
        const multi = harness({
            rows: [dbRow(), dbRow({ id: OTHER_DB_ID })],
        })
        const ambiguous = await multi.either(multi.service.lease(claims, {}))
        expect(Result.isFailure(ambiguous)).toBe(true)
        if (Result.isFailure(ambiguous)) {
            expect(ambiguous.failure).toMatchObject({
                statusCode: 400,
                reason: 'database_id_required',
            })
        }
        const notRunning = harness({
            rows: [dbRow({ status: 'provisioning' })],
        })
        const notReady = await notRunning.either(
            notRunning.service.lease(claims, {})
        )
        expect(Result.isFailure(notReady)).toBe(true)
        if (Result.isFailure(notReady)) {
            expect(notReady.failure).toMatchObject({
                statusCode: 412,
                reason: 'database_not_ready',
                details: { dependency: 'managed-database' },
            })
        }
        const noSourcePort = harness({ withSourcePort: false })
        const missingStore = await noSourcePort.either(
            noSourcePort.service.lease(claims, {})
        )
        expect(Result.isFailure(missingStore)).toBe(true)
        if (Result.isFailure(missingStore)) {
            expect(missingStore.failure).toMatchObject({
                statusCode: 503,
                details: { dependency: 'database-secret-store' },
            })
        }
        const noCredential = harness({ source: null })
        const unavailable = await noCredential.either(
            noCredential.service.lease(claims, {})
        )
        expect(Result.isFailure(unavailable)).toBe(true)
        if (Result.isFailure(unavailable)) {
            expect(unavailable.failure).toMatchObject({
                statusCode: 412,
                reason: 'database_credential_unavailable',
                details: { dependency: 'managed-database' },
            })
        }
        const badTtl = await h.either(
            h.service.lease(claims, { ttlSeconds: 10 })
        )
        expect(Result.isFailure(badTtl)).toBe(true)
        if (Result.isFailure(badTtl)) {
            expect(badTtl.failure).toMatchObject({
                statusCode: 400,
                reason: 'invalid_ttl',
            })
        }
    })

    it('redeems once with secret material only in the response, rejects replays and hides audit secrets', async () => {
        const h = harness()
        const leased = await h.run(h.service.lease(claims, {}))
        const redeemed = await h.run(
            h.service.redeem(claims, { leaseId: leased.id })
        )
        expect(redeemed).toMatchObject({
            leaseId: leased.id,
            databaseId: DB_ID,
            engine: 'postgres',
            host: 'db-shop.internal',
            port: 5432,
            databaseName: 'shop',
            username: 'app',
            password: ACTUAL_PASSWORD,
            generation: 1,
            status: 'active',
        })
        expect(redeemed.url).toContain('db-shop.internal:5432/shop')
        expect(redeemed.url).toContain(encodeURIComponent(ACTUAL_PASSWORD))

        const replay = await h.either(
            h.service.redeem(claims, { leaseId: leased.id })
        )
        expect(Result.isFailure(replay)).toBe(true)
        if (Result.isFailure(replay)) {
            expect(replay.failure).toMatchObject({
                statusCode: 409,
                reason: 'lease_already_redeemed',
            })
        }
        const foreignClaims = {
            ...claims,
            deploymentId: '22222222-2222-4222-8222-222222222223',
        }
        const foreign = await h.either(
            h.service.redeem(foreignClaims, { leaseId: leased.id })
        )
        expect(Result.isFailure(foreign)).toBe(true)
        if (Result.isFailure(foreign)) {
            expect(foreign.failure).toMatchObject({
                statusCode: 404,
                reason: 'lease_not_found',
            })
        }
        const auditText = JSON.stringify(h.audits)
        expect(auditText).not.toContain(ACTUAL_PASSWORD)
        expect(auditText).not.toContain(redeemed.url)
        expect(
            h.audits.some(
                (audit) =>
                    audit.action === 'database.credential.redeem' &&
                    audit.outcome === 'allowed' &&
                    audit.metadata?.leaseId === leased.id
            )
        ).toBe(true)
    })

    it('rejects expired leases and overlap leases past their overlap window', async () => {
        const h = harness()
        const first = await h.run(
            h.service.lease(claims, { ttlSeconds: 900, overlapSeconds: 300 })
        )
        await h.run(
            h.service.lease(claims, { ttlSeconds: 900, overlapSeconds: 300 })
        )
        h.advance(301_000)
        const expiredOverlap = await h.either(
            h.service.redeem(claims, { leaseId: first.id })
        )
        expect(Result.isFailure(expiredOverlap)).toBe(true)
        if (Result.isFailure(expiredOverlap)) {
            expect(expiredOverlap.failure).toMatchObject({
                statusCode: 412,
                reason: 'lease_expired',
            })
        }
        h.advance(600_000)
        const latest = h.leaseRepository.rows[1]
        const expired = await h.either(
            h.service.redeem(claims, { leaseId: latest!.id })
        )
        expect(Result.isFailure(expired)).toBe(true)
        if (Result.isFailure(expired)) {
            expect(expired.failure).toMatchObject({
                statusCode: 412,
                reason: 'lease_expired',
            })
        }
    })

    it('revokes idempotently with reason metadata and audits no secret', async () => {
        const h = harness()
        const leased = await h.run(h.service.lease(claims, {}))
        const revoked = await h.run(
            h.service.revoke(claims, {
                leaseId: leased.id,
                reason: 'rotation complete',
            })
        )
        expect(revoked).toMatchObject({ leaseId: leased.id, revoked: true })
        expect(h.leaseRepository.rows[0]?.metadata).toMatchObject({
            revokeReason: 'rotation complete',
        })
        const again = await h.run(
            h.service.revoke(claims, { leaseId: leased.id })
        )
        expect(again.revokedAt).toBe(revoked.revokedAt)
        const redeem = await h.either(
            h.service.redeem(claims, { leaseId: leased.id })
        )
        expect(Result.isFailure(redeem)).toBe(true)
        if (Result.isFailure(redeem)) {
            expect(redeem.failure).toMatchObject({
                statusCode: 412,
                reason: 'lease_revoked',
            })
        }
        const missing = await h.either(
            h.service.revoke(claims, { leaseId: OTHER_DB_ID })
        )
        expect(Result.isFailure(missing)).toBe(true)
        if (Result.isFailure(missing)) {
            expect(missing.failure).toMatchObject({
                statusCode: 404,
                reason: 'lease_not_found',
            })
        }
        expect(JSON.stringify(h.audits)).not.toContain(ACTUAL_PASSWORD)
    })

    it('refuses to revoke used or failed leases with an audited conflict', async () => {
        const usedHarness = harness()
        const used = await usedHarness.run(
            usedHarness.service.lease(claims, {})
        )
        await usedHarness.run(
            usedHarness.service.redeem(claims, { leaseId: used.id })
        )
        const usedRevoke = await usedHarness.either(
            usedHarness.service.revoke(claims, { leaseId: used.id })
        )
        expect(Result.isFailure(usedRevoke)).toBe(true)
        if (Result.isFailure(usedRevoke)) {
            expect(usedRevoke.failure).toMatchObject({
                statusCode: 409,
                reason: 'lease_not_revocable',
            })
        }
        expect(
            usedHarness.audits.some(
                (audit) =>
                    audit.action === 'database.credential.revoke' &&
                    audit.outcome === 'denied' &&
                    audit.reason === 'lease_not_revocable'
            )
        ).toBe(true)
        expect(usedHarness.leaseRepository.rows[0]?.status).toBe('used')

        const failedHarness = harness()
        const failed = await failedHarness.run(
            failedHarness.service.lease(claims, {})
        )
        failedHarness.leaseRepository.rows[0]!.status = 'failed'
        const failedRevoke = await failedHarness.either(
            failedHarness.service.revoke(claims, { leaseId: failed.id })
        )
        expect(Result.isFailure(failedRevoke)).toBe(true)
        if (Result.isFailure(failedRevoke)) {
            expect(failedRevoke.failure).toMatchObject({
                statusCode: 409,
                reason: 'lease_not_revocable',
            })
        }
        expect(
            failedHarness.audits.some(
                (audit) =>
                    audit.action === 'database.credential.revoke' &&
                    audit.outcome === 'denied' &&
                    audit.reason === 'lease_not_revocable'
            )
        ).toBe(true)
        expect(
            JSON.stringify([...usedHarness.audits, ...failedHarness.audits])
        ).not.toContain(ACTUAL_PASSWORD)
    })

    it('revokes expired leases and never fabricates success when revoke does not persist', async () => {
        const expiredHarness = harness()
        const expired = await expiredHarness.run(
            expiredHarness.service.lease(claims, { ttlSeconds: 900 })
        )
        expiredHarness.advance(901_000)
        const expiredRevoke = await expiredHarness.run(
            expiredHarness.service.revoke(claims, { leaseId: expired.id })
        )
        expect(expiredRevoke).toMatchObject({
            leaseId: expired.id,
            revoked: true,
        })
        expect(expiredHarness.leaseRepository.rows[0]?.status).toBe('revoked')
        expect(expiredHarness.leaseRepository.rows[0]?.revokedAt).not.toBeNull()

        const racedHarness = harness()
        const raced = await racedHarness.run(
            racedHarness.service.lease(claims, {})
        )
        racedHarness.leaseRepository.revokeLease = async () => {
            await Promise.resolve();
            return null
        }
        const failedRace = await racedHarness.either(
            racedHarness.service.revoke(claims, { leaseId: raced.id })
        )
        expect(Result.isFailure(failedRace)).toBe(true)
        if (Result.isFailure(failedRace)) {
            expect(failedRace.failure).toMatchObject({
                statusCode: 409,
                reason: 'lease_not_revocable',
            })
        }
        expect(
            racedHarness.audits.some(
                (audit) =>
                    audit.action === 'database.credential.revoke' &&
                    audit.outcome === 'failed' &&
                    audit.reason === 'lease_not_revocable'
            )
        ).toBe(true)

        const concurrentHarness = harness()
        const concurrent = await concurrentHarness.run(
            concurrentHarness.service.lease(claims, {})
        )
        const concurrentRevokedAt = new Date(NOW.getTime() + 5_000)
        concurrentHarness.leaseRepository.revokeLease = async (input) => {
            await Promise.resolve();
            const row = concurrentHarness.leaseRepository.rows[0]!
            row.status = 'revoked'
            row.revokedAt = concurrentRevokedAt
            row.updatedAt = input.now
            return null
        }
        const concurrentRevoke = await concurrentHarness.run(
            concurrentHarness.service.revoke(claims, { leaseId: concurrent.id })
        )
        expect(concurrentRevoke).toEqual({
            leaseId: concurrent.id,
            revoked: true,
            revokedAt: concurrentRevokedAt.toISOString(),
        })
    })

    it('lists tenant-scoped leases with computed expiry and cursor pagination', async () => {
        const h = harness()
        const first = await h.run(
            h.service.lease(claims, { ttlSeconds: 900, overlapSeconds: 0 })
        )
        h.advance(1000)
        const second = await h.run(
            h.service.lease(claims, { ttlSeconds: 900, overlapSeconds: 300 })
        )
        h.advance(900_000)
        const page = await h.run(h.service.list(claims, { limit: 1 }))
        expect(page.leases).toHaveLength(1)
        expect(page.leases[0]?.id).toBe(second.id)
        expect(page.leases[0]?.status).toBe('expired')
        expect(page.nextCursor).not.toBeNull()
        const next = await h.run(
            h.service.list(claims, {
                limit: 10,
                cursor: page.nextCursor!,
            })
        )
        expect(next.leases.map((lease) => lease.id)).toEqual([first.id])
        expect(next.nextCursor).toBeNull()
        const expiredOnly = await h.run(
            h.service.list(claims, { limit: 20, status: 'expired' })
        )
        expect(expiredOnly.leases.every((l) => l.status === 'expired')).toBe(
            true
        )
        const foreignClaims = {
            ...claims,
            organizationId: '99999999-9999-4999-8999-999999999999',
        }
        const foreign = await h.run(
            h.service.list(foreignClaims, { limit: 10 })
        )
        expect(foreign.leases).toHaveLength(0)
        const badCursor = await h.either(
            h.service.list(claims, { limit: 10, cursor: 'nope' })
        )
        expect(Result.isFailure(badCursor)).toBe(true)
    })

    it('delivers a password-free connection plan only with an active lease and mount', async () => {
        const mountDir = mkdtempSync(join(tmpdir(), 'deployer-conn-delivery-'))
        try {
            const h = harness({ deliveryConfig: { mountDir, targetDir: null } })
            const noLease = await h.either(
                h.service.connectionDelivery(claims, {})
            )
            expect(Result.isFailure(noLease)).toBe(true)
            if (Result.isFailure(noLease)) {
                expect(noLease.failure).toMatchObject({
                    statusCode: 412,
                    reason: 'database_credential_lease_required',
                    details: { dependency: 'managed-database' },
                })
            }
            const leased = await h.run(h.service.lease(claims, {}))
            await h.run(h.service.redeem(claims, { leaseId: leased.id }))
            const delivery = await h.run(
                h.service.connectionDelivery(claims, {})
            )
            expect(delivery).toMatchObject({
                databaseId: DB_ID,
                engine: 'postgres',
                credentialRef: `managed-database:${DB_ID}`,
                source: 'managed_database_binding',
                leaseRequired: true,
                mount: {
                    source: mountDir,
                    target: '/run/deployer-secrets/database',
                    readOnly: true,
                },
            })
            expect(existsSync(join(mountDir, `${DB_ID}.env`))).toBe(true)
            expect(existsSync(join(mountDir, `${DB_ID}.dsn`))).toBe(true)
            expect(
                readFileSync(join(mountDir, `${DB_ID}.env`), 'utf8')
            ).toContain(ACTUAL_PASSWORD)
            expect(
                h.audits.some(
                    (audit) =>
                        audit.action ===
                            'database.credential.connection_delivery' &&
                        audit.outcome === 'allowed'
                )
            ).toBe(true)
            expect(delivery.files).toEqual([
                {
                    id: 'env',
                    path: `/run/deployer-secrets/database/${DB_ID}.env`,
                    mode: '0400',
                    previousPath: `/run/deployer-secrets/database/${DB_ID}.env.previous`,
                },
                {
                    id: 'dsn',
                    path: `/run/deployer-secrets/database/${DB_ID}.dsn`,
                    mode: '0400',
                    previousPath: `/run/deployer-secrets/database/${DB_ID}.dsn.previous`,
                },
            ])
            expect(delivery.env).toEqual({
                DEPLOYER_DB_HOST: 'db-33333333-shop-db',
                DEPLOYER_DB_PORT: '5432',
                DEPLOYER_DB_NAME: 'shop',
                DEPLOYER_DB_USER: 'app',
                DEPLOYER_DB_ENV_FILE: `/run/deployer-secrets/database/${DB_ID}.env`,
                DEPLOYER_DB_DSN_FILE: `/run/deployer-secrets/database/${DB_ID}.dsn`,
                DEPLOYER_DB_PREVIOUS_ENV_FILE: `/run/deployer-secrets/database/${DB_ID}.env.previous`,
                DEPLOYER_DB_PREVIOUS_DSN_FILE: `/run/deployer-secrets/database/${DB_ID}.dsn.previous`,
            })
            expect(
                Object.keys(delivery.env).some((key) => /password/i.test(key))
            ).toBe(false)
            expect(JSON.stringify(delivery)).not.toContain(ACTUAL_PASSWORD)

            const noMount = harness({ deliveryConfig: { mountDir: null } })
            await noMount.run(noMount.service.lease(claims, {}))
            const refused = await noMount.either(
                noMount.service.connectionDelivery(claims, {})
            )
            expect(Result.isFailure(refused)).toBe(true)
            if (Result.isFailure(refused)) {
                expect(refused.failure).toMatchObject({
                    statusCode: 412,
                    reason: 'connection_delivery_unavailable',
                    details: {
                        dependency: 'database-credential-mount',
                        manualPath:
                            'Mount a writable secrets directory into the workload',
                    },
                })
            }
            const noConfig = harness({ deliveryConfig: null })
            await noConfig.run(noConfig.service.lease(claims, {}))
            const noHelper = await noConfig.either(
                noConfig.service.connectionDelivery(claims, {})
            )
            expect(Result.isFailure(noHelper)).toBe(true)
            if (Result.isFailure(noHelper)) {
                expect(noHelper.failure).toMatchObject({
                    statusCode: 503,
                    details: { dependency: 'database-connection-helper' },
                })
            }
        } finally {
            rmSync(mountDir, { recursive: true, force: true })
        }
    })
})

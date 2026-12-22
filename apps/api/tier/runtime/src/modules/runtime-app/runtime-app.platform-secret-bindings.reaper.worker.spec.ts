import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import {
    RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_DEFAULT_BATCH_LIMIT,
    RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_DEFAULT_INTERVAL_MS,
    RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_LEASE,
    RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_MAX_BATCH_LIMIT,
    RuntimeAppPlatformSecretBindingReaperWorker,
    resolveRuntimeAppPlatformSecretBindingReaperConfig,
} from './runtime-app.platform-secret-bindings.reaper.worker'
import {
    RuntimeAppPlatformSecretBindingsRepository,
    type RuntimeAppPlatformSecretBindingsRepositoryShape,
    type RuntimePlatformSecretBindingExpiredRecord,
} from './runtime-app.platform-secret-bindings.repository'

const NOW = new Date('2026-01-02T00:00:00.000Z')
const ORG = '00000000-0000-4000-8000-000000000001'
const PROJECT = '00000000-0000-4000-8000-000000000002'
const ENV = '00000000-0000-4000-8000-000000000003'
const SERVICE = '00000000-0000-4000-8000-000000000004'

type ReaperRow = {
    readonly id: string
    organizationId: string
    projectId: string | null
    environmentId: string | null
    environment: string | null
    serviceId: string
    deploymentId: string | null
    workloadId: string | null
    platformSecretKey: string
    status: 'active' | 'expired' | 'revoked'
    expiresAt: Date | null
    updatedAt: Date
}

function row(index: number, overrides: Partial<ReaperRow> = {}): ReaperRow {
    return {
        id: `00000000-0000-4000-8000-0000000000${String(index).padStart(2, '0')}`,
        organizationId: ORG,
        projectId: PROJECT,
        environmentId: ENV,
        environment: 'production',
        serviceId: SERVICE,
        deploymentId: 'dep-1',
        workloadId: 'wl_1',
        platformSecretKey: `KEY_${String(index)}`,
        status: 'active',
        expiresAt: new Date(NOW.getTime() - 1_000),
        updatedAt: new Date(NOW.getTime() - 60_000),
        ...overrides,
    }
}

function makeWorld(options: {
    readonly rows?: ReaperRow[]
    readonly lease?: boolean | 'fail'
    readonly expireFails?: boolean
}) {
    const rows = options.rows ?? []
    const audits: RuntimeAppAuditEventInsert[] = []
    const leaseCalls: string[] = []
    const expireCalls: { now: Date; limit: number }[] = []
    const unsupported = (): never => {
        throw new Error('unused')
    }
    const repository: RuntimeAppPlatformSecretBindingsRepositoryShape = {
        listBindings: unsupported,
        findBindingById: unsupported,
        findBindingByKey: unsupported,
        expireExpiredBindings: ({ now, limit }) => {
            expireCalls.push({ now, limit })
            if (options.expireFails === true) {
                return Promise.reject(new Error('store unavailable'))
            }
            const due = rows
                .filter(
                    (
                        entry
                    ): entry is ReaperRow & {
                        readonly expiresAt: Date
                    } =>
                        entry.status === 'active' &&
                        entry.expiresAt !== null &&
                        entry.expiresAt.getTime() <= now.getTime()
                )
                .sort(
                    (left, right) =>
                        left.expiresAt.getTime() -
                            right.expiresAt.getTime() ||
                        left.id.localeCompare(right.id)
                )
                .slice(0, limit)
            for (const entry of due) {
                const index = rows.indexOf(entry)
                if (index >= 0) {
                    rows[index] = {
                        ...entry,
                        status: 'expired',
                        updatedAt: now,
                    }
                }
            }
            return Promise.resolve(
                due.map(
                    (entry): RuntimePlatformSecretBindingExpiredRecord => ({
                        id: entry.id,
                        organizationId: entry.organizationId,
                        projectId: entry.projectId,
                        environmentId: entry.environmentId,
                        environment: entry.environment,
                        serviceId: entry.serviceId,
                        deploymentId: entry.deploymentId,
                        workloadId: entry.workloadId,
                        platformSecretKey: entry.platformSecretKey,
                        expiresAt: entry.expiresAt,
                    })
                )
            )
        },
        findGrantById: unsupported,
        findPlatformSecretById: unsupported,
        findPlatformSecretVersion: unsupported,
        insertLease: unsupported,
        recordAudit: (event) => {
            audits.push(event)
            return Promise.resolve()
        },
        insertStepUpProof: unsupported,
        findStepUpProofByTokenHash: unsupported,
        consumeStepUpProof: unsupported,
    }
    const leader = {
        tryAcquire: (lease?: string) => {
            leaseCalls.push(lease ?? '')
            if (options.lease === 'fail') {
                return Effect.fail(new Error('lease store down'))
            }
            return Effect.succeed(options.lease ?? true)
        },
    }
    const worker = new RuntimeAppPlatformSecretBindingReaperWorker.live({
        env: {},
        now: () => NOW,
    })
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            (effect as Effect.Effect<A, E>).pipe(
                Effect.provide(
                    Context.empty().pipe(
                        Context.add(
                            RuntimeAppPlatformSecretBindingsRepository,
                            repository
                        ),
                        Context.add(ControlPlaneLeaderService, leader as never)
                    )
                )
            )
        )
    return { rows, audits, leaseCalls, expireCalls, worker, run }
}

describe('RuntimeAppPlatformSecretBindingReaperWorker config', () => {
    it('resolves defaults, env overrides, clamp and disable', () => {
        expect(resolveRuntimeAppPlatformSecretBindingReaperConfig({})).toEqual({
            enabled: true,
            intervalMs:
                RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_DEFAULT_INTERVAL_MS,
            batchLimit:
                RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_DEFAULT_BATCH_LIMIT,
        })
        expect(
            resolveRuntimeAppPlatformSecretBindingReaperConfig({
                RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_ENABLED: 'false',
                RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_INTERVAL_MS: '5000',
                RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_BATCH_LIMIT: '99999',
            })
        ).toEqual({
            enabled: false,
            intervalMs: 5000,
            batchLimit:
                RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_MAX_BATCH_LIMIT,
        })
    })
})

describe('RuntimeAppPlatformSecretBindingReaperWorker tick', () => {
    it('expires due active bindings including the exact boundary and audits them', async () => {
        const world = makeWorld({
            rows: [
                row(1, { expiresAt: new Date(NOW.getTime() - 1) }),
                row(2, { expiresAt: NOW }),
                row(3, { expiresAt: new Date(NOW.getTime() + 1) }),
                row(4, { expiresAt: null }),
                row(5, { status: 'revoked' }),
            ],
        })
        const result = await world.run(world.worker.tick({ now: NOW }))
        expect(result).toMatchObject({
            ran: true,
            skipped: false,
            reason: null,
            expired: 2,
            error: null,
        })
        expect(result.expiredBindingIds).toEqual([
            '00000000-0000-4000-8000-000000000001',
            '00000000-0000-4000-8000-000000000002',
        ])
        expect(world.leaseCalls).toEqual([
            RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_LEASE,
        ])
        expect(world.expireCalls).toEqual([
            {
                now: NOW,
                limit: RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_DEFAULT_BATCH_LIMIT,
            },
        ])
        expect(world.rows.map((entry) => entry.status)).toEqual([
            'expired',
            'expired',
            'active',
            'active',
            'revoked',
        ])
        expect(world.rows[0]?.updatedAt).toEqual(NOW)
        expect(world.rows[1]?.updatedAt).toEqual(NOW)
        expect(world.audits).toHaveLength(2)
        expect(world.audits[0]).toMatchObject({
            organizationId: ORG,
            serviceId: SERVICE,
            action: 'secret_binding.expire',
            resourceType: 'secret_binding',
            resourceId: '00000000-0000-4000-8000-000000000001',
            outcome: 'allowed',
            reason: 'binding_expired',
            createdAt: NOW,
            metadata: {
                platformSecretKey: 'KEY_1',
                expiresAt: new Date(NOW.getTime() - 1).toISOString(),
            },
        })
    })

    it('bounds each sweep to the configured batch size', async () => {
        const world = makeWorld({
            rows: [
                row(1, { expiresAt: new Date(NOW.getTime() - 3_000) }),
                row(2, { expiresAt: new Date(NOW.getTime() - 2_000) }),
                row(3, { expiresAt: new Date(NOW.getTime() - 1_000) }),
            ],
        })
        const worker = new RuntimeAppPlatformSecretBindingReaperWorker.live({
            env: {
                RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_BATCH_LIMIT: '2',
            },
            now: () => NOW,
        })
        const result = await world.run(worker.tick({ now: NOW }))
        expect(result).toMatchObject({ ran: true, expired: 2 })
        expect(result.expiredBindingIds).toEqual([
            '00000000-0000-4000-8000-000000000001',
            '00000000-0000-4000-8000-000000000002',
        ])
        expect(world.rows[2]?.status).toBe('active')
    })

    it('skips when lease is held or disabled without touching the store', async () => {
        const held = makeWorld({ rows: [row(1)], lease: false })
        const skipped = await held.run(held.worker.tick({ now: NOW }))
        expect(skipped).toMatchObject({
            ran: false,
            skipped: true,
            reason: 'lease_held',
            expired: 0,
            error: null,
        })
        expect(held.expireCalls).toEqual([])
        expect(held.rows[0]?.status).toBe('active')

        const disabled = makeWorld({ rows: [row(1)] })
        const disabledWorker =
            new RuntimeAppPlatformSecretBindingReaperWorker.live({
                env: {
                    RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_ENABLED: 'false',
                },
                now: () => NOW,
            })
        const off = await disabled.run(disabledWorker.tick({ now: NOW }))
        expect(off).toEqual({
            ran: false,
            skipped: true,
            reason: 'disabled',
            expired: 0,
            expiredBindingIds: [],
            error: null,
        })
        expect(disabled.leaseCalls).toEqual([])
        expect(disabled.expireCalls).toEqual([])
        await expect(
            disabled.run(disabledWorker.run())
        ).resolves.toBeUndefined()
    })

    it('returns errors for lease or store failures without throwing', async () => {
        const leaseFailure = makeWorld({ rows: [row(1)], lease: 'fail' })
        const leaseResult = await leaseFailure.run(
            leaseFailure.worker.tick({ now: NOW })
        )
        expect(leaseResult).toMatchObject({
            ran: false,
            skipped: false,
            reason: null,
            expired: 0,
            error: 'lease store down',
        })
        expect(leaseFailure.expireCalls).toEqual([])

        const storeFailure = makeWorld({
            rows: [row(1)],
            expireFails: true,
        })
        const storeResult = await storeFailure.run(
            storeFailure.worker.tick({ now: NOW })
        )
        expect(storeResult).toMatchObject({
            ran: false,
            skipped: false,
            reason: null,
            expired: 0,
            error: 'store unavailable',
        })
        expect(storeFailure.rows[0]?.status).toBe('active')
        expect(storeFailure.audits).toEqual([])
    })
})

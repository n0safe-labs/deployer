import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { NodeState } from '../../node/services/node-state/node-state.service'
import { RuntimeDatabaseCredentialsService } from '../services/runtime-database-credentials.service'
import { RuntimeDomainGateway } from '../services/runtime-domain-gateway.service'
import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import { RuntimeService } from '../services/runtime.service'

import {
    NODE_AGENT_DATABASE_CREDENTIAL_CONTROLLERS,
    RuntimeAppDatabaseCredentialsController,
} from './runtime-database-credentials.controller'

const DB_ID = '66666666-6666-4666-8666-666666666666'
const LEASE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const NOW = '2026-01-05T00:00:00.000Z'

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: '11111111-1111-4111-8111-111111111111',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    projectId: '33333333-3333-4333-8333-333333333333',
    environment: 'production',
    organizationId: '44444444-4444-4444-8444-444444444444',
    environmentId: '55555555-5555-4555-8555-555555555555',
    node: 'node-a',
    scopes: ['database.read', 'database.write'],
    expiresAt: 4_102_444_800_000,
}

const lease = {
    id: LEASE_ID,
    databaseId: DB_ID,
    engine: 'postgres',
    databaseName: 'shop',
    username: 'app',
    role: null,
    secretRef: `managed-database:${DB_ID}:lease:1`,
    generation: 1,
    status: 'active',
    issuedAt: NOW,
    expiresAt: '2026-01-05T00:15:00.000Z',
    overlapExpiresAt: null,
    redeemedAt: null,
    revokedAt: null,
}

const redeem = {
    leaseId: LEASE_ID,
    databaseId: DB_ID,
    engine: 'postgres',
    host: 'db-host',
    port: 5432,
    databaseName: 'shop',
    username: 'app',
    password: 'one-time-secret',
    url: 'postgresql://app:one-time-secret@db-host:5432/shop',
    generation: 1,
    expiresAt: '2026-01-05T00:15:00.000Z',
    status: 'active',
}

const delivery = {
    databaseId: DB_ID,
    engine: 'postgres',
    credentialRef: `managed-database:${DB_ID}`,
    source: 'managed_database_binding',
    files: [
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
    ],
    env: {
        DEPLOYER_DB_HOST: 'db-host',
        DEPLOYER_DB_PORT: '5432',
        DEPLOYER_DB_NAME: 'shop',
        DEPLOYER_DB_USER: 'app',
        DEPLOYER_DB_ENV_FILE: `/run/deployer-secrets/database/${DB_ID}.env`,
        DEPLOYER_DB_DSN_FILE: `/run/deployer-secrets/database/${DB_ID}.dsn`,
        DEPLOYER_DB_PREVIOUS_ENV_FILE: `/run/deployer-secrets/database/${DB_ID}.env.previous`,
        DEPLOYER_DB_PREVIOUS_DSN_FILE: `/run/deployer-secrets/database/${DB_ID}.dsn.previous`,
    },
    mount: {
        source: '/var/lib/deployer/secrets',
        target: '/run/deployer-secrets/database',
        readOnly: true,
    },
    leaseRequired: true,
    generatedAt: NOW,
}

type GatewayCall = {
    readonly path: string
    readonly method: string
    readonly scopes: readonly string[]
    readonly body: unknown
    readonly query: unknown
}

type StoredIdempotency = {
    bodyHash: string
    state: 'in_progress' | 'completed'
    status: number
    body: string
    requestId: string
    expiresAt: number
}

function harness(options: {
    readonly scopes?: readonly string[]
    readonly features?: readonly string[]
}) {
    const calls: GatewayCall[] = []
    const records = new Map<string, StoredIdempotency>()
    const store = {
        beginIdempotency: (input: {
            workloadKey: string
            key: string
            bodyHash: string
            now: number
            ttlMs: number
            requestId: string
        }) =>
            Effect.sync(() => {
                const id = `${input.workloadKey}|${input.key}`
                const existing = records.get(id)
                if (existing !== undefined) {
                    if (existing.bodyHash !== input.bodyHash) {
                        return { kind: 'conflict' as const }
                    }
                    if (existing.state === 'in_progress') {
                        return { kind: 'in_progress' as const }
                    }
                    return {
                        kind: 'replay' as const,
                        status: existing.status,
                        body: JSON.parse(existing.body) as unknown,
                        requestId: existing.requestId,
                    }
                }
                records.set(id, {
                    bodyHash: input.bodyHash,
                    state: 'in_progress',
                    status: 0,
                    body: '',
                    requestId: input.requestId,
                    expiresAt: input.now + input.ttlMs,
                })
                return { kind: 'new' as const }
            }),
        completeIdempotency: (input: {
            workloadKey: string
            key: string
            bodyHash: string
            status: number
            body: string
            now: number
        }) =>
            Effect.sync(() => {
                const id = `${input.workloadKey}|${input.key}`
                const existing = records.get(id)
                if (existing === undefined) return false
                records.set(id, {
                    ...existing,
                    state: 'completed',
                    status: input.status,
                    body: input.body,
                })
                return true
            }),
        abortIdempotency: (input: {
            workloadKey: string
            key: string
            bodyHash: string
        }) =>
            Effect.sync(() => {
                const id = `${input.workloadKey}|${input.key}`
                const existing = records.get(id)
                if (existing?.state !== 'in_progress') {
                    return false
                }
                records.delete(id)
                return true
            }),
        pruneIdempotency: () => Effect.succeed(0),
    }
    const gateway = {
        requestDomainJson: (
            _call: unknown,
            _target: unknown,
            request: {
                path: string
                method?: string
                scopes: readonly string[]
                body?: unknown
                query?: unknown
            }
        ) =>
            Effect.succeed(
                (request.path.endsWith('/lease')
                    ? lease
                    : request.path.endsWith('/redeem')
                      ? redeem
                      : request.path.endsWith('/revoke')
                        ? { leaseId: LEASE_ID, revoked: true, revokedAt: NOW }
                        : request.path.endsWith('/connection-delivery')
                          ? delivery
                          : {
                                leases: [lease],
                                nextCursor: null,
                                generatedAt: NOW,
                            }) as never
            ).pipe(
                Effect.tap(() =>
                    Effect.sync(() => {
                        calls.push({
                            path: request.path,
                            method: request.method ?? 'GET',
                            scopes: request.scopes,
                            body: request.body,
                            query: request.query,
                        })
                    })
                )
            ),
    }
    const runtime = {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: options.features ?? ['database'],
            }),
    }
    const context = {
        workload: {
            ...PRINCIPAL,
            scopes: options.scopes ?? PRINCIPAL.scopes,
        },
        request: { headers: {} as Record<string, string> },
        requestId: 'req-1',
        ...effectContext(
            Context.empty().pipe(
                Context.add(RuntimeDomainGateway, gateway as never),
                Context.add(RuntimeService, runtime as never),
                Context.add(
                    RuntimeDatabaseCredentialsService,
                    new RuntimeDatabaseCredentialsService.live()
                ),
                Context.add(
                    RuntimeIdempotencyService,
                    new RuntimeIdempotencyService.live(store as never, {
                        now: () => 1_000_000,
                    })
                )
            )
        ),
    }
    return { calls, records, context }
}

const controller = new RuntimeAppDatabaseCredentialsController()

describe('RuntimeAppDatabaseCredentialsController (node-agent)', () => {
    it('exposes all five delegated procedures and forwards them through requestDomainJson', async () => {
        expect(NODE_AGENT_DATABASE_CREDENTIAL_CONTROLLERS).toContain(
            RuntimeAppDatabaseCredentialsController
        )
        const h = harness({})
        await expect(
            callProcedure(
                controller.credentialsList(),
                { query: { limit: 5 } },
                h.context
            )
        ).resolves.toMatchObject({ leases: [lease] })
        await expect(
            callProcedure(
                controller.credentialLease(),
                { ttlSeconds: 900 },
                h.context
            )
        ).resolves.toMatchObject({ id: LEASE_ID })
        await expect(
            callProcedure(
                controller.credentialRedeem(),
                { leaseId: LEASE_ID },
                h.context
            )
        ).resolves.toMatchObject({ password: 'one-time-secret' })
        await expect(
            callProcedure(
                controller.credentialRevoke(),
                { leaseId: LEASE_ID, reason: 'done' },
                h.context
            )
        ).resolves.toMatchObject({ revoked: true })
        await expect(
            callProcedure(
                controller.connectionDelivery(),
                { query: {} },
                h.context
            )
        ).resolves.toMatchObject({ databaseId: DB_ID })

        expect(h.calls).toEqual([
            {
                path: '/app/v1/runtime/databases/credentials',
                method: 'GET',
                scopes: ['database.read'],
                body: undefined,
                query: { limit: 5 },
            },
            {
                path: '/app/v1/runtime/databases/credentials/lease',
                method: 'POST',
                scopes: ['database.write'],
                body: { ttlSeconds: 900 },
                query: undefined,
            },
            {
                path: '/app/v1/runtime/databases/credentials/redeem',
                method: 'POST',
                scopes: ['database.read'],
                body: { leaseId: LEASE_ID },
                query: undefined,
            },
            {
                path: '/app/v1/runtime/databases/credentials/revoke',
                method: 'POST',
                scopes: ['database.write'],
                body: { leaseId: LEASE_ID, reason: 'done' },
                query: undefined,
            },
            {
                path: '/app/v1/runtime/databases/connection-delivery',
                method: 'GET',
                scopes: ['database.read'],
                body: undefined,
                query: undefined,
            },
        ])
    })

    it('persists lease/revoke idempotent responses and redacts redeem responses', async () => {
        const h = harness({})
        const headers = (key: string) => ({
            ...h.context,
            request: { headers: { 'idempotency-key': key } },
        })
        await callProcedure(
            controller.credentialLease(),
            { ttlSeconds: 900 },
            headers('lease-key')
        )
        const leaseRecord = [...h.records.entries()].find(([key]) =>
            key.endsWith('|lease-key')
        )
        expect(leaseRecord?.[1].status).toBe(200)
        expect(leaseRecord?.[1].body).toContain(LEASE_ID)

        const leaseReplay = await callProcedure(
            controller.credentialLease(),
            { ttlSeconds: 900 },
            headers('lease-key')
        )
        expect(leaseReplay).toMatchObject({ id: LEASE_ID })
        expect(
            h.calls.filter((call) => call.path.endsWith('/credentials/lease'))
        ).toHaveLength(1)

        await callProcedure(
            controller.credentialRedeem(),
            { leaseId: LEASE_ID },
            headers('redeem-key')
        )
        const redeemRecord = [...h.records.entries()].find(([key]) =>
            key.endsWith('|redeem-key')
        )
        expect(redeemRecord?.[1].status).toBe(204)
        expect(redeemRecord?.[1].body).toBe('{"redacted":true}')
        expect(redeemRecord?.[1].body).not.toContain('one-time-secret')
        const redeemReplay = await callProcedure(
            controller.credentialRedeem(),
            { leaseId: LEASE_ID },
            headers('redeem-key')
        ).catch((error: unknown) => error)
        expect(redeemReplay).toMatchObject({
            code: 'CONFLICT',
            data: { reason: 'idempotency_replay_unavailable' },
        })
        await callProcedure(
            controller.credentialRevoke(),
            { leaseId: LEASE_ID },
            headers('revoke-key')
        )
        const revokeRecord = [...h.records.entries()].find(([key]) =>
            key.endsWith('|revoke-key')
        )
        expect(revokeRecord?.[1].status).toBe(200)
        expect(revokeRecord?.[1].body).toContain('"revoked":true')
    })

    it('gates on database scope and advertised feature', async () => {
        const readOnly = harness({ scopes: ['database.read'] })
        await expect(
            callProcedure(
                controller.credentialsList(),
                { query: {} },
                readOnly.context
            )
        ).resolves.toBeDefined()
        await expect(
            callProcedure(
                controller.credentialRedeem(),
                { leaseId: LEASE_ID },
                readOnly.context
            )
        ).resolves.toBeDefined()
        await expect(
            callProcedure(controller.credentialLease(), {}, readOnly.context)
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        await expect(
            callProcedure(
                controller.credentialRevoke(),
                { leaseId: LEASE_ID },
                readOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        const noFeature = harness({ features: [] })
        await expect(
            callProcedure(
                controller.connectionDelivery(),
                { query: {} },
                noFeature.context
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412 },
        })
    })

    it('rejects malformed inputs before calling the runtime domain', async () => {
        const h = harness({})
        await expect(
            callProcedure(
                controller.credentialLease(),
                { ttlSeconds: 10 },
                h.context
            )
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
        await expect(
            callProcedure(
                controller.credentialRedeem(),
                { leaseId: 'not-a-uuid' },
                h.context
            )
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
        expect(h.calls).toHaveLength(0)
        const service = new RuntimeDatabaseCredentialsService.live()
        await expect(
            Effect.runPromise(
                Effect.provide(
                    service.redeem(
                        {
                            workload: PRINCIPAL,
                            requestId: 'req-1',
                        },
                        { leaseId: 'not-a-uuid' }
                    ),
                    Context.empty().pipe(
                        Context.add(RuntimeDomainGateway, {
                            requestDomainJson: () =>
                                Effect.die('must not call'),
                        } as never),
                        Context.add(NodeState, {} as never)
                    )
                )
            )
        ).rejects.toMatchObject({ reason: 'invalid_redeem_input' })
    })
})

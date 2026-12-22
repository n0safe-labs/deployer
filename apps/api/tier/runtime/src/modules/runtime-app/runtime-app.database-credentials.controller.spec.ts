import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppDatabaseCredentialsController } from './runtime-app.database-credentials.controller'
import { RuntimeAppDatabaseCredentialsService } from './runtime-app.database-credentials.service'

const SECRET = 'test-platform-secret'
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const DB_ID = '66666666-6666-4666-8666-666666666666'
const LEASE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const NOW = '2026-01-05T00:00:00.000Z'

const baseInput: WorkloadAssertionInput = {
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
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

function makeContext(options: {
    readonly token?: string
    readonly readOnly?: boolean
    readonly headers?: Record<string, string>
}) {
    const lease = vi.fn(() =>
        Effect.succeed({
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
        })
    )
    const list = vi.fn(() =>
        Effect.succeed({
            leases: [],
            nextCursor: null,
            generatedAt: NOW,
        })
    )
    const redeem = vi.fn(() =>
        Effect.succeed({
            leaseId: LEASE_ID,
            databaseId: DB_ID,
            engine: 'postgres',
            host: 'db-host',
            port: 5432,
            databaseName: 'shop',
            username: 'app',
            password: 'pw',
            url: 'postgresql://app:pw@db-host:5432/shop',
            generation: 1,
            expiresAt: '2026-01-05T00:15:00.000Z',
            status: 'active',
        })
    )
    const revoke = vi.fn(() =>
        Effect.succeed({
            leaseId: LEASE_ID,
            revoked: true as const,
            revokedAt: NOW,
        })
    )
    const connectionDelivery = vi.fn(() =>
        Effect.succeed({
            databaseId: DB_ID,
            engine: 'postgres',
            credentialRef: `managed-database:${DB_ID}`,
            source: 'managed_database_binding',
            files: [
                {
                    id: 'env' as const,
                    path: `/run/deployer-secrets/database/${DB_ID}.env`,
                    mode: '0400' as const,
                    previousPath: `/run/deployer-secrets/database/${DB_ID}.env.previous`,
                },
                {
                    id: 'dsn' as const,
                    path: `/run/deployer-secrets/database/${DB_ID}.dsn`,
                    mode: '0400' as const,
                    previousPath: `/run/deployer-secrets/database/${DB_ID}.dsn.previous`,
                },
            ],
            env: {},
            mount: {
                source: '/var/lib/deployer/secrets',
                target: '/run/deployer-secrets/database',
                readOnly: true as const,
            },
            leaseRequired: true as const,
            generatedAt: NOW,
        })
    )
    const service = {
        list,
        lease,
        redeem,
        revoke,
        connectionDelivery,
    }
    const headers = new Headers()
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    for (const [name, value] of Object.entries(options.headers ?? {})) {
        headers.set(name, value)
    }
    return {
        lease,
        list,
        redeem,
        revoke,
        connectionDelivery,
        context: {
            request: new Request(
                'http://svc-runtime.test/app/v1/runtime/databases/credentials',
                { headers }
            ),
            ...effectContext(
                Context.empty().pipe(
                    Context.add(PlatformSecret, {
                        get: () => Effect.succeed(SECRET),
                        accepted: () => Effect.succeed([SECRET]),
                    }),
                    Context.add(
                        RuntimeAppDatabaseCredentialsService,
                        service as never
                    )
                )
            ),
        },
    }
}

const controller = new RuntimeAppDatabaseCredentialsController()

describe('RuntimeAppDatabaseCredentialsController', () => {
    it('serves lease, redeem, revoke, list and delivery with delegated database scopes', async () => {
        const ctx = makeContext({ token: token() })
        await expect(
            callProcedure(
                controller.credentialsList(),
                { query: {} },
                ctx.context
            )
        ).resolves.toMatchObject({ leases: [] })
        await expect(
            callProcedure(
                controller.credentialLease(),
                { ttlSeconds: 900 },
                ctx.context
            )
        ).resolves.toMatchObject({ id: LEASE_ID })
        await expect(
            callProcedure(
                controller.credentialRedeem(),
                { leaseId: LEASE_ID },
                ctx.context
            )
        ).resolves.toMatchObject({ password: 'pw' })
        await expect(
            callProcedure(
                controller.credentialRevoke(),
                { leaseId: LEASE_ID, reason: 'done' },
                ctx.context
            )
        ).resolves.toMatchObject({ revoked: true })
        await expect(
            callProcedure(
                controller.connectionDelivery(),
                { query: {} },
                ctx.context
            )
        ).resolves.toMatchObject({ databaseId: DB_ID })
        expect(ctx.lease).toHaveBeenCalledTimes(1)
        expect(ctx.lease).toHaveBeenCalledWith(
            expect.anything(),
            { ttlSeconds: 900 },
            { idempotencyKey: null }
        )
        expect(ctx.redeem).toHaveBeenCalledTimes(1)
        expect(ctx.revoke).toHaveBeenCalledTimes(1)
    })

    it('forwards a valid idempotency-key header and rejects an invalid one', async () => {
        const valid = makeContext({
            token: token(),
            headers: { 'idempotency-key': 'lease-key-1' },
        })
        await expect(
            callProcedure(
                controller.credentialLease(),
                { ttlSeconds: 900 },
                valid.context
            )
        ).resolves.toMatchObject({ id: LEASE_ID })
        expect(valid.lease).toHaveBeenCalledWith(
            expect.anything(),
            { ttlSeconds: 900 },
            { idempotencyKey: 'lease-key-1' }
        )

        const invalid = makeContext({
            token: token(),
            headers: { 'idempotency-key': 'bad key with spaces' },
        })
        await expect(
            callProcedure(
                controller.credentialLease(),
                { ttlSeconds: 900 },
                invalid.context
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: {
                statusCode: 400,
                reason: 'invalid_idempotency_key',
            },
        })
        expect(invalid.lease).not.toHaveBeenCalled()
    })

    it('enforces database.read/write scopes and rejects malformed bodies', async () => {
        const readOnly = makeContext({
            token: token({ scopes: ['database.read'] }),
        })
        await expect(
            callProcedure(
                controller.credentialsList(),
                { query: {} },
                readOnly.context
            )
        ).resolves.toBeDefined()
        await expect(
            callProcedure(controller.credentialLease(), {}, readOnly.context)
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        const writeOnly = makeContext({
            token: token({ scopes: ['database.write'] }),
        })
        await expect(
            callProcedure(
                controller.connectionDelivery(),
                { query: {} },
                writeOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        const ctx = makeContext({ token: token() })
        await expect(
            callProcedure(
                controller.credentialLease(),
                { ttlSeconds: 1 },
                ctx.context
            )
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
        })
        await expect(
            callProcedure(
                controller.credentialRedeem(),
                { leaseId: 'not-a-uuid' },
                ctx.context
            )
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
        })
    })
})

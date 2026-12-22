import { describe, expect, it } from 'vitest'

import { DATABASE_CREDENTIAL_PROCEDURE_REGISTRY_ADDITIONS } from './registry'
import {
    RUNTIME_DATABASE_CREDENTIAL_OVERLAP_DEFAULT_SECONDS,
    RUNTIME_DATABASE_CREDENTIAL_OVERLAP_MAX_SECONDS,
    RUNTIME_DATABASE_CREDENTIAL_QUOTA_PER_DATABASE,
    RUNTIME_DATABASE_CREDENTIAL_TTL_DEFAULT_SECONDS,
    RUNTIME_DATABASE_CREDENTIAL_TTL_MAX_SECONDS,
    RUNTIME_DATABASE_CREDENTIAL_TTL_MIN_SECONDS,
    domainAppDatabaseConnectionDeliveryContract,
    domainAppDatabaseCredentialLeaseContract,
    domainAppDatabaseCredentialRedeemContract,
    domainAppDatabaseCredentialRevokeContract,
    domainAppDatabasesCredentialsListContract,
    runtimeDatabaseConnectionDeliveryContract,
    runtimeDatabaseConnectionDeliverySchema,
    runtimeDatabaseCredentialLeaseInputSchema,
    runtimeDatabaseCredentialLeaseSchema,
    runtimeDatabaseCredentialLeaseStatusSchema,
    runtimeDatabaseCredentialRedeemInputSchema,
    runtimeDatabaseCredentialRedeemSchema,
    runtimeDatabaseCredentialRevokeInputSchema,
    runtimeDatabaseCredentialRevokeSchema,
    runtimeDatabaseCredentialsListQuerySchema,
    runtimeDatabaseCredentialsListSchema,
    runtimeDatabasesContract,
    runtimeDatabasesCredentialLeaseContract,
    runtimeDatabasesCredentialRedeemContract,
    runtimeDatabasesCredentialRevokeContract,
    runtimeDatabasesCredentialsListContract,
} from './index'

const UUID = '00000000-0000-4000-8000-000000000001'
const NOW = '2026-01-01T00:00:00.000Z'

function routeOf(contract: {
    readonly '~orpc': {
        readonly meta: {
            readonly '~openapi'?: {
                readonly path?: string
                readonly method?: string
            }
        }
    }
}) {
    return contract['~orpc'].meta['~openapi']
}

describe('H03 database credential contracts', () => {
    it('freezes TTL, overlap and quota bounds', () => {
        expect(RUNTIME_DATABASE_CREDENTIAL_TTL_DEFAULT_SECONDS).toBe(900)
        expect(RUNTIME_DATABASE_CREDENTIAL_TTL_MIN_SECONDS).toBe(60)
        expect(RUNTIME_DATABASE_CREDENTIAL_TTL_MAX_SECONDS).toBe(86400)
        expect(RUNTIME_DATABASE_CREDENTIAL_OVERLAP_DEFAULT_SECONDS).toBe(300)
        expect(RUNTIME_DATABASE_CREDENTIAL_OVERLAP_MAX_SECONDS).toBe(3600)
        expect(RUNTIME_DATABASE_CREDENTIAL_QUOTA_PER_DATABASE).toBe(5)
    })

    it('validates lease, redeem, revoke and list schemas strictly', () => {
        expect(runtimeDatabaseCredentialLeaseStatusSchema.options).toEqual([
            'active',
            'overlap',
            'used',
            'expired',
            'revoked',
            'failed',
        ])
        expect(runtimeDatabaseCredentialLeaseInputSchema.parse({})).toEqual({})
        expect(
            runtimeDatabaseCredentialLeaseInputSchema.safeParse({
                ttlSeconds: 59,
            }).success
        ).toBe(false)
        expect(
            runtimeDatabaseCredentialLeaseInputSchema.safeParse({
                ttlSeconds: 86401,
            }).success
        ).toBe(false)
        expect(
            runtimeDatabaseCredentialLeaseInputSchema.safeParse({
                overlapSeconds: 3601,
            }).success
        ).toBe(false)
        expect(
            runtimeDatabaseCredentialLeaseInputSchema.safeParse({
                role: '  reader  ',
                extra: true,
            }).success
        ).toBe(false)
        expect(
            runtimeDatabaseCredentialLeaseInputSchema.parse({
                databaseId: UUID,
                ttlSeconds: 900,
                overlapSeconds: 300,
                role: '  writer  ',
            })
        ).toMatchObject({ databaseId: UUID, ttlSeconds: 900, role: 'writer' })
        expect(
            runtimeDatabaseCredentialRedeemInputSchema.safeParse({}).success
        ).toBe(false)
        expect(
            runtimeDatabaseCredentialRedeemInputSchema.safeParse({
                leaseId: UUID,
            }).success
        ).toBe(true)
        expect(
            runtimeDatabaseCredentialRedeemInputSchema.safeParse({
                leaseId: UUID,
                extra: true,
            }).success
        ).toBe(false)
        expect(
            runtimeDatabaseCredentialRevokeInputSchema.safeParse({
                leaseId: UUID,
                reason: 'rotated',
            }).success
        ).toBe(true)
        expect(
            runtimeDatabaseCredentialRevokeInputSchema.safeParse({
                leaseId: UUID,
                reason: 'x'.repeat(201),
            }).success
        ).toBe(false)
        expect(
            runtimeDatabaseCredentialRevokeInputSchema.safeParse({
                leaseId: 'not-a-uuid',
            }).success
        ).toBe(false)
        expect(runtimeDatabaseCredentialsListQuerySchema.parse({})).toEqual({
            limit: 20,
        })
        expect(
            runtimeDatabaseCredentialsListQuerySchema.safeParse({
                limit: 101,
            }).success
        ).toBe(false)
    })

    it('accepts the lease, redeem, revoke, list and delivery response shapes', () => {
        const lease = {
            id: UUID,
            databaseId: UUID,
            engine: 'postgres',
            databaseName: 'app',
            username: 'app',
            role: null,
            secretRef: `managed-database:${UUID}:lease:1`,
            generation: 1,
            status: 'active',
            issuedAt: NOW,
            expiresAt: '2026-01-01T00:15:00.000Z',
            overlapExpiresAt: null,
            redeemedAt: null,
            revokedAt: null,
        }
        expect(runtimeDatabaseCredentialLeaseSchema.parse(lease)).toEqual(lease)
        expect(
            runtimeDatabaseCredentialsListSchema.parse({
                leases: [lease],
                nextCursor: null,
                generatedAt: NOW,
            })
        ).toMatchObject({ nextCursor: null })
        expect(
            runtimeDatabaseCredentialRedeemSchema.parse({
                leaseId: UUID,
                databaseId: UUID,
                engine: 'postgres',
                host: 'db-host',
                port: 5432,
                databaseName: 'app',
                username: 'app',
                password: 'secret',
                url: 'postgresql://app:secret@db-host:5432/app',
                generation: 1,
                expiresAt: lease.expiresAt,
                status: 'active',
            })
        ).toMatchObject({ status: 'active' })
        expect(
            runtimeDatabaseCredentialRevokeSchema.parse({
                leaseId: UUID,
                revoked: true,
                revokedAt: NOW,
            })
        ).toMatchObject({ revoked: true })
        const delivery = runtimeDatabaseConnectionDeliverySchema.parse({
            databaseId: UUID,
            engine: 'postgres',
            credentialRef: `managed-database:${UUID}`,
            source: 'managed_database_binding',
            files: [
                {
                    id: 'env',
                    path: `/run/deployer-secrets/database/${UUID}.env`,
                    mode: '0400',
                    previousPath: `/run/deployer-secrets/database/${UUID}.env.previous`,
                },
                {
                    id: 'dsn',
                    path: `/run/deployer-secrets/database/${UUID}.dsn`,
                    mode: '0400',
                    previousPath: `/run/deployer-secrets/database/${UUID}.dsn.previous`,
                },
            ],
            env: {
                DEPLOYER_DB_HOST: 'db-host',
                DEPLOYER_DB_PORT: '5432',
                DEPLOYER_DB_NAME: 'app',
                DEPLOYER_DB_USER: 'app',
                DEPLOYER_DB_ENV_FILE: `/run/deployer-secrets/database/${UUID}.env`,
                DEPLOYER_DB_DSN_FILE: `/run/deployer-secrets/database/${UUID}.dsn`,
                DEPLOYER_DB_PREVIOUS_ENV_FILE: `/run/deployer-secrets/database/${UUID}.env.previous`,
                DEPLOYER_DB_PREVIOUS_DSN_FILE: `/run/deployer-secrets/database/${UUID}.dsn.previous`,
            },
            mount: {
                source: '/var/lib/deployer/secrets',
                target: '/run/deployer-secrets/database',
                readOnly: true,
            },
            leaseRequired: true,
            generatedAt: NOW,
        })
        expect(Object.keys(delivery.env)).not.toContain('DEPLOYER_DB_PASSWORD')
        expect(
            Object.keys(delivery.env).some((key) => /password/i.test(key))
        ).toBe(false)
    })

    it('freezes procedure and domain route paths and router composition', () => {
        expect(routeOf(runtimeDatabasesCredentialsListContract)).toMatchObject({
            method: 'GET',
            path: '/v1/databases/credentials',
        })
        expect(routeOf(runtimeDatabasesCredentialLeaseContract)).toMatchObject({
            method: 'POST',
            path: '/v1/databases/credentials/lease',
        })
        expect(routeOf(runtimeDatabasesCredentialRedeemContract)).toMatchObject(
            {
                method: 'POST',
                path: '/v1/databases/credentials/redeem',
            }
        )
        expect(routeOf(runtimeDatabasesCredentialRevokeContract)).toMatchObject(
            {
                method: 'POST',
                path: '/v1/databases/credentials/revoke',
            }
        )
        expect(
            routeOf(runtimeDatabaseConnectionDeliveryContract)
        ).toMatchObject({
            method: 'GET',
            path: '/v1/databases/connection-delivery',
        })
        expect(
            routeOf(domainAppDatabasesCredentialsListContract)
        ).toMatchObject({
            method: 'GET',
            path: '/app/v1/runtime/databases/credentials',
        })
        expect(routeOf(domainAppDatabaseCredentialLeaseContract)).toMatchObject(
            {
                method: 'POST',
                path: '/app/v1/runtime/databases/credentials/lease',
            }
        )
        expect(
            routeOf(domainAppDatabaseCredentialRedeemContract)
        ).toMatchObject({
            method: 'POST',
            path: '/app/v1/runtime/databases/credentials/redeem',
        })
        expect(
            routeOf(domainAppDatabaseCredentialRevokeContract)
        ).toMatchObject({
            method: 'POST',
            path: '/app/v1/runtime/databases/credentials/revoke',
        })
        expect(
            routeOf(domainAppDatabaseConnectionDeliveryContract)
        ).toMatchObject({
            method: 'GET',
            path: '/app/v1/runtime/databases/connection-delivery',
        })
        expect(
            Object.keys(runtimeDatabasesContract.credentials).sort()
        ).toEqual(['lease', 'list', 'redeem', 'revoke'])
        expect(runtimeDatabasesContract.connectionDelivery).toBeDefined()
    })

    it('publishes registry additions with feature, scope and mutation flags', () => {
        expect(
            DATABASE_CREDENTIAL_PROCEDURE_REGISTRY_ADDITIONS.map((entry) => ({
                id: entry.id,
                method: entry.method,
                path: entry.path,
                scope: entry.scope,
                feature: entry.feature,
                servedBy: entry.servedBy,
                mutation: 'mutation' in entry ? entry.mutation : false,
            }))
        ).toEqual([
            {
                id: 'databases.credentials.list',
                method: 'GET',
                path: '/v1/databases/credentials',
                scope: 'database.read',
                feature: 'database',
                servedBy: 'runtime',
                mutation: false,
            },
            {
                id: 'databases.credentials.lease',
                method: 'POST',
                path: '/v1/databases/credentials/lease',
                scope: 'database.write',
                feature: 'database',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'databases.credentials.redeem',
                method: 'POST',
                path: '/v1/databases/credentials/redeem',
                scope: 'database.read',
                feature: 'database',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'databases.credentials.revoke',
                method: 'POST',
                path: '/v1/databases/credentials/revoke',
                scope: 'database.write',
                feature: 'database',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'databases.connectionDelivery',
                method: 'GET',
                path: '/v1/databases/connection-delivery',
                scope: 'database.read',
                feature: 'database',
                servedBy: 'runtime',
                mutation: false,
            },
        ])
    })
})

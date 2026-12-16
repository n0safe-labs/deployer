import { describe, expect, it } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD,
    assertCredentialRefBound,
    branchOwnedByWorkload,
    databaseCredentialRef,
    isEngineUnsupportedReason,
    isWorkloadBranchUsable,
    parseIssuedExpiry,
    resolvePublicPort,
    resolveStorageCredentialTtl,
    resolveStoragePresignTtl,
    resolveWorkloadStorageBinding,
    sanitizeBranchMetadata,
    selectWorkloadDatabase,
    storageCredentialRef,
    toRuntimeDatabaseBinding,
    validateCredentialRedeemRef,
    validateStorageKey,
    validateStorageKeyForPrefix,
    validateWorkloadBranchCreate,
    workloadBranchOwner,
    workloadBranchQuotaExceeded,
    type WorkloadManagedDatabaseRow,
    type WorkloadStorageSource,
} from './runtime-app.g03.rules'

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
    scopes: [
        'storage.read',
        'storage.write',
        'database.read',
        'database.write',
    ],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

function source(overrides: {
    metadata?: unknown
    releaseManifest?: unknown
    sourceConfig?: unknown
    serviceMetadata?: unknown
}): WorkloadStorageSource {
    return {
        deployment: {
            id: claims.deploymentId,
            organizationId: claims.organizationId,
            serviceId: claims.serviceId,
            environment: claims.environment,
            environmentId: claims.environmentId,
            releaseManifest: overrides.releaseManifest ?? null,
            metadata: overrides.metadata ?? null,
            sourceConfig: overrides.sourceConfig ?? null,
        },
        service: {
            id: claims.serviceId,
            organizationId: claims.organizationId,
            projectId: claims.projectId,
            metadata: overrides.serviceMetadata ?? null,
        },
    }
}

function databaseRow(
    overrides: Partial<WorkloadManagedDatabaseRow> = {}
): WorkloadManagedDatabaseRow {
    return {
        id: '66666666-6666-4666-8666-666666666666',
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

describe('G03 storage binding rules', () => {
    it('returns null when no deployment or service storage binding exists', () => {
        expect(resolveWorkloadStorageBinding(source({}), claims)).toBeNull()
    })

    it('resolves a persisted volume binding and the local default name', () => {
        const binding = resolveWorkloadStorageBinding(
            source({
                metadata: {
                    storageBinding: {
                        storageType: 'volume',
                        mountPath: '/data',
                    },
                },
            }),
            claims
        )
        expect(binding).toEqual({
            storageType: 'volume',
            mountPath: '/data',
            volumeName: 'deployer-storage-11111111-111-production',
            readOnly: false,
        })

        const explicit = resolveWorkloadStorageBinding(
            source({
                metadata: {
                    storageBinding: {
                        storageType: 'volume',
                        mountPath: '/data',
                        metadata: { volumeName: 'my-volume' },
                    },
                },
            }),
            claims
        )
        expect(explicit).toMatchObject({
            storageType: 'volume',
            volumeName: 'my-volume',
        })
    })

    it('resolves local/nfs config from service metadata and trigger source', () => {
        const nfs = resolveWorkloadStorageBinding(
            source({
                metadata: {
                    storageBinding: { storageType: 'nfs', mountPath: '/nfs' },
                },
                serviceMetadata: {
                    customData: {
                        storage: {
                            type: 'nfs',
                            nfs: {
                                server: 'nfs.local',
                                exportPath: '/exports/app',
                                readOnly: true,
                            },
                        },
                    },
                },
            }),
            claims
        )
        expect(nfs).toMatchObject({
            storageType: 'nfs',
            mountPath: '/nfs',
            readOnly: true,
            volumeName: 'deployer-storage-11111111-111-production',
        })

        const local = resolveWorkloadStorageBinding(
            source({
                releaseManifest: {
                    source: {
                        sourceType: 'upload',
                        customData: {
                            storage: {
                                type: 'local',
                                mountPath: '/workspace/data',
                                local: { rootPath: './storage/local' },
                            },
                        },
                    },
                },
            }),
            claims
        )
        expect(local).toEqual({
            storageType: 'local',
            mountPath: '/workspace/data',
            volumeName: 'deployer-storage-11111111-111-production',
            readOnly: false,
        })
    })

    it('merges s3 config and binding metadata without copying secrets', () => {
        const binding = resolveWorkloadStorageBinding(
            source({
                metadata: {
                    storageBinding: {
                        storageType: 's3',
                        mountPath: '/workspace/storage',
                        bucketId: '77777777-7777-4777-8777-777777777777',
                        prefix: '/tenant/app/',
                        forcePathStyle: true,
                        credentialAccessKeyId: 'AKIA-SECRET',
                    },
                },
                releaseManifest: {
                    source: {
                        sourceType: 'custom',
                        customData: {
                            storage: {
                                type: 's3',
                                s3: {
                                    bucket: 'tenant-bucket',
                                    region: 'eu-west-1',
                                    endpoint: 'https://objects.example.test',
                                    accessKeyId: 'AKIA-SECRET',
                                    secretAccessKey: 'super-secret',
                                },
                            },
                        },
                    },
                },
                serviceMetadata: {
                    customData: {
                        storage: {
                            type: 's3',
                            s3: { region: 'us-east-1', prefix: 'svc' },
                        },
                    },
                },
            }),
            claims
        )
        expect(binding).toEqual({
            storageType: 's3',
            mountPath: '/workspace/storage',
            bucketId: '77777777-7777-4777-8777-777777777777',
            bucketRef: 'tenant-bucket',
            bucketName: null,
            prefix: 'tenant/app',
            endpoint: 'https://objects.example.test',
            region: 'eu-west-1',
            forcePathStyle: true,
        })
        const serialized = JSON.stringify(binding)
        expect(serialized).not.toContain('AKIA-SECRET')
        expect(serialized).not.toContain('super-secret')
        expect(serialized).not.toContain('accessKeyId')
        expect(serialized).not.toContain('secretAccessKey')
    })

    it('supports raw deployment sourceConfig storage config', () => {
        const binding = resolveWorkloadStorageBinding(
            source({
                sourceConfig: {
                    sourceType: 'upload',
                    customData: {
                        storage: {
                            type: 'volume',
                            volume: { volumeName: 'v1' },
                        },
                    },
                },
            }),
            claims
        )
        expect(binding).toMatchObject({
            storageType: 'volume',
            volumeName: 'v1',
        })
    })
})

describe('G03 storage key/TTL/ref rules', () => {
    it.each([
        ['empty', '   '],
        ['leading slash', '/a.txt'],
        ['trailing slash', 'a/'],
        ['double slash', 'a//b'],
        ['dot segment', 'a/./b'],
        ['dotdot segment', 'a/../b'],
        ['backslash', 'a\\b'],
        ['control char', 'a\u0000b'],
        ['encoded traversal', 'a/%2e%2e/b'],
        ['too long', 'a'.repeat(1025)],
    ])('rejects %s keys', (_label, key) => {
        const result = validateStorageKey(key)
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.reason).toBe('invalid_storage_key')
    })

    it('accepts normal keys and joins the bucket prefix', () => {
        expect(validateStorageKey(' uploads/a.txt ')).toEqual({
            ok: true,
            key: 'uploads/a.txt',
        })
        expect(
            validateStorageKeyForPrefix('uploads/a.txt', '/tenant/app/')
        ).toEqual({
            ok: true,
            key: 'uploads/a.txt',
            effectiveKey: 'tenant/app/uploads/a.txt',
            prefix: 'tenant/app',
        })
        expect(validateStorageKeyForPrefix('uploads/a.txt', null)).toEqual({
            ok: true,
            key: 'uploads/a.txt',
            effectiveKey: 'uploads/a.txt',
            prefix: null,
        })
        expect(validateStorageKeyForPrefix('../other', 'tenant').ok).toBe(false)
    })

    it('bounds presign and credential TTLs', () => {
        expect(resolveStoragePresignTtl(undefined)).toEqual({
            ok: true,
            value: 300,
        })
        expect(resolveStoragePresignTtl(10).ok).toBe(true)
        expect(resolveStoragePresignTtl(3600).ok).toBe(true)
        expect(resolveStoragePresignTtl(9).ok).toBe(false)
        expect(resolveStoragePresignTtl(3601).ok).toBe(false)
        expect(resolveStorageCredentialTtl(undefined)).toEqual({
            ok: true,
            value: 900,
        })
        expect(resolveStorageCredentialTtl(900).ok).toBe(true)
        expect(resolveStorageCredentialTtl(899).ok).toBe(false)
        expect(resolveStorageCredentialTtl(3601).ok).toBe(false)
    })

    it('derives and binds the credential ref to its bucket id', () => {
        expect(storageCredentialRef('b1')).toBe('storage-bucket:b1')
        expect(validateCredentialRedeemRef('  storage-bucket:b1  ')).toEqual({
            ok: true,
            value: 'storage-bucket:b1',
        })
        expect(validateCredentialRedeemRef('').ok).toBe(false)
        expect(assertCredentialRefBound('storage-bucket:b1', 'b1').ok).toBe(
            true
        )
        expect(assertCredentialRefBound('storage-bucket:other', 'b1')).toEqual({
            ok: false,
            reason: 'ref_not_bound',
            message:
                'Storage credential reference is not bound to this workload',
        })
    })

    it('parses issuer expiry and falls back to now + ttl', () => {
        const now = new Date('2026-01-01T00:00:00.000Z')
        expect(parseIssuedExpiry('2026-01-01T00:15:00.000Z', now, 900)).toEqual(
            new Date('2026-01-01T00:15:00.000Z')
        )
        expect(parseIssuedExpiry(null, now, 900)).toEqual(
            new Date('2026-01-01T00:15:00.000Z')
        )
        expect(parseIssuedExpiry('not-a-date', now, 900)).toEqual(
            new Date('2026-01-01T00:15:00.000Z')
        )
        expect(parseIssuedExpiry('2025-01-01T00:00:00.000Z', now, 900)).toEqual(
            new Date('2026-01-01T00:15:00.000Z')
        )
    })
})

describe('G03 managed database and branch rules', () => {
    it('maps rows to safe bindings without password material', () => {
        const now = new Date('2026-01-01T00:00:00.000Z')
        const binding = toRuntimeDatabaseBinding(
            databaseRow({
                publicPort: 15432,
                publicPortExpiresAt: new Date('2026-01-01T01:00:00.000Z'),
            }),
            claims,
            now
        )
        expect(binding).toEqual({
            databaseId: '66666666-6666-4666-8666-666666666666',
            name: 'shop-db',
            engine: 'postgres',
            status: 'running',
            databaseName: 'shop',
            username: 'app',
            host: 'db-33333333-shop-db',
            port: 5432,
            publicPort: 15432,
            credentialRef:
                'managed-database:66666666-6666-4666-8666-666666666666',
            serviceId: claims.serviceId,
            projectId: claims.projectId,
        })
        expect(JSON.stringify(binding)).not.toContain('password')
        expect(
            resolvePublicPort(
                {
                    publicPort: 15432,
                    publicPortExpiresAt: new Date('2025-12-31T23:00:00.000Z'),
                },
                now
            )
        ).toBeNull()
        expect(databaseCredentialRef('x')).toBe('managed-database:x')
    })

    it('selects own rows, requires id for multiple and hides foreign ids', () => {
        const row = databaseRow()
        expect(selectWorkloadDatabase([], undefined)).toMatchObject({
            ok: false,
            code: 'not_found',
            reason: 'database_not_bound',
        })
        expect(
            selectWorkloadDatabase([], undefined, 'database_not_found')
        ).toMatchObject({
            ok: false,
            reason: 'database_not_found',
        })
        expect(selectWorkloadDatabase([row], undefined)).toEqual({
            ok: true,
            row,
        })
        expect(
            selectWorkloadDatabase(
                [row, databaseRow({ id: 'other' })],
                undefined
            )
        ).toMatchObject({
            ok: false,
            code: 'invalid_argument',
            reason: 'database_id_required',
        })
        expect(selectWorkloadDatabase([row], 'foreign-id')).toMatchObject({
            ok: false,
            code: 'not_found',
            reason: 'database_not_found',
        })
    })

    it('validates branch engine, PITR layout, TTL and quota', () => {
        expect(
            validateWorkloadBranchCreate({
                engine: 'redis',
                mode: 'live',
            })
        ).toMatchObject({ ok: false, reason: 'engine_unsupported' })
        expect(
            validateWorkloadBranchCreate({
                engine: 'postgres',
                mode: 'pitr',
            })
        ).toMatchObject({ ok: false, reason: 'branch_source_unsupported' })
        expect(
            validateWorkloadBranchCreate({
                engine: 'postgres',
                mode: 'live',
                ttlSeconds: 59,
            })
        ).toMatchObject({ ok: false, reason: 'ttl_out_of_bounds' })
        expect(
            validateWorkloadBranchCreate({
                engine: 'postgres',
                mode: 'live',
            })
        ).toEqual({ ok: true, ttlSeconds: 3600 })
        expect(workloadBranchQuotaExceeded(4)).toBe(false)
        expect(
            workloadBranchQuotaExceeded(
                RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD
            )
        ).toBe(true)
    })

    it('pins workload ownership, usability and metadata redaction', () => {
        const owner = workloadBranchOwner(claims)
        expect(owner).toBe(
            `workload:${claims.serviceId}:${claims.deploymentId}`
        )
        expect(branchOwnedByWorkload({ owner }, claims)).toBe(true)
        expect(branchOwnedByWorkload({ owner: 'workload:other' }, claims)).toBe(
            false
        )
        const now = new Date('2026-01-01T00:00:00.000Z')
        expect(
            isWorkloadBranchUsable({ status: 'ready', expiresAt: null }, now)
        ).toBe(true)
        expect(
            isWorkloadBranchUsable(
                {
                    status: 'ready',
                    expiresAt: new Date('2025-12-31T23:59:59.000Z'),
                },
                now
            )
        ).toBe(false)
        expect(
            isWorkloadBranchUsable(
                {
                    status: 'failed',
                    expiresAt: new Date('2026-01-02T00:00:00.000Z'),
                },
                now
            )
        ).toBe(false)
        expect(
            sanitizeBranchMetadata({
                owner,
                serviceId: 'svc',
                password: 'do-not-leak',
                sessionToken: 'do-not-leak',
                mode: 1,
                nested: { bad: true },
            })
        ).toEqual({ owner, serviceId: 'svc', mode: 1 })
        expect(
            isEngineUnsupportedReason('Redis has no per-user password rotation')
        ).toBe(true)
    })
})

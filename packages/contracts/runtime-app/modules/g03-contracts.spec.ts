import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import {
    RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD,
    RUNTIME_DATABASE_BRANCH_SUFFIX_MAX_LENGTH,
    RUNTIME_DATABASE_BRANCH_TTL_MAX_SECONDS,
    RUNTIME_DATABASE_BRANCH_TTL_MIN_SECONDS,
    RUNTIME_STORAGE_CREDENTIAL_DEFAULT_TTL_SECONDS,
    RUNTIME_STORAGE_CREDENTIAL_MAX_TTL_SECONDS,
    RUNTIME_STORAGE_CREDENTIAL_MIN_TTL_SECONDS,
    RUNTIME_STORAGE_PRESIGN_DEFAULT_SECONDS,
    RUNTIME_STORAGE_PRESIGN_MAX_SECONDS,
    RUNTIME_STORAGE_PRESIGN_MIN_SECONDS,
    RUNTIME_SCOPE_CATALOGUE,
    domainAppDatabaseBranchDeleteContract,
    domainAppDatabaseBranchesListContract,
    domainAppDatabaseBranchCreateContract,
    domainAppDatabaseConnectionHelperContract,
    domainAppDatabaseRotateContract,
    domainAppDatabasesListContract,
    domainAppSecretReadContract,
    domainAppSecretRotateContract,
    domainAppSecretsListContract,
    domainAppStorageCredentialRedeemContract,
    domainAppStoragePresignGetContract,
    domainAppStoragePresignPutContract,
    domainAppStorageVolumesContract,
    runtimeDatabaseBindingSchema,
    runtimeDatabaseBranchConnectionSchema,
    runtimeDatabaseBranchCreateInputSchema,
    runtimeDatabaseBranchDeleteParamsSchema,
    runtimeDatabaseBranchSchema,
    runtimeDatabaseBranchesListQuerySchema,
    runtimeDatabaseConnectionHelperSchema,
    runtimeDatabaseRotateInputSchema,
    runtimeDatabaseRotateSchema,
    runtimeDatabasesContract,
    runtimeDomainAppContract,
    runtimeProcedureForPath,
    runtimeProcedureFeature,
    runtimeProcedureRegistry,
    runtimeSecretReadInputSchema,
    runtimeSecretRotateInputSchema,
    runtimeSecretsContract,
    runtimeSecretsListQuerySchema,
    runtimeStorageContract,
    runtimeStorageCredentialRedeemInputSchema,
    runtimeStoragePresignInputSchema,
    runtimeStorageVolumesContract,
    runtimeStorageVolumesSchema,
} from '../index'

const NOW = '2026-01-01T00:00:00.000Z'
const UUID = '00000000-0000-4000-8000-000000000001'

describe('G03 storage schemas', () => {
    it('freezes presign and credential lease bounds', () => {
        expect(RUNTIME_STORAGE_PRESIGN_DEFAULT_SECONDS).toBe(300)
        expect(RUNTIME_STORAGE_PRESIGN_MIN_SECONDS).toBe(10)
        expect(RUNTIME_STORAGE_PRESIGN_MAX_SECONDS).toBe(3600)
        expect(RUNTIME_STORAGE_CREDENTIAL_DEFAULT_TTL_SECONDS).toBe(900)
        expect(RUNTIME_STORAGE_CREDENTIAL_MIN_TTL_SECONDS).toBe(900)
        expect(RUNTIME_STORAGE_CREDENTIAL_MAX_TTL_SECONDS).toBe(3600)
    })

    it('rejects caller bucketId and enforces presign TTL bounds', () => {
        expect(
            runtimeStoragePresignInputSchema.safeParse({
                key: 'uploads/a.txt',
                bucketId: 'someone-elses-bucket',
            }).success
        ).toBe(false)
        expect(
            runtimeStoragePresignInputSchema.parse({ key: 'a.txt' })
        ).toEqual({ key: 'a.txt', expiresSeconds: 300 })
        expect(
            runtimeStoragePresignInputSchema.safeParse({
                key: 'a.txt',
                expiresSeconds: 9,
            }).success
        ).toBe(false)
        expect(
            runtimeStoragePresignInputSchema.safeParse({
                key: 'a.txt',
                expiresSeconds: 3601,
            }).success
        ).toBe(false)
        expect(
            runtimeStoragePresignInputSchema.safeParse({
                key: 'a.txt',
                expiresSeconds: 10,
            }).success
        ).toBe(true)
        expect(
            runtimeStoragePresignInputSchema.safeParse({
                key: 'a.txt',
                expiresSeconds: 3600,
                contentType: 'text/plain',
            }).success
        ).toBe(true)
    })

    it('lets traversal-looking keys through schema validation', () => {
        for (const key of ['../secret', 'a/../../b', '/absolute']) {
            expect(
                runtimeStoragePresignInputSchema.safeParse({ key }).success
            ).toBe(true)
        }
    })

    it('validates credential redeem ref and TTL bounds', () => {
        expect(
            runtimeStorageCredentialRedeemInputSchema.parse({ ref: 'bucket-a' })
        ).toEqual({ ref: 'bucket-a', ttlSeconds: 900 })
        expect(
            runtimeStorageCredentialRedeemInputSchema.safeParse({
                ref: '  bucket-a  ',
                ttlSeconds: 3600,
            })
        ).toMatchObject({
            success: true,
            data: { ref: 'bucket-a', ttlSeconds: 3600 },
        })
        expect(
            runtimeStorageCredentialRedeemInputSchema.safeParse({ ref: '' })
                .success
        ).toBe(false)
        expect(
            runtimeStorageCredentialRedeemInputSchema.safeParse({
                ref: 'a',
                ttlSeconds: 899,
            }).success
        ).toBe(false)
        expect(
            runtimeStorageCredentialRedeemInputSchema.safeParse({
                ref: 'a',
                ttlSeconds: 3601,
            }).success
        ).toBe(false)
        expect(
            runtimeStorageCredentialRedeemInputSchema.safeParse({
                ref: 'a',
                bucketId: 'extra',
            }).success
        ).toBe(false)
    })

    it('accepts volumes with object store metadata and never keys', () => {
        expect(
            runtimeStorageVolumesSchema.safeParse({
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environment: 'production',
                storageType: 's3',
                volumes: [],
                objectStore: {
                    bucketId: 'bkt_1',
                    bucketName: 'bucket',
                    endpoint: 'https://s3.example.test',
                    region: 'us-east-1',
                    prefix: null,
                    forcePathStyle: true,
                },
                generatedAt: NOW,
            }).success
        ).toBe(true)
        expect(runtimeStorageVolumesContract).toBeDefined()
        expect(runtimeSecretsContract).toBeDefined()
    })
})

describe('G03 database schemas', () => {
    it('freezes branch bounds', () => {
        expect(RUNTIME_DATABASE_BRANCH_TTL_MIN_SECONDS).toBe(60)
        expect(RUNTIME_DATABASE_BRANCH_TTL_MAX_SECONDS).toBe(30 * 24 * 3600)
        expect(RUNTIME_DATABASE_BRANCH_QUOTA_PER_WORKLOAD).toBe(5)
        expect(RUNTIME_DATABASE_BRANCH_SUFFIX_MAX_LENGTH).toBe(40)
    })

    it('validates branch create TTL bounds and strict keys', () => {
        expect(
            runtimeDatabaseBranchCreateInputSchema.parse({ name: 'feature-a' })
        ).toEqual({ name: 'feature-a', mode: 'live' })
        expect(
            runtimeDatabaseBranchCreateInputSchema.safeParse({
                name: 'a',
                ttlSeconds: 60,
            }).success
        ).toBe(true)
        expect(
            runtimeDatabaseBranchCreateInputSchema.safeParse({
                name: 'a',
                ttlSeconds: RUNTIME_DATABASE_BRANCH_TTL_MAX_SECONDS,
            }).success
        ).toBe(true)
        expect(
            runtimeDatabaseBranchCreateInputSchema.safeParse({
                name: 'a',
                ttlSeconds: 59,
            }).success
        ).toBe(false)
        expect(
            runtimeDatabaseBranchCreateInputSchema.safeParse({
                name: 'a',
                ttlSeconds: RUNTIME_DATABASE_BRANCH_TTL_MAX_SECONDS + 1,
            }).success
        ).toBe(false)
        expect(
            runtimeDatabaseBranchCreateInputSchema.safeParse({
                name: 'x'.repeat(RUNTIME_DATABASE_BRANCH_SUFFIX_MAX_LENGTH + 1),
            }).success
        ).toBe(false)
        expect(
            runtimeDatabaseBranchCreateInputSchema.safeParse({
                name: 'a',
                password: 'nope',
            }).success
        ).toBe(false)
    })

    it('defaults and coerces the branch list query', () => {
        expect(runtimeDatabaseBranchesListQuerySchema.parse({})).toEqual({
            limit: 50,
        })
        expect(
            runtimeDatabaseBranchesListQuerySchema.parse({ limit: '25' })
        ).toMatchObject({ limit: 25 })
        expect(
            runtimeDatabaseBranchesListQuerySchema.safeParse({ limit: '101' })
                .success
        ).toBe(false)
    })

    it('validates delete params and rotate input', () => {
        expect(
            runtimeDatabaseBranchDeleteParamsSchema.safeParse({
                branchId: UUID,
            }).success
        ).toBe(true)
        expect(
            runtimeDatabaseBranchDeleteParamsSchema.safeParse({
                branchId: 'nope',
            }).success
        ).toBe(false)
        expect(
            runtimeDatabaseRotateInputSchema.safeParse({ databaseId: UUID })
                .success
        ).toBe(true)
        expect(
            runtimeDatabaseRotateInputSchema.safeParse({ password: 'x' })
                .success
        ).toBe(false)
    })

    it('never exposes password or url fields in database response shapes', () => {
        const forbidden = ['password', 'connectionString', 'url', 'urlTemplate']
        const keys = (shape: Record<string, unknown>) => Object.keys(shape)
        expect(
            keys(runtimeDatabaseBindingSchema.shape).filter((key) =>
                forbidden.includes(key)
            )
        ).toEqual([])
        expect(keys(runtimeDatabaseRotateSchema.shape)).not.toContain(
            'password'
        )
        expect(keys(runtimeDatabaseBranchSchema.shape)).not.toContain(
            'password'
        )
        expect(keys(runtimeDatabaseBranchSchema.shape)).not.toContain('url')
        expect(keys(runtimeDatabaseBranchConnectionSchema.shape)).not.toContain(
            'password'
        )
        expect(keys(runtimeDatabaseConnectionHelperSchema.shape)).not.toContain(
            'password'
        )
        expect(
            Object.keys(
                runtimeDatabaseConnectionHelperSchema.shape.helper.shape
            )
        ).not.toContain('password')
        expect(
            Object.keys(
                runtimeDatabaseConnectionHelperSchema.shape.helper.shape
            )
        ).not.toContain('url')
    })
})

describe('G03 secret schemas', () => {
    it('accepts ref or refs and rejects step-up input fields', () => {
        expect(
            runtimeSecretReadInputSchema.safeParse({ ref: '  DATABASE_URL ' })
        ).toMatchObject({ success: true, data: { ref: 'DATABASE_URL' } })
        expect(
            runtimeSecretReadInputSchema.safeParse({ refs: ['A', 'B'] }).success
        ).toBe(true)
        expect(
            runtimeSecretReadInputSchema.safeParse({ refs: [] }).success
        ).toBe(false)
        expect(
            runtimeSecretReadInputSchema.safeParse({
                ref: 'A',
                stepUpProof: 'proof',
            }).success
        ).toBe(false)
    })

    it('validates rotate input, strictness and list query coercion', () => {
        expect(
            runtimeSecretRotateInputSchema.parse({ ref: '  API_KEY  ' })
        ).toEqual({ ref: 'API_KEY' })
        expect(
            runtimeSecretRotateInputSchema.safeParse({ ref: 'x', extra: 1 })
                .success
        ).toBe(false)
        expect(
            runtimeSecretReadInputSchema.safeParse({ ref: 'x'.repeat(301) })
                .success
        ).toBe(false)
        expect(
            runtimeSecretsListQuerySchema.parse({ includeValues: 'true' })
        ).toMatchObject({ includeValues: true })
    })
})

describe('G03 procedure registry', () => {
    const expected = [
        [
            'storage.volumes',
            'GET',
            '/v1/storage/volumes',
            'storage',
            'storage.read',
            false,
        ],
        [
            'storage.presignGet',
            'POST',
            '/v1/storage/presign/get',
            'storage',
            'storage.read',
            true,
        ],
        [
            'storage.presignPut',
            'POST',
            '/v1/storage/presign/put',
            'storage',
            'storage.write',
            true,
        ],
        [
            'storage.credentialRedeem',
            'POST',
            '/v1/storage/credentials/redeem',
            'storage',
            'storage.write',
            true,
        ],
        [
            'databases.list',
            'GET',
            '/v1/databases',
            'database',
            'database.read',
            false,
        ],
        [
            'databases.connectionHelper',
            'GET',
            '/v1/databases/connection-helper',
            'database',
            'database.read',
            false,
        ],
        [
            'databases.rotateCredentials',
            'POST',
            '/v1/databases/rotate-credentials',
            'database',
            'database.write',
            true,
        ],
        [
            'databases.branches.list',
            'GET',
            '/v1/databases/branches',
            'database',
            'database.read',
            false,
        ],
        [
            'databases.branches.create',
            'POST',
            '/v1/databases/branches',
            'database',
            'database.write',
            true,
        ],
        [
            'databases.branches.delete',
            'DELETE',
            '/v1/databases/branches/{branchId}',
            'database',
            'database.write',
            true,
        ],
        [
            'secrets.list',
            'GET',
            '/v1/secrets',
            'secrets',
            'secrets.metadata',
            false,
        ],
        [
            'secrets.read',
            'POST',
            '/v1/secrets/read',
            'secrets',
            'secrets.read',
            true,
        ],
        [
            'secrets.rotate',
            'POST',
            '/v1/secrets/rotate',
            'secrets',
            'secrets.rotate',
            true,
        ],
    ] as const

    it('registers the storage, database and secret procedures', () => {
        for (const [id, method, path, feature, scope, mutation] of expected) {
            const entry = runtimeProcedureRegistry.find(
                (candidate) => candidate.id === id
            )
            expect(entry, id).toBeDefined()
            expect(entry).toMatchObject({
                id,
                action: id,
                method,
                path,
                feature,
                scope,
                servedBy: 'runtime',
                ...(mutation ? { mutation: true } : {}),
            })
            expect(runtimeProcedureForPath(path, method)?.id).toBe(id)
        }
        for (const scope of [
            'storage.read',
            'storage.write',
            'database.read',
            'database.write',
            'secrets.metadata',
            'secrets.read',
            'secrets.write',
            'secrets.rotate',
        ]) {
            expect(RUNTIME_SCOPE_CATALOGUE).toContain(scope)
        }
    })

    it('resolves duplicate branch path by method and prefix fallback feature', () => {
        expect(
            runtimeProcedureForPath('/v1/databases/branches', 'GET')?.id
        ).toBe('databases.branches.list')
        expect(
            runtimeProcedureForPath('/v1/databases/branches', 'POST')?.id
        ).toBe('databases.branches.create')
        expect(
            runtimeProcedureForPath(
                '/v1/databases/branches/00000000-0000-4000-8000-000000000001',
                'DELETE'
            )?.id
        ).toBe('databases.branches.delete')
        expect(runtimeProcedureFeature('/v1/storage/anything')).toBe('storage')
        expect(runtimeProcedureFeature('/v1/databases/anything')).toBe(
            'database'
        )
        expect(runtimeProcedureFeature('/v1/secrets/anything')).toBe('secrets')
    })
})

describe('G03 domain contracts and OpenAPI', () => {
    it('exposes all new domain contract keys', () => {
        expect(Object.keys(runtimeDomainAppContract)).toEqual(
            expect.arrayContaining([
                'storageVolumes',
                'storagePresignGet',
                'storagePresignPut',
                'storageCredentialRedeem',
                'databases',
                'databaseConnectionHelper',
                'databaseRotateCredentials',
                'databaseBranchesList',
                'databaseBranchCreate',
                'databaseBranchDelete',
                'secrets',
                'secretRead',
                'secretRotate',
            ])
        )
        expect(domainAppStorageVolumesContract).toBeDefined()
        expect(domainAppStoragePresignGetContract).toBeDefined()
        expect(domainAppStoragePresignPutContract).toBeDefined()
        expect(domainAppStorageCredentialRedeemContract).toBeDefined()
        expect(domainAppDatabasesListContract).toBeDefined()
        expect(domainAppDatabaseConnectionHelperContract).toBeDefined()
        expect(domainAppDatabaseRotateContract).toBeDefined()
        expect(domainAppDatabaseBranchesListContract).toBeDefined()
        expect(domainAppDatabaseBranchCreateContract).toBeDefined()
        expect(domainAppDatabaseBranchDeleteContract).toBeDefined()
        expect(domainAppSecretsListContract).toBeDefined()
        expect(domainAppSecretReadContract).toBeDefined()
        expect(domainAppSecretRotateContract).toBeDefined()
        expect(runtimeDatabasesContract).toBeDefined()
    })

    const generator = new OpenAPIGenerator({
        converters: [new ZodToJsonSchemaConverter()],
    })
    const base = {
        base: { info: { title: 'Deployer runtime', version: '1' } },
    }

    it('generates runtime paths including duplicate GET/POST and DELETE params', async () => {
        const runtimeOpenApi = (await generator.generate(
            oc.router({
                storage: runtimeStorageContract,
                databases: runtimeDatabasesContract,
                secrets: runtimeSecretsContract,
            }),
            base
        )) as unknown as Record<string, any>

        for (const path of [
            '/v1/storage/volumes',
            '/v1/storage/presign/get',
            '/v1/storage/presign/put',
            '/v1/storage/credentials/redeem',
            '/v1/databases',
            '/v1/databases/connection-helper',
            '/v1/databases/rotate-credentials',
            '/v1/databases/branches',
            '/v1/databases/branches/{branchId}',
            '/v1/secrets',
            '/v1/secrets/read',
            '/v1/secrets/rotate',
        ]) {
            expect(runtimeOpenApi.paths?.[path], path).toBeDefined()
        }
        expect(
            runtimeOpenApi.paths?.['/v1/databases/branches']?.get
        ).toBeDefined()
        expect(
            runtimeOpenApi.paths?.['/v1/databases/branches']?.post
        ).toBeDefined()
        expect(
            runtimeOpenApi.paths?.['/v1/databases/branches/{branchId}']?.delete
        ).toBeDefined()
    })

    it('generates domain paths including DELETE branch route and duplicate path', async () => {
        const domainOpenApi = (await generator.generate(
            oc.router({ runtime: runtimeDomainAppContract }),
            base
        )) as unknown as Record<string, any>

        for (const path of [
            '/app/v1/runtime/storage/volumes',
            '/app/v1/runtime/storage/presign/get',
            '/app/v1/runtime/storage/presign/put',
            '/app/v1/runtime/storage/credentials/redeem',
            '/app/v1/runtime/databases',
            '/app/v1/runtime/databases/connection-helper',
            '/app/v1/runtime/databases/rotate-credentials',
            '/app/v1/runtime/databases/branches',
            '/app/v1/runtime/databases/branches/{branchId}',
            '/app/v1/runtime/secrets',
            '/app/v1/runtime/secrets/read',
            '/app/v1/runtime/secrets/rotate',
        ]) {
            expect(domainOpenApi.paths?.[path], path).toBeDefined()
        }
        expect(
            domainOpenApi.paths?.['/app/v1/runtime/databases/branches']?.get
        ).toBeDefined()
        expect(
            domainOpenApi.paths?.['/app/v1/runtime/databases/branches']?.post
        ).toBeDefined()
        const deleteOp =
            domainOpenApi.paths?.[
                '/app/v1/runtime/databases/branches/{branchId}'
            ]?.delete
        expect(deleteOp).toBeDefined()
        expect(
            (deleteOp.parameters as { name: string; in: string }[]).some(
                (parameter) =>
                    parameter.name === 'branchId' && parameter.in === 'path'
            )
        ).toBe(true)
    })
})

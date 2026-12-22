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

import { BucketCredentialIssuerPort } from '../deployment/storage/buckets/bucket-credential-issuer.port'
import { ObjectStorageConfigPort } from '../deployment/storage/buckets/object-storage-config.port'
import { StorageBucketService } from '../deployment/storage/buckets/storage-bucket.service'

import {
    RuntimeAppG03Repository,
    type RuntimeAppG03RepositoryShape,
} from './runtime-app.g03.repository'
import { RuntimeAppStorageController } from './runtime-app.storage.controller'
import { RuntimeAppStorageService } from './runtime-app.storage.service'

import type { WorkloadStorageSource } from './runtime-app.g03.rules'

const SECRET = 'test-platform-secret'
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
const BUCKET_ID = '77777777-7777-4777-8777-777777777777'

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
    scopes: ['storage.read', 'storage.write'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

function source(
    overrides: Partial<WorkloadStorageSource['deployment']> = {}
): WorkloadStorageSource {
    return {
        deployment: {
            id: baseInput.deploymentId,
            organizationId: baseInput.organizationId,
            serviceId: baseInput.serviceId,
            environment: baseInput.environment,
            environmentId: baseInput.environmentId,
            releaseManifest: {
                source: {
                    sourceType: 'custom',
                    customData: {
                        storage: {
                            type: 's3',
                            s3: { bucket: 'app-bucket' },
                        },
                    },
                },
            },
            metadata: {
                storageBinding: {
                    storageType: 's3',
                    mountPath: '/workspace/storage',
                },
            },
            sourceConfig: null,
            ...overrides,
        },
        service: {
            id: baseInput.serviceId,
            organizationId: baseInput.organizationId,
            projectId: baseInput.projectId,
            metadata: null,
        },
    }
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

function makeContext(options: {
    token?: string
    secrets?: readonly string[]
    source?: WorkloadStorageSource | null
    countAllowed?: number
    configAvailable?: boolean
    issuerOk?: boolean
    recordAuditFails?: boolean
    buckets?: {
        presignGet: ReturnType<typeof vi.fn>
        presignPut: ReturnType<typeof vi.fn>
    }
}) {
    const audits: unknown[] = []
    const repository: RuntimeAppG03RepositoryShape = {
        workloadStorageSource: async () =>
            {
            await Promise.resolve();
            return options.source === undefined ? source() : options.source
        },
        findProjectBucket: async (input) =>
            {
            await Promise.resolve();
            return input.projectId === baseInput.projectId &&
            input.bucketRef === 'app-bucket'
                ? {
                      id: BUCKET_ID,
                      projectId: baseInput.projectId,
                      name: 'app-bucket',
                      bucketName: 'app-bucket-store',
                      endpoint: 'http://minio:9000',
                      region: 'us-east-1',
                      prefix: 'tenant',
                      forcePathStyle: true,
                      status: 'ready',
                  }
                : null
        },
        countAllowedPresigns: async () => {
            await Promise.resolve();
            return options.countAllowed ?? 0
        },
        recordAudit: async (event) => {
            await Promise.resolve();
            if (options.recordAuditFails === true) throw new Error('audit down')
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
            return { id: BUCKET_ID }
        },
        managedDatabasesForWorkload: async () => {
            await Promise.resolve();
            return []
        },
    }
    const buckets = options.buckets ?? {
        presignGet: vi.fn(() =>
            Effect.succeed({
                url: 'https://objects.example.test/bucket/key?sig=1',
                method: 'GET' as const,
                expiresAt: new Date().toISOString(),
                headers: {},
            })
        ),
        presignPut: vi.fn(() =>
            Effect.succeed({
                url: 'https://objects.example.test/bucket/key?sig=2',
                method: 'PUT' as const,
                expiresAt: new Date().toISOString(),
                headers: {},
            })
        ),
    }
    const issuer = {
        issueBucketCredentials: vi.fn(async () =>
            {
            await Promise.resolve();
            return options.issuerOk === false
                ? {
                      ok: false as const,
                      unsupported: true as const,
                      reason: 'External S3 credentials are operator-managed',
                  }
                : {
                      ok: true as const,
                      policy: '{}',
                      credentials: {
                          accessKeyId: 'TEMP-ACCESS',
                          secretAccessKey: 'TEMP-SECRET',
                          sessionToken: 'TEMP-SESSION',
                          expiresAt: new Date(
                              Date.now() + 900_000
                          ).toISOString(),
                      },
                  }
        }
        ),
        revokeBucketCredentials: vi.fn(async () => {
            await Promise.resolve();
            return {
            ok: true,
            unsupported: false,
            reason: '',
        }
        }),
    }
    const headers = new Headers()
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    const secrets = options.secrets ?? [SECRET]
    const context = {
        request: new Request(
            'http://svc-runtime.test/app/v1/runtime/storage/volumes',
            {
                headers,
            }
        ),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(secrets[0] ?? null),
                    accepted: () => Effect.succeed(secrets),
                }),
                Context.add(RuntimeAppG03Repository, repository),
                Context.add(
                    RuntimeAppStorageService,
                    new RuntimeAppStorageService.live({
                        now: () => new Date('2026-01-05T00:00:00.000Z'),
                    })
                ),
                Context.add(StorageBucketService, buckets as never),
                Context.add(ObjectStorageConfigPort, {
                    backend: 'minio',
                    endpoint: 'http://minio:9000',
                    publicEndpoint: 'https://objects.example.test',
                    region: 'us-east-1',
                    forcePathStyle: true,
                    accessKeyId: 'root',
                    secretAccessKey: 'root-secret',
                    available: options.configAvailable ?? true,
                    reason:
                        options.configAvailable === false
                            ? 'OBJECT_STORAGE_ENDPOINT is required'
                            : null,
                } as never),
                Context.add(BucketCredentialIssuerPort, issuer as never)
            )
        ),
    }
    return { context, audits, buckets, issuer, repository }
}

const controller = new RuntimeAppStorageController()

describe('RuntimeAppStorageController', () => {
    it('serves volumes with storage.read and enforces auth scopes', async () => {
        const { context } = makeContext({ token: token() })
        const volumes = await callProcedure<unknown>(
            controller.storageVolumes(),
            {},
            context
        )
        expect(volumes).toMatchObject({
            serviceId: baseInput.serviceId,
            deploymentId: baseInput.deploymentId,
            storageType: 's3',
            objectStore: {
                bucketId: BUCKET_ID,
                bucketName: 'app-bucket-store',
                prefix: 'tenant',
            },
        })

        await expect(
            callProcedure(
                controller.storageVolumes(),
                {},
                makeContext({}).context
            )
        ).rejects.toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                details: { reason: 'WORKLOAD_ASSERTION_MISSING' },
            },
        })

        const missingScope = await callProcedure(
            controller.storageVolumes(),
            {},
            makeContext({
                token: token({ scopes: ['storage.write'] }),
            }).context
        ).catch((error: unknown) => error)
        expect(missingScope).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                code: 'PERMISSION_DENIED',
                details: { reason: 'scope_missing' },
            },
        })
        expect(JSON.stringify(missingScope)).toContain('storage.read')
    })

    it('enforces storage.write on presign PUT and credential redeem', async () => {
        const readOnly = makeContext({
            token: token({ scopes: ['storage.read'] }),
        })
        await expect(
            callProcedure(
                controller.storagePresignPut(),
                { key: 'a.txt' },
                readOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { details: { reason: 'scope_missing' } },
        })
        await expect(
            callProcedure(
                controller.storageCredentialRedeem(),
                { ref: `storage-bucket:${BUCKET_ID}` },
                readOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { details: { reason: 'scope_missing' } },
        })

        const full = makeContext({ token: token() })
        const put = await callProcedure<unknown>(
            controller.storagePresignPut(),
            { key: 'a.txt', expiresSeconds: 60, contentType: 'text/plain' },
            full.context
        )
        expect(put).toMatchObject({
            method: 'PUT',
            key: 'a.txt',
            ttlSeconds: 60,
        })
        const redeem = await callProcedure<unknown>(
            controller.storageCredentialRedeem(),
            { ref: `storage-bucket:${BUCKET_ID}` },
            full.context
        )
        expect(redeem).toMatchObject({
            status: 'active',
            bucketId: BUCKET_ID,
            credentials: {
                accessKeyId: 'TEMP-ACCESS',
                secretAccessKey: 'TEMP-SECRET',
                sessionToken: 'TEMP-SESSION',
            },
        })
    })

    it('rejects unknown body fields such as caller-supplied bucketId', async () => {
        const { context } = makeContext({ token: token() })
        await expect(
            callProcedure(
                controller.storagePresignGet(),
                { key: 'a.txt', bucketId: BUCKET_ID },
                context
            )
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    })

    it('maps typed service errors with canonical payload, requestId and traceparent', async () => {
        const traversal = makeContext({ token: token() })
        await expect(
            callProcedure(
                controller.storagePresignGet(),
                { key: '../escape' },
                traversal.context
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                reason: 'invalid_storage_key',
                requestId: 'req_1',
                details: {
                    reason: 'invalid_storage_key',
                    traceparent: TRACEPARENT,
                },
            },
        })

        const unconfigured = makeContext({
            token: token(),
            configAvailable: false,
        })
        await expect(
            callProcedure(
                controller.storagePresignGet(),
                { key: 'a.txt' },
                unconfigured.context
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                code: 'UNAVAILABLE',
                reason: 'not_configured',
                requestId: 'req_1',
                details: { reason: 'not_configured', traceparent: TRACEPARENT },
            },
        })

        const quota = makeContext({ token: token(), countAllowed: 120 })
        await expect(
            callProcedure(
                controller.storagePresignGet(),
                { key: 'a.txt' },
                quota.context
            )
        ).rejects.toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            data: {
                statusCode: 429,
                code: 'RESOURCE_EXHAUSTED',
                reason: 'quota_exceeded',
                details: { reason: 'quota_exceeded', traceparent: TRACEPARENT },
            },
        })

        const missingBinding = makeContext({
            token: token(),
            source: source({ metadata: null, releaseManifest: null }),
        })
        await expect(
            callProcedure(
                controller.storagePresignGet(),
                { key: 'a.txt' },
                missingBinding.context
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                code: 'FAILED_PRECONDITION',
                reason: 'storage_binding_missing',
                details: {
                    reason: 'storage_binding_missing',
                    traceparent: TRACEPARENT,
                },
            },
        })

        const wrongRef = makeContext({ token: token() })
        await expect(
            callProcedure(
                controller.storageCredentialRedeem(),
                { ref: 'storage-bucket:other' },
                wrongRef.context
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                code: 'NOT_FOUND',
                reason: 'ref_not_bound',
                requestId: 'req_1',
                details: { reason: 'ref_not_bound', traceparent: TRACEPARENT },
            },
        })

        const foreign = makeContext({
            token: token(),
            source: {
                ...source(),
                service: {
                    id: baseInput.serviceId,
                    organizationId: baseInput.organizationId,
                    projectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    metadata: null,
                },
            },
        })
        await expect(
            callProcedure(controller.storageVolumes(), {}, foreign.context)
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                code: 'PERMISSION_DENIED',
                reason: 'workload_scope_mismatch',
                details: {
                    reason: 'workload_scope_mismatch',
                    traceparent: TRACEPARENT,
                },
            },
        })

        const unsupported = makeContext({ token: token(), issuerOk: false })
        await expect(
            callProcedure(
                controller.storageCredentialRedeem(),
                { ref: `storage-bucket:${BUCKET_ID}` },
                unsupported.context
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'not_configured',
            },
        })
    })
})

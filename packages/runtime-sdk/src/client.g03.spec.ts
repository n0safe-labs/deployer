import { afterEach, describe, expect, it } from 'vitest'

import { RuntimeClient } from './client'
import { RuntimeHttpError, RuntimeProtocolError } from './errors'
import { FakeRuntimeAgent } from './testing/fake-agent'

const TOKEN = 'tok_app_full'
const DATABASE_ID = '00000000-0000-4000-8000-0000000000d1'
const BRANCH_SEED_ID = '00000000-0000-4000-8000-0000000000b1'

const agents: FakeRuntimeAgent[] = []
const clients: RuntimeClient[] = []

afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()))
    clients.length = 0
    await Promise.all(agents.map((agent) => agent.close()))
    agents.length = 0
})

async function startAgent(
    options: Parameters<typeof FakeRuntimeAgent.start>[0] = {}
): Promise<FakeRuntimeAgent> {
    const agent = await FakeRuntimeAgent.start(options)
    agents.push(agent)
    return agent
}

function makeClient(
    agent: FakeRuntimeAgent,
    options: Partial<ConstructorParameters<typeof RuntimeClient>[0]> = {}
): RuntimeClient {
    const client = new RuntimeClient({
        socketPath: agent.socketPath,
        token: TOKEN,
        ...options,
    })
    clients.push(client)
    return client
}

describe('G03 runtime SDK surface', () => {
    it('reads storage volumes, presigns objects and redeems bound credentials', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const volumes = await client.storage.volumes()
        expect(volumes).toMatchObject({
            serviceId: 'svc_conformance',
            deploymentId: 'dep_conformance',
            environment: 'test',
            storageType: 's3',
            objectStore: {
                bucketId: 'bkt_conformance',
                bucketName: 'conformance-bucket',
                endpoint: 'https://s3.example.test',
                region: 'us-east-1',
            },
        })
        expect(volumes.volumes.map((volume) => volume.name)).toEqual([
            'data',
            'cache',
        ])
        expect(volumes.volumes[1]?.freeSpace).toEqual({
            status: 'unknown',
            bytes: null,
            reason: 'statvfs_unavailable',
        })

        const presignGet = await client.storage.presignGet(
            { key: 'uploads/a.txt', expiresSeconds: 120 },
            { idempotencyKey: 'idem-storage-get' }
        )
        expect(presignGet).toMatchObject({
            url: 'https://objects.example.test/bucket/uploads/a.txt?X-Amz-Expires=120',
            method: 'GET',
            key: 'uploads/a.txt',
            ttlSeconds: 120,
        })
        const presignPut = await client.storage.presignPut(
            { key: 'uploads/b.txt', expiresSeconds: 300 },
            { idempotencyKey: 'idem-storage-put' }
        )
        expect(presignPut).toMatchObject({
            method: 'PUT',
            key: 'uploads/b.txt',
            ttlSeconds: 300,
        })

        const redeemed = await client.storage.redeemCredential(
            { ref: 'storage-bucket:bkt_conformance', ttlSeconds: 900 },
            { idempotencyKey: 'idem-storage-redeem' }
        )
        expect(redeemed).toMatchObject({
            leaseId: '00000000-0000-4000-8000-0000000000e1',
            ref: 'storage-bucket:bkt_conformance',
            status: 'active',
            bucketId: 'bkt_conformance',
            credentials: {
                accessKeyId: 'AKIACONFORMANCE',
                secretAccessKey: 'conformance-secret-key',
                sessionToken: 'conformance-session-token',
            },
        })

        const putRequest = agent.requests
            .filter((request) => request.url === '/api/v1/storage/presign/put')
            .at(-1)
        expect(putRequest?.method).toBe('POST')
        expect(putRequest?.headers['idempotency-key']).toBe('idem-storage-put')
        const redeemRequest = agent.requests
            .filter(
                (request) =>
                    request.url === '/api/v1/storage/credentials/redeem'
            )
            .at(-1)
        expect(redeemRequest?.headers['idempotency-key']).toBe(
            'idem-storage-redeem'
        )

        const wrongRef = await client.storage
            .redeemCredential({ ref: 'storage-bucket:other' })
            .catch((reason: unknown) => reason)
        expect(wrongRef).toBeInstanceOf(RuntimeHttpError)
        if (wrongRef instanceof RuntimeHttpError) {
            expect(wrongRef.status).toBe(404)
            expect(wrongRef.code).toBe('NOT_FOUND')
        }
    })

    it('lists databases, resolves helper, rotates credentials and manages branches', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const databases = await client.databases.list()
        expect(databases.databases).toHaveLength(1)
        expect(databases.databases[0]).toMatchObject({
            databaseId: DATABASE_ID,
            name: 'primary',
            engine: 'postgres',
            host: 'postgres.internal',
            port: 5432,
        })

        const helper = await client.databases.connectionHelper({
            databaseId: DATABASE_ID,
        })
        expect(helper).toMatchObject({
            databaseId: DATABASE_ID,
            engine: 'postgres',
            source: 'managed_database_binding',
            helper: {
                host: 'postgres.internal',
                port: 5432,
                database: 'app',
                username: 'app_user',
            },
        })
        expect(helper.helper).not.toHaveProperty('password')
        const helperRequest = agent.requests
            .filter((request) =>
                request.url.startsWith('/api/v1/databases/connection-helper?')
            )
            .at(-1)
        expect(helperRequest?.url).toContain(`databaseId=${DATABASE_ID}`)

        const rotated = await client.databases.rotateCredentials(
            { databaseId: DATABASE_ID },
            { idempotencyKey: 'idem-db-rotate' }
        )
        expect(rotated).toMatchObject({
            databaseId: DATABASE_ID,
            engine: 'postgres',
            rotated: true,
            operationId: 'op_rotate_conformance_1',
        })
        const rotateRequest = agent.requests
            .filter(
                (request) =>
                    request.url === '/api/v1/databases/rotate-credentials'
            )
            .at(-1)
        expect(rotateRequest?.headers['idempotency-key']).toBe('idem-db-rotate')

        const initial = await client.databases.branches.list({
            sourceDatabaseId: DATABASE_ID,
        })
        expect(initial.sourceDatabaseId).toBe(DATABASE_ID)
        expect(initial.branches.map((branch) => branch.id)).toEqual([
            BRANCH_SEED_ID,
        ])

        const created = await client.databases.branches.create(
            { name: 'feature-a', mode: 'live', ttlSeconds: 3600 },
            { idempotencyKey: 'idem-branch-create' }
        )
        expect(created).toMatchObject({
            id: '00000000-0000-4000-8000-0000000000b2',
            sourceDatabaseId: DATABASE_ID,
            name: 'feature-a',
            databaseName: 'app_feature_a',
            status: 'ready',
            usable: true,
        })
        const createRequest = agent.requests
            .filter(
                (request) =>
                    request.url === '/api/v1/databases/branches' &&
                    request.method === 'POST'
            )
            .at(-1)
        expect(createRequest?.headers['idempotency-key']).toBe(
            'idem-branch-create'
        )

        const listed = await client.databases.branches.list()
        expect(listed.branches.map((branch) => branch.id)).toEqual([
            BRANCH_SEED_ID,
            created.id,
        ])

        const removed = await client.databases.branches.remove(created.id, {
            idempotencyKey: 'idem-branch-delete',
        })
        expect(removed).toEqual({
            deleted: true,
            branchId: created.id,
            message: `Database branch ${created.id} deleted`,
        })
        const deleteRequest = agent.requests
            .filter(
                (request) =>
                    request.method === 'DELETE' &&
                    request.url.includes('/api/v1/databases/branches/')
            )
            .at(-1)
        expect(deleteRequest?.headers['idempotency-key']).toBe(
            'idem-branch-delete'
        )

        const afterDelete = await client.databases.branches.list()
        expect(afterDelete.branches.map((branch) => branch.id)).toEqual([
            BRANCH_SEED_ID,
        ])

        const missing = await client.databases.branches
            .remove('00000000-0000-4000-8000-0000000000ff')
            .catch((reason: unknown) => reason)
        expect(missing).toBeInstanceOf(RuntimeHttpError)
        if (missing instanceof RuntimeHttpError) {
            expect(missing.status).toBe(404)
            expect(missing.code).toBe('NOT_FOUND')
        }
    })

    it('lists secret metadata, reveals single secrets and rotates them', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const list = await client.secrets.list()
        expect(list.secrets.map((secret) => secret.ref)).toEqual([
            'environment:DATABASE_URL',
            'secret:API_KEY',
            'platform-secret:BILLING_KEY',
        ])
        expect(list.secrets.some((secret) => 'value' in secret)).toBe(false)

        const read = await client.secrets.read(
            { ref: 'secret:API_KEY' },
            { idempotencyKey: 'idem-secret-read' }
        )
        expect(read).toMatchObject({
            ref: 'secret:API_KEY',
            kind: 'secret_reference',
            value: 'fixture-secret-value',
            lease: {
                action: 'read',
                status: 'active',
            },
        })
        const readRequest = agent.requests
            .filter((request) => request.url === '/api/v1/secrets/read')
            .at(-1)
        expect(readRequest?.headers['idempotency-key']).toBe('idem-secret-read')

        const rotated = await client.secrets.rotate(
            { ref: 'secret:API_KEY' },
            { idempotencyKey: 'idem-secret-rotate' }
        )
        expect(rotated).toMatchObject({
            ref: 'secret:API_KEY',
            rotated: true,
            secretVersion: 2,
            revokedLeaseIds: ['lease_conformance_prev'],
        })
        const rotateRequest = agent.requests
            .filter((request) => request.url === '/api/v1/secrets/rotate')
            .at(-1)
        expect(rotateRequest?.headers['idempotency-key']).toBe(
            'idem-secret-rotate'
        )

        const bulkList = await client.secrets
            .list({ includeValues: true })
            .catch((reason: unknown) => reason)
        expect(bulkList).toBeInstanceOf(RuntimeHttpError)
        if (bulkList instanceof RuntimeHttpError) {
            expect(bulkList.status).toBe(403)
            expect(bulkList.code).toBe('PERMISSION_DENIED')
        }

        const bulkRead = await client.secrets
            .read({ refs: ['secret:API_KEY', 'environment:DATABASE_URL'] })
            .catch((reason: unknown) => reason)
        expect(bulkRead).toBeInstanceOf(RuntimeHttpError)
        if (bulkRead instanceof RuntimeHttpError) {
            expect(bulkRead.status).toBe(403)
            expect(bulkRead.code).toBe('PERMISSION_DENIED')
        }

        const unknown = await client.secrets
            .read({ ref: 'secret:UNKNOWN' })
            .catch((reason: unknown) => reason)
        expect(unknown).toBeInstanceOf(RuntimeHttpError)
        if (unknown instanceof RuntimeHttpError) {
            expect(unknown.status).toBe(404)
            expect(unknown.code).toBe('NOT_FOUND')
        }
    })

    it('maps missing scopes and feature refusals to typed errors', async () => {
        const agent = await startAgent()
        const limited = makeClient(agent, { token: 'test-token' })
        for (const call of [
            () => limited.storage.volumes(),
            () => limited.databases.list(),
            () => limited.secrets.list(),
        ]) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(403)
                expect(error.code).toBe('PERMISSION_DENIED')
            }
        }

        const rejected = await startAgent({
            rejectFeatures: ['storage', 'database', 'secrets'],
        })
        const rejectedClient = makeClient(rejected)
        for (const call of [
            () => rejectedClient.storage.volumes(),
            () => rejectedClient.databases.list(),
            () => rejectedClient.secrets.list(),
        ]) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeProtocolError)
            if (error instanceof RuntimeProtocolError) {
                expect(error.reason).toBe('feature-unsupported')
            }
        }

        const gated = await startAgent({ features: ['identity'] })
        const gatedClient = makeClient(gated)
        for (const call of [
            () => gatedClient.storage.volumes(),
            () => gatedClient.databases.list(),
            () => gatedClient.secrets.list(),
        ]) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeProtocolError)
            if (error instanceof RuntimeProtocolError) {
                expect(error.reason).toBe('feature-unsupported')
            }
        }
        expect(
            gated.requests.every((request) => request.url === '/api/v1/meta')
        ).toBe(true)
    })
})

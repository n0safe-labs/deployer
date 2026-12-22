import { afterEach, describe, expect, it } from 'vitest'

import { RuntimeClient } from './client'
import { RuntimeHttpError } from './errors'
import { FakeRuntimeAgent } from './testing/fake-agent'

const TOKEN = 'tok_app_full'
const BACKUP_ID = '00000000-0000-4000-8000-0000000000f1'
const SNAPSHOT_OPERATION_ID = '00000000-0000-4000-8000-0000000000f6'
const DATABASE_ID = '00000000-0000-4000-8000-0000000000d1'
const DATABASE_LEASE_ID = '00000000-0000-4000-8000-0000000000d2'
const PLATFORM_BINDING_ID = '00000000-0000-4000-8000-0000000000e4'
const STEP_UP_PROOF =
    'v1.00000000-0000-4000-8000-0000000000e1.conformance-nonce.signature'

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

function lastRequest(
    agent: FakeRuntimeAgent,
    urlPrefix: string
): FakeRuntimeAgent['requests'][number] | undefined {
    return agent.requests
        .filter((request) => request.url.startsWith(urlPrefix))
        .at(-1)
}

describe('H03 runtime SDK surface', () => {
    it('reads free space and manages volume backups', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const freeSpace = await client.storage.freeSpace({
            volumeName: 'data',
            staleAfterMs: 120_000,
        })
        expect(freeSpace).toMatchObject({
            serviceId: 'svc_conformance',
            deploymentId: 'dep_conformance',
            environment: 'test',
            volumes: [
                {
                    volumeName: 'data',
                    provider: 'volume',
                    status: 'ok',
                    staleAfterMs: 120_000,
                    warnings: [],
                },
            ],
        })
        const freeSpaceRequest = lastRequest(
            agent,
            '/api/v1/storage/free-space'
        )
        expect(freeSpaceRequest?.method).toBe('GET')
        const freeSpaceQuery = new URL(
            String(freeSpaceRequest?.url),
            'http://deployer'
        ).searchParams
        expect(freeSpaceQuery.get('volumeName')).toBe('data')
        expect(freeSpaceQuery.get('staleAfterMs')).toBe('120000')

        const backups = await client.volumeBackups.list({
            limit: 5,
            volumeName: 'data',
        })
        expect(backups.backups.map((backup) => backup.id)).toEqual([BACKUP_ID])
        expect(backups.nextCursor).toBeNull()
        const listRequest = lastRequest(
            agent,
            '/api/v1/storage/volume-backups?'
        )
        expect(listRequest?.method).toBe('GET')
        const listQuery = new URL(String(listRequest?.url), 'http://deployer')
            .searchParams
        expect(listQuery.get('limit')).toBe('5')
        expect(listQuery.get('volumeName')).toBe('data')

        const backup = await client.volumeBackups.get(BACKUP_ID)
        expect(backup).toMatchObject({
            id: BACKUP_ID,
            provider: 'docker',
            destination: 'local',
            compression: 'gzip',
            manifest: { formatVersion: 1, fileCount: 3 },
        })
        expect(
            lastRequest(agent, `/api/v1/storage/volume-backups/${BACKUP_ID}`)
                ?.method
        ).toBe('GET')

        const created = await client.volumeBackups.create(
            { volumeName: 'data', provider: 'docker' },
            { idempotencyKey: 'idem-backup-create' }
        )
        expect(created).toMatchObject({
            backup: { id: BACKUP_ID, provider: 'docker' },
            run: {
                id: '00000000-0000-4000-8000-0000000000f2',
                kind: 'backup',
                status: 'succeeded',
            },
        })
        const createRequest = lastRequest(
            agent,
            '/api/v1/storage/volume-backups'
        )
        expect(createRequest?.method).toBe('POST')
        expect(createRequest?.headers['idempotency-key']).toBe(
            'idem-backup-create'
        )

        const restored = await client.volumeBackups.restore(
            BACKUP_ID,
            { confirm: true, targetVolumeName: 'restore-data' },
            { idempotencyKey: 'idem-backup-restore' }
        )
        expect(restored).toMatchObject({
            backupId: BACKUP_ID,
            volumeName: 'restore-data',
            run: {
                id: '00000000-0000-4000-8000-0000000000f3',
                kind: 'restore',
            },
        })
        const restoreRequest = lastRequest(
            agent,
            `/api/v1/storage/volume-backups/${BACKUP_ID}/restore`
        )
        expect(restoreRequest?.method).toBe('POST')
        expect(restoreRequest?.headers['idempotency-key']).toBe(
            'idem-backup-restore'
        )

        const drilled = await client.volumeBackups.drill(BACKUP_ID, {
            idempotencyKey: 'idem-backup-drill',
        })
        expect(drilled).toMatchObject({
            backupId: BACKUP_ID,
            status: 'succeeded',
            checksumVerified: true,
            manifestValid: true,
            restoredFileCount: 3,
            run: {
                id: '00000000-0000-4000-8000-0000000000f4',
                kind: 'drill',
            },
        })
        const drillRequest = lastRequest(
            agent,
            `/api/v1/storage/volume-backups/${BACKUP_ID}/drill`
        )
        expect(drillRequest?.method).toBe('POST')
        expect(drillRequest?.headers['idempotency-key']).toBe(
            'idem-backup-drill'
        )

        const deleted = await client.volumeBackups.delete(BACKUP_ID, {
            idempotencyKey: 'idem-backup-delete',
        })
        expect(deleted).toEqual({ deleted: true, backupId: BACKUP_ID })
        const deleteRequest = lastRequest(
            agent,
            `/api/v1/storage/volume-backups/${BACKUP_ID}`
        )
        expect(deleteRequest?.method).toBe('DELETE')
        expect(deleteRequest?.headers['idempotency-key']).toBe(
            'idem-backup-delete'
        )

        const missing = await client.volumeBackups
            .get('00000000-0000-4000-8000-0000000000ff')
            .catch((reason: unknown) => reason)
        expect(missing).toBeInstanceOf(RuntimeHttpError)
        if (missing instanceof RuntimeHttpError) {
            expect(missing.status).toBe(404)
            expect(missing.code).toBe('NOT_FOUND')
            expect(missing.body).toMatchObject({ reason: 'backup_not_found' })
        }

        const invalidRestore = await client.volumeBackups
            .restore(BACKUP_ID, {} as never)
            .catch((reason: unknown) => reason)
        expect(invalidRestore).toBeInstanceOf(RuntimeHttpError)
        if (invalidRestore instanceof RuntimeHttpError) {
            expect(invalidRestore.status).toBe(400)
            expect(invalidRestore.code).toBe('INVALID_ARGUMENT')
            expect(invalidRestore.body).toMatchObject({
                reason: 'invalid_restore_input',
            })
        }

        const invalidQuery = await client.storage
            .freeSpace({ staleAfterMs: 1 })
            .catch((reason: unknown) => reason)
        expect(invalidQuery).toBeInstanceOf(RuntimeHttpError)
        if (invalidQuery instanceof RuntimeHttpError) {
            expect(invalidQuery.status).toBe(400)
            expect(invalidQuery.body).toMatchObject({ reason: 'invalid_query' })
        }
    })

    it('writes, binds and revokes secrets and resolves platform bindings', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const written = await client.secrets.write(
            { name: 'API_KEY', value: 'conformance-secret-value' },
            { idempotencyKey: 'idem-secret-write' }
        )
        expect(written).toEqual({
            ref: 'app-secret:API_KEY',
            name: 'API_KEY',
            version: 1,
            sizeBytes: 24,
            status: 'active',
            createdAt: '2026-01-02T00:00:00.000Z',
            rotatedAt: null,
        })
        const writeRequest = lastRequest(agent, '/api/v1/secrets/write')
        expect(writeRequest?.method).toBe('POST')
        expect(writeRequest?.headers['idempotency-key']).toBe(
            'idem-secret-write'
        )

        const bound = await client.secrets.bind(
            { name: 'API_KEY', bindingName: 'api-key' },
            { idempotencyKey: 'idem-secret-bind' }
        )
        expect(bound).toMatchObject({
            binding: {
                bindingId: '00000000-0000-4000-8000-0000000000e2',
                ref: 'app-secret:API_KEY',
                name: 'API_KEY',
                bindingName: 'api-key',
                status: 'active',
                expiresAt: null,
                lease: {
                    id: '00000000-0000-4000-8000-0000000000e3',
                    action: 'read',
                    status: 'active',
                },
            },
        })
        const bindRequest = lastRequest(agent, '/api/v1/secrets/bind')
        expect(bindRequest?.method).toBe('POST')
        expect(bindRequest?.headers['idempotency-key']).toBe('idem-secret-bind')

        const revoked = await client.secrets.revoke(
            { name: 'API_KEY' },
            { idempotencyKey: 'idem-secret-revoke' }
        )
        expect(revoked).toEqual({
            revoked: true,
            ref: 'app-secret:API_KEY',
            revokedBindingIds: ['00000000-0000-4000-8000-0000000000e2'],
            revokedLeaseIds: ['00000000-0000-4000-8000-0000000000e3'],
        })
        const revokeRequest = lastRequest(agent, '/api/v1/secrets/revoke')
        expect(revokeRequest?.method).toBe('POST')
        expect(revokeRequest?.headers['idempotency-key']).toBe(
            'idem-secret-revoke'
        )

        const bindings = await client.secretBindings.bindings.list({
            status: 'active',
            limit: 10,
        })
        expect(bindings.bindings.map((binding) => binding.id)).toEqual([
            PLATFORM_BINDING_ID,
        ])
        const listRequest = lastRequest(agent, '/api/v1/secret-bindings?')
        expect(listRequest?.method).toBe('GET')
        const listQuery = new URL(String(listRequest?.url), 'http://deployer')
            .searchParams
        expect(listQuery.get('status')).toBe('active')
        expect(listQuery.get('limit')).toBe('10')

        const proof = await client.secretBindings.stepUp.issue(
            { action: 'secret.resolve', resourceRef: PLATFORM_BINDING_ID },
            { idempotencyKey: 'idem-step-up' }
        )
        expect(proof).toEqual({
            proof: STEP_UP_PROOF,
            proofId: '00000000-0000-4000-8000-0000000000e1',
            nonce: 'conformance-nonce',
            action: 'secret.resolve',
            resourceRef: PLATFORM_BINDING_ID,
            issuedAt: '2026-01-02T00:00:00.000Z',
            expiresAt: '2026-01-02T00:05:00.000Z',
        })
        const stepUpRequest = lastRequest(agent, '/api/v1/secrets/step-up')
        expect(stepUpRequest?.method).toBe('POST')
        expect(stepUpRequest?.headers['idempotency-key']).toBe('idem-step-up')

        const resolved = await client.secretBindings.bindings.resolve(
            { bindingId: PLATFORM_BINDING_ID, stepUpProof: STEP_UP_PROOF },
            { idempotencyKey: 'idem-resolve' }
        )
        expect(resolved).toMatchObject({
            bindingId: PLATFORM_BINDING_ID,
            ref: 'platform-secret:BILLING_KEY',
            secretKind: 'secret',
            value: 'conformance-resolved-secret',
            platformSecretId: '00000000-0000-4000-8000-0000000000e5',
            platformSecretKey: 'BILLING_KEY',
            version: 1,
            versionId: '00000000-0000-4000-8000-0000000000e6',
            lease: {
                id: '00000000-0000-4000-8000-0000000000e7',
                action: 'read',
                status: 'active',
            },
        })
        const resolveRequest = lastRequest(
            agent,
            '/api/v1/secret-bindings/resolve'
        )
        expect(resolveRequest?.method).toBe('POST')
        expect(resolveRequest?.headers['idempotency-key']).toBe('idem-resolve')

        const invalidWrite = await client.secrets
            .write({ name: '1bad', value: 'x' })
            .catch((reason: unknown) => reason)
        expect(invalidWrite).toBeInstanceOf(RuntimeHttpError)
        if (invalidWrite instanceof RuntimeHttpError) {
            expect(invalidWrite.status).toBe(400)
            expect(invalidWrite.code).toBe('INVALID_ARGUMENT')
            expect(invalidWrite.body).toMatchObject({
                reason: 'invalid_secret_write_input',
            })
        }

        const missingBinding = await client.secretBindings.bindings
            .resolve({
                bindingId: '00000000-0000-4000-8000-0000000000ff',
                stepUpProof: STEP_UP_PROOF,
            })
            .catch((reason: unknown) => reason)
        expect(missingBinding).toBeInstanceOf(RuntimeHttpError)
        if (missingBinding instanceof RuntimeHttpError) {
            expect(missingBinding.status).toBe(404)
            expect(missingBinding.code).toBe('NOT_FOUND')
            expect(missingBinding.body).toMatchObject({
                reason: 'binding_not_found',
            })
        }
    })

    it('leases, redeems and revokes database credentials and reads delivery', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const leases = await client.databases.credentials.list({
            limit: 5,
            status: 'active',
        })
        expect(leases.leases).toHaveLength(1)
        expect(leases.leases[0]).toMatchObject({
            id: DATABASE_LEASE_ID,
            databaseId: DATABASE_ID,
            engine: 'postgres',
            status: 'active',
        })
        const listRequest = lastRequest(agent, '/api/v1/databases/credentials?')
        expect(listRequest?.method).toBe('GET')
        const listQuery = new URL(String(listRequest?.url), 'http://deployer')
            .searchParams
        expect(listQuery.get('limit')).toBe('5')
        expect(listQuery.get('status')).toBe('active')

        const delivery = await client.databases.connectionDelivery({
            databaseId: DATABASE_ID,
        })
        expect(delivery).toMatchObject({
            databaseId: DATABASE_ID,
            engine: 'postgres',
            credentialRef: 'database-credentials:primary',
            source: 'managed_database_binding',
            leaseRequired: true,
            mount: {
                source: '/var/lib/deployer/secrets',
                target: '/run/deployer-secrets/database',
                readOnly: true,
            },
        })
        expect(delivery.files.map((file) => file.id)).toEqual(['env', 'dsn'])
        const deliveryRequest = lastRequest(
            agent,
            '/api/v1/databases/connection-delivery?'
        )
        expect(deliveryRequest?.method).toBe('GET')
        expect(deliveryRequest?.url).toContain(`databaseId=${DATABASE_ID}`)

        const lease = await client.databases.credentials.lease(
            { databaseId: DATABASE_ID, role: 'app_role' },
            { idempotencyKey: 'idem-db-lease' }
        )
        expect(lease).toMatchObject({
            id: DATABASE_LEASE_ID,
            databaseId: DATABASE_ID,
            role: 'app_role',
            status: 'active',
            expiresAt: '2026-01-02T00:15:00.000Z',
        })
        const leaseRequest = lastRequest(
            agent,
            '/api/v1/databases/credentials/lease'
        )
        expect(leaseRequest?.method).toBe('POST')
        expect(leaseRequest?.headers['idempotency-key']).toBe('idem-db-lease')

        const redeemed = await client.databases.credentials.redeem(
            { leaseId: DATABASE_LEASE_ID },
            { idempotencyKey: 'idem-db-redeem' }
        )
        expect(redeemed).toMatchObject({
            leaseId: DATABASE_LEASE_ID,
            databaseId: DATABASE_ID,
            host: 'postgres.internal',
            port: 5432,
            databaseName: 'app',
            username: 'app_user',
            password: 'conformance-db-password',
            url: 'postgresql://app_user:conformance-db-password@postgres.internal:5432/app',
            status: 'active',
        })
        const redeemRequest = lastRequest(
            agent,
            '/api/v1/databases/credentials/redeem'
        )
        expect(redeemRequest?.method).toBe('POST')
        expect(redeemRequest?.headers['idempotency-key']).toBe('idem-db-redeem')

        const revoked = await client.databases.credentials.revoke(
            { leaseId: DATABASE_LEASE_ID, reason: 'rotated' },
            { idempotencyKey: 'idem-db-revoke' }
        )
        expect(revoked).toEqual({
            leaseId: DATABASE_LEASE_ID,
            revoked: true,
            revokedAt: '2026-01-02T00:00:00.000Z',
        })
        const revokeRequest = lastRequest(
            agent,
            '/api/v1/databases/credentials/revoke'
        )
        expect(revokeRequest?.method).toBe('POST')
        expect(revokeRequest?.headers['idempotency-key']).toBe('idem-db-revoke')

        const unknownLease = await client.databases.credentials
            .redeem({ leaseId: '00000000-0000-4000-8000-0000000000ff' })
            .catch((reason: unknown) => reason)
        expect(unknownLease).toBeInstanceOf(RuntimeHttpError)
        if (unknownLease instanceof RuntimeHttpError) {
            expect(unknownLease.status).toBe(404)
            expect(unknownLease.code).toBe('NOT_FOUND')
            expect(unknownLease.body).toMatchObject({
                reason: 'lease_not_found',
            })
        }
    })

    it('lists, backs up, restores and deletes volume snapshots', async () => {
        const agent = await startAgent()
        const client = makeClient(agent)

        const snapshots = await client.volumeSnapshots.list({
            limit: 3,
            provider: 'kubernetes',
        })
        expect(snapshots.operations).toHaveLength(1)
        expect(snapshots.operations[0]).toMatchObject({
            id: SNAPSHOT_OPERATION_ID,
            provider: 'kubernetes',
            kind: 'backup',
            externalName: 'snap-conformance-1',
            externalUid: 'snapshot-uid-conformance-1',
            snapshotClass: 'csi-snapclass',
            artifactRef: 'k8s://default/volumesnapshots/snap-conformance-1',
        })
        const listRequest = lastRequest(agent, '/api/v1/volume-snapshots?')
        expect(listRequest?.method).toBe('GET')
        const listQuery = new URL(String(listRequest?.url), 'http://deployer')
            .searchParams
        expect(listQuery.get('limit')).toBe('3')
        expect(listQuery.get('provider')).toBe('kubernetes')

        const backedUp = await client.volumeSnapshots.backup(
            { volumeName: 'data', provider: 'kubernetes' },
            { idempotencyKey: 'idem-snapshot-backup' }
        )
        expect(backedUp.operation).toMatchObject({
            id: SNAPSHOT_OPERATION_ID,
            kind: 'backup',
            status: 'ready',
            restoreTargetVolume: null,
        })
        const backupRequest = lastRequest(agent, '/api/v1/volume-snapshots')
        expect(backupRequest?.method).toBe('POST')
        expect(backupRequest?.headers['idempotency-key']).toBe(
            'idem-snapshot-backup'
        )

        const restored = await client.volumeSnapshots.restore(
            SNAPSHOT_OPERATION_ID,
            { confirm: true },
            { idempotencyKey: 'idem-snapshot-restore' }
        )
        expect(restored.operation).toMatchObject({
            id: SNAPSHOT_OPERATION_ID,
            kind: 'restore',
            restoreTargetVolume: 'data',
        })
        const restoreRequest = lastRequest(
            agent,
            `/api/v1/volume-snapshots/${SNAPSHOT_OPERATION_ID}/restore`
        )
        expect(restoreRequest?.method).toBe('POST')
        expect(restoreRequest?.headers['idempotency-key']).toBe(
            'idem-snapshot-restore'
        )

        const deleted = await client.volumeSnapshots.delete(
            SNAPSHOT_OPERATION_ID,
            { idempotencyKey: 'idem-snapshot-delete' }
        )
        expect(deleted).toMatchObject({
            deleted: true,
            operation: {
                id: SNAPSHOT_OPERATION_ID,
                kind: 'delete',
            },
        })
        const deleteRequest = lastRequest(
            agent,
            `/api/v1/volume-snapshots/${SNAPSHOT_OPERATION_ID}`
        )
        expect(deleteRequest?.method).toBe('DELETE')
        expect(deleteRequest?.headers['idempotency-key']).toBe(
            'idem-snapshot-delete'
        )

        const invalidRestore = await client.volumeSnapshots
            .restore(SNAPSHOT_OPERATION_ID, {} as never)
            .catch((reason: unknown) => reason)
        expect(invalidRestore).toBeInstanceOf(RuntimeHttpError)
        if (invalidRestore instanceof RuntimeHttpError) {
            expect(invalidRestore.status).toBe(400)
            expect(invalidRestore.code).toBe('INVALID_ARGUMENT')
            expect(invalidRestore.body).toMatchObject({
                reason: 'invalid_restore_input',
            })
        }

        const missingOperation = await client.volumeSnapshots
            .delete('00000000-0000-4000-8000-0000000000ff')
            .catch((reason: unknown) => reason)
        expect(missingOperation).toBeInstanceOf(RuntimeHttpError)
        if (missingOperation instanceof RuntimeHttpError) {
            expect(missingOperation.status).toBe(404)
            expect(missingOperation.code).toBe('NOT_FOUND')
            expect(missingOperation.body).toMatchObject({
                reason: 'operation_not_found',
            })
        }
    })

    it('maps missing scopes to typed errors for new procedures', async () => {
        const agent = await startAgent()
        const limited = makeClient(agent, { token: 'test-token' })
        for (const call of [
            () => limited.storage.freeSpace(),
            () => limited.secrets.write({ name: 'API_KEY', value: 'x' }),
            () => limited.databases.credentials.list(),
            () => limited.volumeSnapshots.list(),
        ]) {
            const error = await call().catch((reason: unknown) => reason)
            expect(error).toBeInstanceOf(RuntimeHttpError)
            if (error instanceof RuntimeHttpError) {
                expect(error.status).toBe(403)
                expect(error.code).toBe('PERMISSION_DENIED')
            }
        }
    })
})

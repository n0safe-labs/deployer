import { generateKeyPairSync } from 'node:crypto'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    DR_REPLICATION_MANUAL_PATH,
    DrManifestNotFound,
    DrManifestSignatureInvalid,
    DrPeerTransferRefused,
    DrRecoveryKitInvalid,
    DrRecoveryShareInvalid,
    DrRecoveryThresholdNotMet,
    DrRepairSourceUnavailable,
    DrRestoreAttestationInvalid,
    DrSecretSealUnavailable,
    DrShardChecksumMismatch,
    DrShardMissing,
    DrShardPlacementRefused,
} from './dr-replication.errors'
import {
    DrClockPort,
    DrMeshPeerTransferPort,
    DrRosterManifestPort,
    DrSecretSealPort,
    DrSignerPort,
} from './dr-replication.ports'
import { DrReplicationRepository } from './dr-replication.repository'
import {
    checksumHex,
    publicKeyKeyId,
    signEd25519,
    verifyEd25519,
    verifySignedDrManifest,
    verifySignedDrRestoreAttestation,
} from './dr-replication.rules'
import {
    DrReplication,
    type DrReplicationRequirements,
} from './dr-replication.service'

import type {
    DrManifestRecord,
    DrRecoveryKitRecord,
    DrRecoveryShareRecord,
    DrRepairJobRecord,
    DrReplicationRepositoryShape,
    DrRestoreAttestationRecord,
    DrRosterManifestRecord,
    DrRosterManifestPortShape,
    DrShardReplicaRecord,
    DrSignerPortShape,
    DrMeshPeerTransferPortShape,
    DrPeerFetchShardInput,
    DrPeerSendShardInput,
    DrSecretSealPortShape,
    NewDrManifestRecord,
    NewDrRecoveryKitRecord,
    NewDrRecoveryShareRecord,
    NewDrRepairJobRecord,
    NewDrRestoreAttestationRecord,
    NewDrShardReplicaRecord,
} from './dr-replication.ports'

const service = new DrReplication.live()
const NOW = new Date('2026-12-22T12:00:00.000Z')
const NOW_ISO = NOW.toISOString()
const LATER_ISO = '2026-12-22T12:05:00.000Z'

const secretBytes = Uint8Array.from({ length: 32 }, (_, i) => i * 7 + 1)
const shard0 = new Uint8Array([1, 2, 3, 4])
const shard1 = new Uint8Array([5, 6, 7, 8, 9])

function ed25519Pair(): {
    readonly privateKey: string
    readonly publicKey: string
} {
    const pair = generateKeyPairSync('ed25519')
    return {
        privateKey: pair.privateKey.export({
            type: 'pkcs8',
            format: 'pem',
        }),
        publicKey: pair.publicKey.export({
            type: 'spki',
            format: 'pem',
        }),
    }
}

class InMemoryDrReplicationRepository implements DrReplicationRepositoryShape {
    manifests = new Map<string, DrManifestRecord>()
    shards = new Map<string, DrShardReplicaRecord>()
    jobs = new Map<string, DrRepairJobRecord>()
    attestations = new Map<string, DrRestoreAttestationRecord>()
    kits = new Map<string, DrRecoveryKitRecord>()
    shares = new Map<string, DrRecoveryShareRecord>()
    private sequence = 0

    private nextId(prefix: string): string {
        this.sequence += 1
        return `${prefix}-${String(this.sequence)}`
    }

    createManifest(input: NewDrManifestRecord) {
        const record: DrManifestRecord = {
            ...input,
            id: this.nextId('manifest'),
        }
        this.manifests.set(record.id, record)
        return Effect.succeed(record)
    }

    getManifest(organizationId: string, manifestId: string) {
        const record = this.manifests.get(manifestId)
        return Effect.succeed(
            record?.organizationId === organizationId ? record : null
        )
    }

    getManifestBySnapshot(organizationId: string, snapshotId: string) {
        const record = [...this.manifests.values()].find(
            (candidate) =>
                candidate.organizationId === organizationId &&
                candidate.snapshotId === snapshotId
        )
        return Effect.succeed(record ?? null)
    }

    listManifests(filter: {
        readonly organizationId: string
        readonly status?: DrManifestRecord['status']
        readonly limit?: number
    }) {
        const rows = [...this.manifests.values()].filter(
            (record) =>
                record.organizationId === filter.organizationId &&
                (filter.status === undefined || record.status === filter.status)
        )
        return Effect.succeed(rows.slice(0, filter.limit ?? 50))
    }

    updateManifestStatus(input: {
        readonly organizationId: string
        readonly id: string
        readonly status: DrManifestRecord['status']
        readonly rosterSettingKey?: string | null
        readonly updatedAt: Date
    }) {
        const existing = this.manifests.get(input.id)
        if (existing?.organizationId !== input.organizationId) {
            return Effect.succeed(null)
        }
        const updated: DrManifestRecord = {
            ...existing,
            status: input.status,
            rosterSettingKey:
                input.rosterSettingKey === undefined
                    ? existing.rosterSettingKey
                    : input.rosterSettingKey,
            updatedAt: input.updatedAt,
        }
        this.manifests.set(updated.id, updated)
        return Effect.succeed(updated)
    }

    upsertShardReplica(input: NewDrShardReplicaRecord) {
        const key = `${input.manifestId}:${String(input.shardIndex)}:${input.peerNodeId}`
        const existing = this.shards.get(key)
        const record: DrShardReplicaRecord =
            existing === undefined
                ? { ...input, id: this.nextId('replica') }
                : {
                      ...existing,
                      ...input,
                      id: existing.id,
                      createdAt: existing.createdAt,
                  }
        this.shards.set(key, record)
        return Effect.succeed(record)
    }

    listShardReplicas(organizationId: string, manifestId: string) {
        const rows = [...this.shards.values()]
            .filter(
                (record) =>
                    record.organizationId === organizationId &&
                    record.manifestId === manifestId
            )
            .sort(
                (left, right) =>
                    left.shardIndex - right.shardIndex ||
                    left.peerNodeId.localeCompare(right.peerNodeId)
            )
        return Effect.succeed(rows)
    }

    updateShardReplica(input: {
        readonly organizationId: string
        readonly id: string
        readonly patch: Parameters<
            DrReplicationRepositoryShape['updateShardReplica']
        >[0]['patch']
    }) {
        const entry = [...this.shards.entries()].find(
            ([, record]) =>
                record.id === input.id &&
                record.organizationId === input.organizationId
        )
        if (entry === undefined) return Effect.succeed(null)
        const [key, existing] = entry
        const updated: DrShardReplicaRecord = {
            ...existing,
            ...input.patch,
            id: existing.id,
        }
        this.shards.set(key, updated)
        return Effect.succeed(updated)
    }

    createRepairJob(input: NewDrRepairJobRecord) {
        const record: DrRepairJobRecord = {
            ...input,
            id: this.nextId('job'),
        }
        this.jobs.set(record.id, record)
        return Effect.succeed(record)
    }

    updateRepairJob(input: {
        readonly organizationId: string
        readonly id: string
        readonly patch: Parameters<
            DrReplicationRepositoryShape['updateRepairJob']
        >[0]['patch']
    }) {
        const existing = this.jobs.get(input.id)
        if (existing?.organizationId !== input.organizationId) {
            return Effect.succeed(null)
        }
        const updated: DrRepairJobRecord = {
            ...existing,
            ...input.patch,
            id: existing.id,
        }
        this.jobs.set(updated.id, updated)
        return Effect.succeed(updated)
    }

    listRepairJobs(organizationId: string, manifestId: string) {
        return Effect.succeed(
            [...this.jobs.values()].filter(
                (record) =>
                    record.organizationId === organizationId &&
                    record.manifestId === manifestId
            )
        )
    }

    createRestoreAttestation(input: NewDrRestoreAttestationRecord) {
        const record: DrRestoreAttestationRecord = {
            ...input,
            id: this.nextId('attestation'),
        }
        this.attestations.set(record.id, record)
        return Effect.succeed(record)
    }

    listRestoreAttestations(
        organizationId: string,
        manifestId: string,
        limit = 50
    ) {
        return Effect.succeed(
            [...this.attestations.values()]
                .filter(
                    (record) =>
                        record.organizationId === organizationId &&
                        record.manifestId === manifestId
                )
                .slice(0, limit)
        )
    }

    createRecoveryKit(input: NewDrRecoveryKitRecord) {
        const record: DrRecoveryKitRecord = {
            ...input,
            id: this.nextId('kit'),
        }
        this.kits.set(record.id, record)
        return Effect.succeed(record)
    }

    findRecoveryKitByKitId(organizationId: string, kitId: string) {
        const record = [...this.kits.values()].find(
            (candidate) =>
                candidate.organizationId === organizationId &&
                candidate.kitId === kitId
        )
        return Effect.succeed(record ?? null)
    }

    listRecoveryKits(filter: {
        readonly organizationId: string
        readonly limit?: number
    }) {
        return Effect.succeed(
            [...this.kits.values()]
                .filter(
                    (record) => record.organizationId === filter.organizationId
                )
                .slice(0, filter.limit ?? 50)
        )
    }

    updateRecoveryKitStatus(input: {
        readonly organizationId: string
        readonly id: string
        readonly status: DrRecoveryKitRecord['status']
        readonly updatedAt: Date
    }) {
        const existing = this.kits.get(input.id)
        if (existing?.organizationId !== input.organizationId) {
            return Effect.succeed(null)
        }
        const updated: DrRecoveryKitRecord = {
            ...existing,
            status: input.status,
            updatedAt: input.updatedAt,
        }
        this.kits.set(updated.id, updated)
        return Effect.succeed(updated)
    }

    createRecoveryShares(inputs: readonly NewDrRecoveryShareRecord[]) {
        const records = inputs.map((input) => {
            const record: DrRecoveryShareRecord = {
                ...input,
                id: this.nextId('share'),
            }
            this.shares.set(record.id, record)
            return record
        })
        return Effect.succeed(records)
    }

    listRecoveryShares(organizationId: string, kitId: string) {
        return Effect.succeed(
            [...this.shares.values()]
                .filter(
                    (record) =>
                        record.organizationId === organizationId &&
                        record.kitId === kitId
                )
                .sort((left, right) => left.shareIndex - right.shareIndex)
        )
    }

    updateRecoveryShare(input: {
        readonly organizationId: string
        readonly id: string
        readonly status: DrRecoveryShareRecord['status']
        readonly collectedAt?: Date | null
    }) {
        const existing = this.shares.get(input.id)
        if (existing?.organizationId !== input.organizationId) {
            return Effect.succeed(null)
        }
        const updated: DrRecoveryShareRecord = {
            ...existing,
            status: input.status,
            collectedAt:
                input.collectedAt === undefined
                    ? existing.collectedAt
                    : input.collectedAt,
        }
        this.shares.set(updated.id, updated)
        return Effect.succeed(updated)
    }
}

class FakeMeshPeerTransfer implements DrMeshPeerTransferPortShape {
    peers = new Map<
        string,
        Map<string, { bytes: Uint8Array; checksum: string; sizeBytes: number }>
    >()
    refusePeers = new Set<string>()
    ackChecksumOverride = new Map<string, string>()
    fetchFailures = new Map<string, string>()
    tamperFetchPeers = new Set<string>()
    sendCalls: DrPeerSendShardInput[] = []
    fetchCalls: DrPeerFetchShardInput[] = []

    private storedKey(manifestId: string, shardIndex: number): string {
        return `${manifestId}:${String(shardIndex)}`
    }

    sendShard(input: DrPeerSendShardInput) {
        this.sendCalls.push(input)
        if (this.refusePeers.has(input.peerNodeId)) {
            return Effect.succeed({
                ok: false as const,
                peerNodeId: input.peerNodeId,
                shardIndex: input.shardIndex,
                code: 'peer_unreachable' as const,
                reason: `Peer ${input.peerNodeId} is unreachable.`,
                dependency: `mesh-peer:${input.peerNodeId}`,
                manualPath: DR_REPLICATION_MANUAL_PATH,
            })
        }
        const peer = this.peers.get(input.peerNodeId) ?? new Map()
        peer.set(this.storedKey(input.manifestId, input.shardIndex), {
            bytes: new Uint8Array(input.bytes),
            checksum: input.checksum,
            sizeBytes: input.bytes.byteLength,
        })
        this.peers.set(input.peerNodeId, peer)
        return Effect.succeed({
            ok: true as const,
            peerNodeId: input.peerNodeId,
            shardIndex: input.shardIndex,
            checksum:
                this.ackChecksumOverride.get(
                    `${input.peerNodeId}:${String(input.shardIndex)}`
                ) ?? input.checksum,
            sizeBytes: input.bytes.byteLength,
        })
    }

    fetchShard(input: DrPeerFetchShardInput) {
        this.fetchCalls.push(input)
        const failure =
            this.fetchFailures.get(
                `${input.peerNodeId}:${String(input.shardIndex)}`
            ) ?? this.fetchFailures.get(input.peerNodeId)
        if (failure !== undefined) {
            return Effect.succeed({
                ok: false as const,
                peerNodeId: input.peerNodeId,
                shardIndex: input.shardIndex,
                code: 'peer_unreachable' as const,
                reason: failure,
                dependency: `mesh-peer:${input.peerNodeId}`,
                manualPath: DR_REPLICATION_MANUAL_PATH,
            })
        }
        const stored = this.peers
            .get(input.peerNodeId)
            ?.get(this.storedKey(input.manifestId, input.shardIndex))
        if (stored === undefined) {
            return Effect.succeed({
                ok: false as const,
                peerNodeId: input.peerNodeId,
                shardIndex: input.shardIndex,
                code: 'shard_not_found' as const,
                reason: 'Shard is not stored on this peer.',
                dependency: `mesh-peer:${input.peerNodeId}`,
                manualPath: DR_REPLICATION_MANUAL_PATH,
            })
        }
        const bytes = this.tamperFetchPeers.has(input.peerNodeId)
            ? new Uint8Array(stored.bytes.map((byte) => byte ^ 0xff))
            : stored.bytes
        return Effect.succeed({
            ok: true as const,
            peerNodeId: input.peerNodeId,
            shardIndex: input.shardIndex,
            checksum: checksumHex(bytes),
            sizeBytes: bytes.byteLength,
            bytes,
        })
    }
}

class FakeRosterManifestPort implements DrRosterManifestPortShape {
    records = new Map<string, DrRosterManifestRecord>()
    publishCalls = 0

    publish(input: {
        readonly organizationId: string
        readonly record: DrRosterManifestRecord
    }) {
        this.publishCalls += 1
        this.records.set(input.record.key, input.record)
        return Effect.void
    }

    read(input: {
        readonly organizationId: string
        readonly snapshotId: string
        readonly key: string
    }) {
        return Effect.succeed(this.records.get(input.key) ?? null)
    }
}

class FakeSignerPort implements DrSignerPortShape {
    readonly pair = ed25519Pair()
    readonly keyIdValue = publicKeyKeyId(this.pair.publicKey)

    sign(message: string) {
        return Effect.succeed(signEd25519(this.pair.privateKey, message))
    }

    verify(input: {
        readonly message: string
        readonly signature: string
        readonly publicKeyPem: string
    }) {
        return Effect.succeed(
            verifyEd25519(input.publicKeyPem, input.message, input.signature)
        )
    }

    keyId() {
        return Effect.succeed(this.keyIdValue)
    }

    publicKey() {
        return Effect.succeed(this.pair.publicKey)
    }
}

class FakeClockPort {
    current = new Date(NOW)

    now(): Date {
        return this.current
    }

    advance(ms: number): void {
        this.current = new Date(this.current.getTime() + ms)
    }
}

class FakeSecretSealPort implements DrSecretSealPortShape {
    available = true
    sealCalls = 0
    openCalls = 0

    private unavailableReason(): DrSecretSealUnavailable {
        return new DrSecretSealUnavailable({
            dependency: 'secret-seal',
            manualPath: DR_REPLICATION_MANUAL_PATH,
            reason: 'Secret seal is unavailable.',
        })
    }

    seal(plaintext: string) {
        this.sealCalls += 1
        if (!this.available) return Effect.fail(this.unavailableReason())
        const raw = Buffer.from(plaintext, 'utf8')
        const xored = Buffer.from([...raw].map((byte) => byte ^ 0xa5))
        return Effect.succeed(`sealed:${xored.toString('base64')}`)
    }

    open(sealed: string) {
        this.openCalls += 1
        if (!this.available) return Effect.fail(this.unavailableReason())
        if (!sealed.startsWith('sealed:')) {
            return Effect.fail(this.unavailableReason())
        }
        const xored = Buffer.from(sealed.slice('sealed:'.length), 'base64')
        const raw = Buffer.from([...xored].map((byte) => byte ^ 0xa5))
        return Effect.succeed(raw.toString('utf8'))
    }
}

type Env = {
    readonly repo: InMemoryDrReplicationRepository
    readonly mesh: FakeMeshPeerTransfer
    readonly roster: FakeRosterManifestPort
    readonly signer: FakeSignerPort
    readonly clock: FakeClockPort
    readonly seal: FakeSecretSealPort
}

function makeEnv(): Env {
    return {
        repo: new InMemoryDrReplicationRepository(),
        mesh: new FakeMeshPeerTransfer(),
        roster: new FakeRosterManifestPort(),
        signer: new FakeSignerPort(),
        clock: new FakeClockPort(),
        seal: new FakeSecretSealPort(),
    }
}

function run<A, E>(
    effect: Effect.Effect<A, E, DrReplicationRequirements>,
    env: Env
): Promise<A> {
    const wrapped = effect.pipe(
        Effect.provideService(DrReplicationRepository, env.repo as never),
        Effect.provideService(DrMeshPeerTransferPort, env.mesh as never),
        Effect.provideService(DrRosterManifestPort, env.roster as never),
        Effect.provideService(DrSignerPort, env.signer as never),
        Effect.provideService(DrClockPort, env.clock as never),
        Effect.provideService(DrSecretSealPort, env.seal as never)
    )
    return runWithTenant('org-a', () => Effect.runPromise(wrapped as never))
}

function publishInput() {
    return {
        snapshotId: 'snap-1',
        sourceNodeId: 'node-a',
        createdAt: NOW_ISO,
        encryption: { algorithm: 'aes-256-gcm', keyId: 'key-1' },
        peerNodeIds: ['node-b', 'node-c'],
        replicationFactor: 2,
        createdBy: 'actor-1',
        shards: [
            {
                shardIndex: 0,
                totalShards: 2,
                checksum: checksumHex(shard0),
                sizeBytes: shard0.byteLength,
                bytes: shard0,
            },
            {
                shardIndex: 1,
                totalShards: 2,
                checksum: checksumHex(shard1),
                sizeBytes: shard1.byteLength,
                bytes: shard1,
            },
        ],
    }
}

describe('DrReplication service — manifest publish', () => {
    it('publishes a signed manifest to the roster and replicates shards to peer placement', async () => {
        const env = makeEnv()
        const result = await run(
            service.publishSignedManifest(publishInput()),
            env
        )
        expect(result.manifest.status).toBe('active')
        expect(result.manifest.rosterSettingKey).toBe('dr.manifest.snap-1')
        expect(result.manifest.manifestHash).toMatch(/^[0-9a-f]{64}$/)
        expect(result.replicas).toHaveLength(4)
        expect(
            result.replicas.every((replica) => replica.status === 'stored')
        ).toBe(true)
        expect(env.repo.manifests.size).toBe(1)
        expect(env.repo.shards.size).toBe(4)
        const rosterRecord = env.roster.records.get('dr.manifest.snap-1')
        expect(rosterRecord).toMatchObject({
            snapshotId: 'snap-1',
            schemaVersion: 1,
            manifestHash: result.manifest.manifestHash,
            signerKeyId: env.signer.keyIdValue,
        })
        expect(rosterRecord?.key).toBe('dr.manifest.snap-1')
        expect(env.mesh.peers.get('node-b')?.size).toBe(2)
        expect(env.mesh.peers.get('node-c')?.size).toBe(2)
        const verified = verifySignedDrManifest(result.manifest.manifest, {
            now: env.clock.now(),
            expectedKeyId: env.signer.keyIdValue,
            expectedManifestHash: result.manifest.manifestHash,
        })
        expect(verified.ok).toBe(true)
        const listed = await run(service.listManifests(), env)
        expect(listed).toHaveLength(1)
        expect(listed[0]?.id).toBe(result.manifest.id)
        const fetched = await run(service.getManifest(result.manifest.id), env)
        expect(fetched.manifestHash).toBe(result.manifest.manifestHash)
    })

    it('persists missing replicas and fails typed when a peer refuses transfer', async () => {
        const env = makeEnv()
        env.mesh.refusePeers.add('node-b')
        let caught: unknown = null
        try {
            await run(service.publishSignedManifest(publishInput()), env)
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(DrPeerTransferRefused)
        expect(caught).toMatchObject({
            peerNodeId: 'node-b',
            dependency: 'mesh-peer:node-b',
            manualPath: DR_REPLICATION_MANUAL_PATH,
        })
        expect(env.repo.manifests.size).toBe(1)
        const missing = [...env.repo.shards.values()].filter(
            (replica) => replica.peerNodeId === 'node-b'
        )
        expect(missing.length).toBeGreaterThan(0)
        expect(missing.every((replica) => replica.status === 'missing')).toBe(
            true
        )
        const stored = [...env.repo.shards.values()].filter(
            (replica) => replica.peerNodeId === 'node-c'
        )
        expect(stored.every((replica) => replica.status === 'stored')).toBe(
            true
        )
    })

    it('fails typed and marks corrupt when a peer acknowledges the wrong checksum', async () => {
        const env = makeEnv()
        env.mesh.ackChecksumOverride.set('node-b:0', '0'.repeat(64))
        let caught: unknown = null
        try {
            await run(service.publishSignedManifest(publishInput()), env)
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(DrShardChecksumMismatch)
        expect(caught).toMatchObject({
            shardIndex: 0,
            peerNodeId: 'node-b',
            expectedChecksum: checksumHex(shard0),
            actualChecksum: '0'.repeat(64),
        })
        const corrupt = [...env.repo.shards.values()].filter(
            (replica) =>
                replica.peerNodeId === 'node-b' && replica.shardIndex === 0
        )
        expect(corrupt[0]?.status).toBe('corrupt')
    })

    it('maps shard placement refusal from bad peers or replication factor to typed errors', async () => {
        const env = makeEnv()
        let caught: unknown = null
        try {
            await run(
                service.publishSignedManifest({
                    ...publishInput(),
                    replicationFactor: 3,
                }),
                env
            )
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(DrShardPlacementRefused)
        expect(caught).toMatchObject({ code: 'insufficient_peers' })

        const env2 = makeEnv()
        let caught2: unknown = null
        try {
            await run(
                service.publishSignedManifest({
                    ...publishInput(),
                    replicationFactor: 256,
                }),
                env2
            )
        } catch (error) {
            caught2 = error
        }
        expect(caught2).toBeInstanceOf(DrShardPlacementRefused)
        expect(caught2).toMatchObject({ code: 'invalid_replication_factor' })

        const env3 = makeEnv()
        let caught3: unknown = null
        try {
            await run(
                service.publishSignedManifest({
                    ...publishInput(),
                    peerNodeIds: ['node-b', ' '],
                }),
                env3
            )
        } catch (error) {
            caught3 = error
        }
        expect(caught3).toBeInstanceOf(DrShardPlacementRefused)
        expect(caught3).toMatchObject({ code: 'invalid_peers' })
    })
})

describe('DrReplication service — shard repair', () => {
    it('repairs a corrupt shard from a healthy source peer and records a completed job', async () => {
        const env = makeEnv()
        const published = await run(
            service.publishSignedManifest(publishInput()),
            env
        )
        const target = [...env.repo.shards.values()].find(
            (replica) =>
                replica.shardIndex === 1 && replica.peerNodeId === 'node-c'
        )
        expect(target).toBeDefined()
        if (target === undefined) return
        env.repo.shards.set(
            `${target.manifestId}:${String(target.shardIndex)}:${target.peerNodeId}`,
            { ...target, status: 'corrupt' }
        )
        const result = await run(
            service.repairShards(published.manifest.id),
            env
        )
        expect(result.repaired).toBe(1)
        expect(result.jobs).toHaveLength(1)
        expect(result.jobs[0]).toMatchObject({
            shardIndex: 1,
            sourcePeerId: 'node-b',
            targetPeerId: 'node-c',
            status: 'completed',
            attempts: 1,
        })
        const repairedTarget = result.replicas.find(
            (replica) =>
                replica.shardIndex === 1 && replica.peerNodeId === 'node-c'
        )
        expect(repairedTarget?.status).toBe('stored')
        expect(repairedTarget?.attempts).toBe(target.attempts + 1)
        expect(
            env.mesh.fetchCalls.some(
                (call) => call.peerNodeId === 'node-b' && call.shardIndex === 1
            )
        ).toBe(true)
        expect(
            env.mesh.sendCalls.some(
                (call) => call.peerNodeId === 'node-c' && call.shardIndex === 1
            )
        ).toBe(true)
        expect(
            result.jobs[0]?.id === env.repo.jobs.values().next().value?.id
        ).toBe(true)
    })

    it('refuses typed when no healthy source peer exists for a shard', async () => {
        const env = makeEnv()
        const published = await run(
            service.publishSignedManifest(publishInput()),
            env
        )
        for (const [key, replica] of env.repo.shards.entries()) {
            if (replica.shardIndex === 0) {
                env.repo.shards.set(key, { ...replica, status: 'corrupt' })
            }
        }
        let caught: unknown = null
        try {
            await run(service.repairShards(published.manifest.id), env)
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(DrRepairSourceUnavailable)
        expect(caught).toMatchObject({
            shardIndex: 0,
            dependency: 'mesh-peer:shard-0',
            manualPath: DR_REPLICATION_MANUAL_PATH,
        })
        expect(env.mesh.fetchCalls).toHaveLength(0)
    })

    it('fails typed on source fetch refusal and checksum mismatch', async () => {
        const envA = makeEnv()
        const publishedA = await run(
            service.publishSignedManifest(publishInput()),
            envA
        )
        for (const [key, replica] of envA.repo.shards.entries()) {
            if (replica.shardIndex === 1 && replica.peerNodeId === 'node-c') {
                envA.repo.shards.set(key, { ...replica, status: 'missing' })
            }
        }
        envA.mesh.fetchFailures.set('node-b:1', 'peer down')
        await expect(
            run(service.repairShards(publishedA.manifest.id), envA)
        ).rejects.toBeInstanceOf(DrPeerTransferRefused)
        expect(
            [...envA.repo.jobs.values()].some(
                (job) => job.status === 'failed' && job.shardIndex === 1
            )
        ).toBe(true)

        const envB = makeEnv()
        const publishedB = await run(
            service.publishSignedManifest(publishInput()),
            envB
        )
        for (const [key, replica] of envB.repo.shards.entries()) {
            if (replica.shardIndex === 1 && replica.peerNodeId === 'node-c') {
                envB.repo.shards.set(key, { ...replica, status: 'missing' })
            }
        }
        envB.mesh.tamperFetchPeers.add('node-b')
        await expect(
            run(service.repairShards(publishedB.manifest.id), envB)
        ).rejects.toBeInstanceOf(DrShardChecksumMismatch)
        expect(
            [...envB.repo.shards.values()].some(
                (replica) =>
                    replica.peerNodeId === 'node-b' &&
                    replica.shardIndex === 1 &&
                    replica.status === 'corrupt'
            )
        ).toBe(true)
    })
})

describe('DrReplication service — restore attestation', () => {
    it('verifies evidence, signs the canonical statement and persists it verified', async () => {
        const env = makeEnv()
        const published = await run(
            service.publishSignedManifest(publishInput()),
            env
        )
        const manifest = published.manifest.manifest
        const attestation = await run(
            service.attestRestore({
                manifestId: published.manifest.id,
                restoreNodeId: 'node-new',
                drillId: 'drill-1',
                shardChecksums: manifest.body.shards.map((shard) => ({
                    shardIndex: shard.shardIndex,
                    checksum: shard.checksum,
                })),
                startedAt: NOW_ISO,
                finishedAt: LATER_ISO,
                outcome: 'passed',
            }),
            env
        )
        expect(attestation.verified).toBe(true)
        expect(attestation.verifiedAt).toBe(NOW_ISO)
        expect(attestation.status).toBe('passed')
        expect(attestation.attestationHash).toMatch(/^[0-9a-f]{64}$/)
        expect(env.repo.attestations.size).toBe(1)
        const verdict = verifySignedDrRestoreAttestation(
            attestation.attestation,
            {
                expectedManifestHash: manifest.manifestHash,
                expectedRestoreNodeId: 'node-new',
                expectedKeyId: env.signer.keyIdValue,
            }
        )
        expect(verdict.ok).toBe(true)
        const listed = await run(
            service.listAttestations({ manifestId: published.manifest.id }),
            env
        )
        expect(listed).toHaveLength(1)
    })

    it('rejects checksum or shard coverage mismatch without persisting', async () => {
        const env = makeEnv()
        const published = await run(
            service.publishSignedManifest(publishInput()),
            env
        )
        const manifest = published.manifest.manifest
        await expect(
            run(
                service.attestRestore({
                    manifestId: published.manifest.id,
                    restoreNodeId: 'node-new',
                    shardChecksums: manifest.body.shards.map((shard) => ({
                        shardIndex: shard.shardIndex,
                        checksum:
                            shard.shardIndex === 0
                                ? 'f'.repeat(64)
                                : shard.checksum,
                    })),
                    startedAt: NOW_ISO,
                    finishedAt: LATER_ISO,
                    outcome: 'passed',
                }),
                env
            )
        ).rejects.toBeInstanceOf(DrRestoreAttestationInvalid)
        await expect(
            run(
                service.attestRestore({
                    manifestId: published.manifest.id,
                    restoreNodeId: 'node-new',
                    shardChecksums: [
                        {
                            shardIndex: 0,
                            checksum: manifest.body.shards[0]?.checksum ?? '',
                        },
                    ],
                    startedAt: NOW_ISO,
                    finishedAt: LATER_ISO,
                    outcome: 'passed',
                }),
                env
            )
        ).rejects.toBeInstanceOf(DrRestoreAttestationInvalid)
        expect(env.repo.attestations.size).toBe(0)
    })
})

describe('DrReplication service — recovery kits', () => {
    it('splits and seals shares, then recovers the secret at threshold', async () => {
        const env = makeEnv()
        const kit = await run(
            service.createRecoveryKit({
                kitId: 'kit-1',
                threshold: 2,
                totalShares: 3,
                secret: secretBytes,
                custodians: ['alice', 'bob', 'carol'],
                createdBy: 'actor-1',
            }),
            env
        )
        expect(kit.kitId).toBe('kit-1')
        expect(kit.threshold).toBe(2)
        expect(kit.totalShares).toBe(3)
        expect(kit.secretFingerprint).toBe(checksumHex(secretBytes))
        expect(kit.shares).toHaveLength(3)
        expect(kit.shares.map((share) => share.custodian)).toEqual([
            'alice',
            'bob',
            'carol',
        ])
        expect(env.repo.kits.size).toBe(1)
        expect(env.repo.shares.size).toBe(3)
        expect(env.seal.sealCalls).toBe(3)
        for (const share of env.repo.shares.values()) {
            expect(share.shareSealed.startsWith('sealed:')).toBe(true)
            expect(share.shareSealed).not.toContain('<secret>')
            expect(share.shareChecksum).toMatch(/^[0-9a-f]{64}$/)
            expect(JSON.stringify(kit)).not.toContain(share.shareSealed)
        }
        const recovered = await run(
            service.recoverFromKit({ kitId: 'kit-1' }),
            env
        )
        expect(recovered.kitId).toBe('kit-1')
        expect(recovered.secretFingerprint).toBe(checksumHex(secretBytes))
        expect(Array.from(recovered.secret)).toEqual(Array.from(secretBytes))
        expect(recovered.collectedShareIndexes).toEqual([0, 1])
        expect(
            [...env.repo.shares.values()]
                .filter((share) => share.status === 'collected')
                .map((share) => share.shareIndex)
                .sort()
        ).toEqual([0, 1])
        expect(env.seal.openCalls).toBe(2)
    })

    it('refuses below threshold, invalid threshold and tampered shares', async () => {
        const env = makeEnv()
        await expect(
            run(
                service.createRecoveryKit({
                    kitId: 'bad-1',
                    threshold: 1,
                    totalShares: 3,
                    secret: secretBytes,
                    custodians: ['a', 'b', 'c'],
                }),
                env
            )
        ).rejects.toBeInstanceOf(DrRecoveryKitInvalid)
        await expect(
            run(
                service.createRecoveryKit({
                    kitId: 'bad-2',
                    threshold: 4,
                    totalShares: 3,
                    secret: secretBytes,
                    custodians: ['a', 'b', 'c'],
                }),
                env
            )
        ).rejects.toBeInstanceOf(DrRecoveryKitInvalid)
        expect(env.repo.kits.size).toBe(0)

        await run(
            service.createRecoveryKit({
                kitId: 'kit-1',
                threshold: 3,
                totalShares: 3,
                secret: secretBytes,
                custodians: ['alice', 'bob', 'carol'],
            }),
            env
        )
        let caught: unknown = null
        try {
            await run(
                service.recoverFromKit({
                    kitId: 'kit-1',
                    shareIndexes: [0, 1],
                }),
                env
            )
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(DrRecoveryThresholdNotMet)
        expect(caught).toMatchObject({
            kitId: 'kit-1',
            threshold: 3,
            provided: 2,
        })

        const share0 = [...env.repo.shares.values()].find(
            (share) => share.shareIndex === 0
        )
        expect(share0).toBeDefined()
        if (share0 !== undefined) {
            env.repo.shares.set(share0.id, {
                ...share0,
                shareChecksum: '0'.repeat(64),
            })
        }
        await expect(
            run(service.recoverFromKit({ kitId: 'kit-1' }), env)
        ).rejects.toBeInstanceOf(DrRecoveryShareInvalid)
    })

    it('refuses typed and persists nothing when the seal port is unavailable', async () => {
        const env = makeEnv()
        env.seal.available = false
        let caught: unknown = null
        try {
            await run(
                service.createRecoveryKit({
                    kitId: 'kit-1',
                    threshold: 2,
                    totalShares: 3,
                    secret: secretBytes,
                    custodians: ['alice', 'bob', 'carol'],
                }),
                env
            )
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(DrSecretSealUnavailable)
        expect(caught).toMatchObject({
            dependency: 'secret-seal',
            manualPath: DR_REPLICATION_MANUAL_PATH,
        })
        expect(env.repo.kits.size).toBe(0)
        expect(env.repo.shares.size).toBe(0)
    })

    it('rejects invalid custodians, bounds and share counts without persisting anything', async () => {
        const env = makeEnv()
        const invalidInputs = [
            {
                kitId: 'kit-dup',
                threshold: 2,
                totalShares: 3,
                secret: secretBytes,
                custodians: ['alice', ' alice ', 'bob'],
            },
            {
                kitId: 'kit-blank',
                threshold: 2,
                totalShares: 3,
                secret: secretBytes,
                custodians: ['alice', '   ', 'bob'],
            },
            {
                kitId: 'kit-nonstring',
                threshold: 2,
                totalShares: 3,
                secret: secretBytes,
                custodians: ['alice', 42 as never, 'bob'],
            },
            {
                kitId: 'kit-oversized',
                threshold: 2,
                totalShares: 3,
                secret: secretBytes,
                custodians: ['alice', 'b'.repeat(201), 'carol'],
            },
            {
                kitId: 'kit-count',
                threshold: 2,
                totalShares: 3,
                secret: secretBytes,
                custodians: ['alice', 'bob'],
            },
            {
                kitId: 'kit-threshold-frac',
                threshold: 2.5,
                totalShares: 3,
                secret: secretBytes,
                custodians: ['alice', 'bob', 'carol'],
            },
            {
                kitId: 'kit-total-over',
                threshold: 2,
                totalShares: 256,
                secret: secretBytes,
                custodians: [],
            },
        ]
        for (const input of invalidInputs) {
            await expect(
                run(service.createRecoveryKit(input), env)
            ).rejects.toBeInstanceOf(DrRecoveryKitInvalid)
        }
        expect(env.repo.kits.size).toBe(0)
        expect(env.repo.shares.size).toBe(0)
        expect(env.seal.sealCalls).toBe(0)
        expect(env.seal.openCalls).toBe(0)
    })

    it('validates requested share indexes and excludes revoked shares', async () => {
        const env = makeEnv()
        await run(
            service.createRecoveryKit({
                kitId: 'kit-1',
                threshold: 2,
                totalShares: 3,
                secret: secretBytes,
                custodians: ['alice', 'bob', 'carol'],
            }),
            env
        )
        const badRequests: readonly (readonly number[] | readonly unknown[])[] =
            [[0, 0], [0, 7], [-1], [0, 1.5], [0, 255], [0, Number.NaN], ['0']]
        for (const shareIndexes of badRequests) {
            await expect(
                run(
                    service.recoverFromKit({
                        kitId: 'kit-1',
                        shareIndexes: shareIndexes as readonly number[],
                    }),
                    env
                )
            ).rejects.toBeInstanceOf(DrRecoveryShareInvalid)
        }
        await expect(
            run(
                service.recoverFromKit({
                    kitId: 'kit-1',
                    shareIndexes: 'bad' as never,
                }),
                env
            )
        ).rejects.toBeInstanceOf(DrRecoveryShareInvalid)
        expect(env.seal.openCalls).toBe(0)
        expect(
            [...env.repo.shares.values()].every(
                (share) =>
                    share.status === 'active' && share.collectedAt === null
            )
        ).toBe(true)

        await expect(
            run(
                service.recoverFromKit({
                    kitId: 'kit-1',
                    shareIndexes: [0],
                }),
                env
            )
        ).rejects.toBeInstanceOf(DrRecoveryThresholdNotMet)

        for (const [id, share] of env.repo.shares) {
            if (share.shareIndex === 1) {
                env.repo.shares.set(id, { ...share, status: 'revoked' })
            }
        }
        const recovered = await run(
            service.recoverFromKit({ kitId: 'kit-1' }),
            env
        )
        expect(recovered.collectedShareIndexes).toEqual([0, 2])
        expect(
            [...env.repo.shares.values()]
                .filter((share) => share.status === 'collected')
                .map((share) => share.shareIndex)
                .sort()
        ).toEqual([0, 2])
    })
})

describe('DrReplication service — fresh-node restore', () => {
    it('verifies the roster manifest, fetches shards from peers, builds a plan and persists the attestation', async () => {
        const env = makeEnv()
        const published = await run(
            service.publishSignedManifest(publishInput()),
            env
        )
        const result = await run(
            service.freshNodeRestore({
                snapshotId: 'snap-1',
                restoreNodeId: 'node-new',
                drillId: 'drill-1',
                requireAttestation: true,
            }),
            env
        )
        expect(result.status).toBe('restored')
        expect(result.manifestId).toBe(published.manifest.id)
        expect(result.manifestHash).toBe(published.manifest.manifestHash)
        expect(result.fetchedShards.map((shard) => shard.shardIndex)).toEqual([
            0, 1,
        ])
        expect(
            result.fetchedShards.every(
                (shard) =>
                    shard.checksum ===
                    published.manifest.manifest.body.shards.find(
                        (d) => d.shardIndex === shard.shardIndex
                    )?.checksum
            )
        ).toBe(true)
        expect(result.steps.map((step) => step.key)).toContain(
            'verify-manifest'
        )
        expect(result.steps.map((step) => step.key)).toContain(
            'sign-restore-attestation'
        )
        expect(result.checks.map((check) => check.key)).toContain(
            'restore-attestation'
        )
        expect(result.attestation.verified).toBe(true)
        expect(result.attestation.restoreNodeId).toBe('node-new')
        expect(env.repo.attestations.size).toBe(1)
        expect(env.mesh.fetchCalls.length).toBeGreaterThanOrEqual(2)
        const verdict = verifySignedDrRestoreAttestation(
            result.attestation.attestation,
            {
                expectedManifestHash: result.manifestHash,
                expectedRestoreNodeId: 'node-new',
            }
        )
        expect(verdict.ok).toBe(true)
        const byManifestId = await run(
            service.freshNodeRestore({
                manifestId: published.manifest.id,
                restoreNodeId: 'node-new',
            }),
            env
        )
        expect(byManifestId.status).toBe('restored')
    })

    it('refuses a tampered roster manifest with a typed signature failure', async () => {
        const env = makeEnv()
        await run(service.publishSignedManifest(publishInput()), env)
        const key = 'dr.manifest.snap-1'
        const record = env.roster.records.get(key)
        expect(record).toBeDefined()
        if (record === undefined) return
        const manifest = record.manifest
        const body = manifest.body as Record<string, unknown>
        env.roster.records.set(key, {
            ...record,
            manifest: {
                ...manifest,
                body: { ...body, snapshotId: 'snap-tampered' },
            },
        })
        let caught: unknown = null
        try {
            await run(
                service.freshNodeRestore({
                    snapshotId: 'snap-1',
                    restoreNodeId: 'node-new',
                }),
                env
            )
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(DrManifestSignatureInvalid)
        expect(caught).toMatchObject({ snapshotId: 'snap-1' })
    })

    it('names the missing shard when no peer replica is healthy or every peer refuses', async () => {
        const env = makeEnv()
        const published = await run(
            service.publishSignedManifest(publishInput()),
            env
        )
        for (const [key, replica] of env.repo.shards.entries()) {
            if (replica.shardIndex === 1) {
                env.repo.shards.set(key, { ...replica, status: 'missing' })
            }
        }
        let caught: unknown = null
        try {
            await run(
                service.freshNodeRestore({
                    snapshotId: 'snap-1',
                    restoreNodeId: 'node-new',
                }),
                env
            )
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(DrShardMissing)
        expect(caught).toMatchObject({
            shardIndex: 1,
            dependency: 'mesh-peer:shard-1',
            manualPath: DR_REPLICATION_MANUAL_PATH,
        })

        const env2 = makeEnv()
        await run(service.publishSignedManifest(publishInput()), env2)
        env2.mesh.fetchFailures.set('node-b', 'peer down')
        env2.mesh.fetchFailures.set('node-c', 'peer down')
        let caught2: unknown = null
        try {
            await run(
                service.freshNodeRestore({
                    snapshotId: 'snap-1',
                    restoreNodeId: 'node-new',
                }),
                env2
            )
        } catch (error) {
            caught2 = error
        }
        expect(caught2).toBeInstanceOf(DrShardMissing)
        expect(caught2).toMatchObject({
            shardIndex: 0,
            peerNodeId: 'node-c',
        })
        expect(env.repo.attestations.size).toBe(0)
        expect(published.manifest.id).toBeTruthy()
    })

    it('refuses typed when the roster manifest is missing or tampered', async () => {
        const env = makeEnv()
        await run(service.publishSignedManifest(publishInput()), env)
        env.roster.records.clear()
        await expect(
            run(
                service.freshNodeRestore({
                    snapshotId: 'snap-1',
                    restoreNodeId: 'node-new',
                }),
                env
            )
        ).rejects.toBeInstanceOf(DrManifestNotFound)
    })
})

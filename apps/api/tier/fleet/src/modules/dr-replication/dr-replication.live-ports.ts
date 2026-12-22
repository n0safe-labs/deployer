import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    drSnapshotManifests,
    type DrSnapshotManifestRow,
} from '@deployer/schema/global/fleet/dr-replication'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    DR_REPLICATION_MANUAL_PATH,
    DrRosterUnavailable,
} from './dr-replication.errors'
import {
    type DrManifestRecord,
    type DrMeshPeerTransferPortShape,
    type DrPeerFetchShardInput,
    type DrPeerSendShardInput,
    type DrPeerTransferResult,
    type DrRosterManifestPortShape,
    type DrRosterManifestRecord,
    type DrSignerPortShape,
} from './dr-replication.ports'
import {
    checksumHex,
    publicKeyKeyId,
    signEd25519,
    verifyEd25519,
} from './dr-replication.rules'

type Ed25519Pair = {
    readonly privateKey: string
    readonly publicKey: string
}

function loadSignerPair(): Ed25519Pair {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime signer key override, not a build input
    const configured = process.env.DEPLOYER_DR_SIGNING_PRIVATE_KEY_PEM
    if (configured !== undefined && configured.trim().length > 0) {
        const privateKey = configured.replace(/\\n/g, '\n').trim()
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime signer key override, not a build input
        const configuredPublic = process.env.DEPLOYER_DR_SIGNING_PUBLIC_KEY_PEM
        const publicKey =
            configuredPublic !== undefined && configuredPublic.trim().length > 0
                ? configuredPublic.replace(/\\n/g, '\n').trim()
                : createPublicKey(privateKey).export({
                      type: 'spki',
                      format: 'pem',
                  })
        return { privateKey, publicKey }
    }
    const generated = generateKeyPairSync('ed25519')
    return {
        privateKey: generated.privateKey.export({
            type: 'pkcs8',
            format: 'pem',
        }),
        publicKey: generated.publicKey.export({ type: 'spki', format: 'pem' }),
    }
}

/**
 * Live Ed25519 DR signer. Operators configure a persistent key through
 * `DEPLOYER_DR_SIGNING_PRIVATE_KEY_PEM`; without it the process generates an
 * ephemeral key so manifests cannot be verified across a restart (documented
 * degraded deployment path).
 */
export class LiveDrSignerPort implements DrSignerPortShape {
    private readonly pair = loadSignerPair()
    private readonly keyIdValue = publicKeyKeyId(this.pair.publicKey)

    sign(message: string) {
        return Effect.sync(() => signEd25519(this.pair.privateKey, message))
    }

    verify(input: {
        readonly message: string
        readonly signature: string
        readonly publicKeyPem: string
    }) {
        return Effect.sync(() =>
            verifyEd25519(input.publicKeyPem, input.message, input.signature)
        )
    }

    keyId() {
        return Effect.sync(() => this.keyIdValue)
    }

    publicKey() {
        return Effect.sync(() => this.pair.publicKey)
    }
}

function toManifestRecord(row: DrSnapshotManifestRow): DrManifestRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        snapshotId: row.snapshotId,
        sourceNodeId: row.sourceNodeId,
        manifest: row.manifest,
        manifestHash: row.manifestHash,
        signature: row.signature,
        signerKeyId: row.signerKeyId,
        signerPublicKey: row.signerPublicKey,
        rosterSettingKey: row.rosterSettingKey,
        status: row.status,
        createdBy: row.createdBy,
        rowVersion: row.rowVersion,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function rosterFailure(
    operation: 'publish' | 'read',
    reason: string
): DrRosterUnavailable {
    return new DrRosterUnavailable({
        operation,
        dependency: 'roster-manifest',
        manualPath: DR_REPLICATION_MANUAL_PATH,
        reason,
    })
}

/**
 * Persists and reads the signed manifest roster record through the global
 * `dr_snapshot_manifests` table, scoped by organization.
 */
export class DbDrRosterManifestPort implements DrRosterManifestPortShape {
    constructor(private readonly database: GlobalDatabaseServiceShape) {}

    publish(input: {
        readonly organizationId: string
        readonly record: DrRosterManifestRecord
    }) {
        const { database } = this
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const [row] = await database.db
                    .select()
                    .from(drSnapshotManifests)
                    .where(
                        and(
                            eq(
                                drSnapshotManifests.organizationId,
                                input.organizationId
                            ),
                            eq(
                                drSnapshotManifests.snapshotId,
                                input.record.snapshotId
                            )
                        )
                    )
                    .limit(1)
                signal.throwIfAborted()
                if (row === undefined) {
                    throw new Error(
                        `Manifest ${input.record.snapshotId} was not persisted before roster publish`
                    )
                }
                if (
                    row.rosterSettingKey !== null &&
                    row.rosterSettingKey !== input.record.key
                ) {
                    throw new Error(
                        `Manifest ${input.record.snapshotId} is bound to roster key ${row.rosterSettingKey}, not ${input.record.key}`
                    )
                }
                return toManifestRecord(row)
            },
            catch: (cause) =>
                rosterFailure(
                    'publish',
                    cause instanceof Error
                        ? cause.message
                        : 'The signed manifest could not be published to the roster.'
                ),
        }).pipe(Effect.asVoid)
    }

    read(input: {
        readonly organizationId: string
        readonly snapshotId: string
        readonly key: string
    }) {
        const { database } = this
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const [row] = await database.db
                    .select()
                    .from(drSnapshotManifests)
                    .where(
                        and(
                            eq(
                                drSnapshotManifests.organizationId,
                                input.organizationId
                            ),
                            eq(
                                drSnapshotManifests.snapshotId,
                                input.snapshotId
                            ),
                            eq(drSnapshotManifests.rosterSettingKey, input.key)
                        )
                    )
                    .limit(1)
                signal.throwIfAborted()
                if (row === undefined) return null
                return {
                    key: row.rosterSettingKey ?? input.key,
                    snapshotId: row.snapshotId,
                    schemaVersion: 1 as const,
                    manifestHash: row.manifestHash,
                    signature: row.signature,
                    signerKeyId: row.signerKeyId,
                    manifest: row.manifest,
                } satisfies DrRosterManifestRecord
            },
            catch: (cause) =>
                rosterFailure(
                    'read',
                    cause instanceof Error
                        ? cause.message
                        : 'The signed manifest roster record could not be read.'
                ),
        })
    }
}

function safeSegment(value: string): string {
    const trimmed = value.trim()
    const safe = trimmed.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 160)
    if (safe.length === 0 || safe === '.' || safe === '..') {
        return createHash('sha256').update(trimmed, 'utf8').digest('hex')
    }
    return safe
}

/**
 * Durable shard transfer adapter backed by an operator-mounted shared directory
 * (`DEPLOYER_DR_SHARD_DIR`, else `<NODE_AGENT_DATA_DIR>/dr-shards`). It verifies
 * every payload's checksum and never reports a missing shard as stored; a real
 * multi-host deployment mounts this directory on the peer transfer layer.
 */
export class FileDrMeshPeerTransferPort implements DrMeshPeerTransferPortShape {
    private readonly root: string

    constructor(root?: string) {
        this.root =
            root ??
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime shard directory override, not a build input
            process.env.DEPLOYER_DR_SHARD_DIR ??
            join(process.env.NODE_AGENT_DATA_DIR ?? '.deployer', 'dr-shards')
    }

    private filePath(
        peerNodeId: string,
        manifestId: string,
        shardIndex: number
    ): string {
        return join(
            this.root,
            safeSegment(peerNodeId),
            `${safeSegment(manifestId)}-${String(shardIndex)}.bin`
        )
    }

    sendShard(
        input: DrPeerSendShardInput
    ): Effect.Effect<DrPeerTransferResult> {
        return Effect.sync(() => {
            try {
                if (input.peerNodeId.trim().length === 0) {
                    return {
                        ok: false as const,
                        peerNodeId: input.peerNodeId,
                        shardIndex: input.shardIndex,
                        code: 'peer_unreachable' as const,
                        reason: 'A peer node id is required to store a shard',
                        dependency: `mesh-peer:${input.peerNodeId}`,
                        manualPath: DR_REPLICATION_MANUAL_PATH,
                    }
                }
                const path = this.filePath(
                    input.peerNodeId,
                    input.manifestId,
                    input.shardIndex
                )
                mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
                writeFileSync(path, input.bytes, { mode: 0o600 })
                return {
                    ok: true as const,
                    peerNodeId: input.peerNodeId,
                    shardIndex: input.shardIndex,
                    checksum: checksumHex(input.bytes),
                    sizeBytes: input.bytes.byteLength,
                }
            } catch (cause) {
                return {
                    ok: false as const,
                    peerNodeId: input.peerNodeId,
                    shardIndex: input.shardIndex,
                    code: 'transfer_refused' as const,
                    reason:
                        cause instanceof Error
                            ? cause.message
                            : 'The shard could not be written to peer storage',
                    dependency: `mesh-peer:${input.peerNodeId}`,
                    manualPath: DR_REPLICATION_MANUAL_PATH,
                }
            }
        })
    }

    fetchShard(
        input: DrPeerFetchShardInput
    ): Effect.Effect<DrPeerTransferResult> {
        return Effect.sync(() => {
            try {
                const path = this.filePath(
                    input.peerNodeId,
                    input.manifestId,
                    input.shardIndex
                )
                if (!existsSync(path)) {
                    return {
                        ok: false as const,
                        peerNodeId: input.peerNodeId,
                        shardIndex: input.shardIndex,
                        code: 'shard_not_found' as const,
                        reason: `Shard ${String(input.shardIndex)} is not stored on peer ${input.peerNodeId}`,
                        dependency: `mesh-peer:${input.peerNodeId}`,
                        manualPath: DR_REPLICATION_MANUAL_PATH,
                    }
                }
                const bytes = new Uint8Array(readFileSync(path))
                const checksum = checksumHex(bytes)
                if (checksum !== input.checksum) {
                    return {
                        ok: false as const,
                        peerNodeId: input.peerNodeId,
                        shardIndex: input.shardIndex,
                        code: 'checksum_mismatch' as const,
                        reason: `Stored shard ${String(input.shardIndex)} checksum does not match the manifest`,
                        dependency: `mesh-peer:${input.peerNodeId}`,
                        manualPath: DR_REPLICATION_MANUAL_PATH,
                    }
                }
                return {
                    ok: true as const,
                    peerNodeId: input.peerNodeId,
                    shardIndex: input.shardIndex,
                    checksum,
                    sizeBytes: bytes.byteLength,
                    bytes,
                }
            } catch (cause) {
                return {
                    ok: false as const,
                    peerNodeId: input.peerNodeId,
                    shardIndex: input.shardIndex,
                    code: 'peer_unreachable' as const,
                    reason:
                        cause instanceof Error
                            ? cause.message
                            : 'The peer shard could not be read',
                    dependency: `mesh-peer:${input.peerNodeId}`,
                    manualPath: DR_REPLICATION_MANUAL_PATH,
                }
            }
        })
    }
}

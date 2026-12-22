import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    nodeTelemetryIdempotencyKeyFor,
    type NodeTelemetryPayload,
} from '@deployer/fleet-contracts/modules/node-telemetry/schemas'
import type {
    NodeTelemetryIngestRow,
    NodeTelemetrySnapshotRow,
} from '@deployer/schema/global/fleet/node-telemetry'

import {
    FleetInvalid,
    FleetNotFound,
    FleetUnauthorized,
} from '@/core/fleet.errors'

import { FleetDatabasePort } from '../fleet/repositories/fleet.repository'

import {
    NodeTelemetryRepository,
    type NodeTelemetryAgentActor,
    type NodeTelemetryRepositoryShape,
} from './node-telemetry.ports'
import { payloadHashOf } from './node-telemetry.rules'
import { NodeTelemetryServiceImpl } from './node-telemetry.service'

const NOW = new Date('2026-12-16T12:00:00.000Z')
const ORG_A = 'org-a'
const ORG_B = 'org-b'

const actor = (
    overrides: Partial<NodeTelemetryAgentActor> = {}
): NodeTelemetryAgentActor => ({
    source: 'node-agent',
    subject: 'node-1',
    deliveryId: ORG_A,
    aud: 'fleet',
    ...overrides,
})

function payload(
    overrides: Partial<NodeTelemetryPayload> = {}
): NodeTelemetryPayload {
    return {
        schemaVersion: 1,
        source: 'node-agent',
        nodeId: 'node-1',
        agentVersion: 'agent:v1',
        collectedAt: NOW.toISOString(),
        cpu: {
            model: 'Example CPU',
            logicalCount: 8,
            physicalCount: 4,
            unavailableReason: null,
        },
        memory: {
            totalBytes: 16_000_000_000,
            availableBytes: 8_000_000_000,
            unavailableReason: null,
        },
        disks: {
            devices: [
                {
                    device: '/dev/sda1',
                    mountPoint: '/',
                    filesystem: 'ext4',
                    totalBytes: 100_000_000_000,
                    availableBytes: 40_000_000_000,
                    usedBytes: 60_000_000_000,
                },
            ],
            totalBytes: 100_000_000_000,
            availableBytes: 40_000_000_000,
            unavailableReason: null,
        },
        os: {
            name: 'linux',
            version: '6.8.0',
            kernel: '6.8.0',
            arch: 'x64',
            unavailableReason: null,
        },
        gpus: {
            available: false,
            reason: 'No GPU probe source exists on this host',
            devices: [],
        },
        network: {
            interfaces: [
                {
                    name: 'eth0',
                    addresses: ['10.0.0.2'],
                    mac: '00:11:22:33:44:55',
                    internal: false,
                    up: true,
                },
            ],
            unavailableReason: null,
        },
        redactedFields: [],
        ...overrides,
    }
}

function ingestInput(overrides: Partial<NodeTelemetryPayload> = {}) {
    const body = payload(overrides)
    const hash = payloadHashOf(body)
    return {
        idempotencyKey: nodeTelemetryIdempotencyKeyFor(hash),
        payload: body,
    }
}

class FakeRepository {
    readonly nodes = new Map<
        string,
        {
            nodeId: string
            status: 'active' | 'suspect' | 'draining' | 'revoked'
        }
    >()
    readonly snapshots: NodeTelemetrySnapshotRow[] = []
    readonly ingests: NodeTelemetryIngestRow[] = []
    private seq = 0

    constructor() {
        this.nodes.set('node-1', { nodeId: 'node-1', status: 'active' })
        this.nodes.set('node-revoked', {
            nodeId: 'node-revoked',
            status: 'revoked',
        })
    }

    shape(): NodeTelemetryRepositoryShape {
        return {
            findNodeByNodeId: (nodeId) =>
                Effect.succeed(this.nodes.get(nodeId) ?? null),
            findSnapshotByIdempotencyKey: (organizationId, idempotencyKey) =>
                Effect.succeed(
                    this.snapshots.find(
                        (row) =>
                            row.organizationId === organizationId &&
                            row.idempotencyKey === idempotencyKey
                    ) ?? null
                ),
            findLatestSnapshot: (organizationId, nodeId) =>
                Effect.succeed(
                    [...this.snapshots]
                        .filter(
                            (row) =>
                                row.organizationId === organizationId &&
                                row.nodeId === nodeId
                        )
                        .sort(
                            (a, b) =>
                                b.receivedAt.getTime() - a.receivedAt.getTime()
                        )[0] ?? null
                ),
            listSnapshots: (organizationId, nodeId, limit) =>
                Effect.succeed(
                    [...this.snapshots]
                        .filter(
                            (row) =>
                                row.organizationId === organizationId &&
                                row.nodeId === nodeId
                        )
                        .sort(
                            (a, b) =>
                                b.receivedAt.getTime() - a.receivedAt.getTime()
                        )
                        .slice(0, limit)
                ),
            existsSnapshotOutsideOrganization: (organizationId, nodeId) =>
                Effect.succeed(
                    this.snapshots.some(
                        (row) =>
                            row.nodeId === nodeId &&
                            row.organizationId !== organizationId
                    )
                ),
            insertSnapshot: (values) => {
                const conflict = this.snapshots.some(
                    (row) =>
                        (row.organizationId === values.organizationId &&
                            row.idempotencyKey === values.idempotencyKey) ||
                        (row.organizationId === values.organizationId &&
                            row.nodeId === values.nodeId &&
                            row.collectedAt.getTime() ===
                                values.collectedAt.getTime() &&
                            row.payloadHash === values.payloadHash)
                )
                if (conflict) return Effect.succeed(null)
                const row: NodeTelemetrySnapshotRow = {
                    id: `00000000-0000-4000-8000-${String(this.seq + 1).padStart(12, '0')}`,
                    organizationId: values.organizationId,
                    nodeId: values.nodeId,
                    agentIdentity: values.agentIdentity,
                    source: values.source ?? 'node-agent',
                    schemaVersion: values.schemaVersion,
                    agentVersion: values.agentVersion,
                    collectedAt: values.collectedAt,
                    receivedAt: values.receivedAt ?? NOW,
                    staleAfter: values.staleAfter,
                    expiresAt: values.expiresAt,
                    payloadHash: values.payloadHash,
                    payloadBytes: values.payloadBytes,
                    idempotencyKey: values.idempotencyKey,
                    payload: values.payload,
                    cpu: values.cpu,
                    memory: values.memory,
                    disks: values.disks,
                    os: values.os,
                    gpus: values.gpus,
                    networkInterfaces: values.networkInterfaces,
                    redactedFields: values.redactedFields ?? [],
                }
                this.snapshots.push(row)
                return Effect.succeed(row)
            },
            insertIngest: (values) => {
                this.seq += 1
                const row: NodeTelemetryIngestRow = {
                    id: `ingest-${String(this.seq)}`,
                    organizationId: values.organizationId ?? null,
                    nodeId: values.nodeId ?? null,
                    agentIdentity: values.agentIdentity ?? null,
                    payloadHash: values.payloadHash ?? null,
                    idempotencyKey: values.idempotencyKey ?? null,
                    outcome: values.outcome,
                    refusalCode: values.refusalCode ?? null,
                    reason: values.reason ?? null,
                    redactedFields: values.redactedFields ?? [],
                    payloadBytes: values.payloadBytes ?? null,
                    snapshotId: values.snapshotId ?? null,
                    receivedAt: NOW,
                }
                this.ingests.push(row)
                return Effect.succeed(row)
            },
        }
    }
}

function harness(options: { now?: () => Date; ttlMs?: number } = {}) {
    const repository = new FakeRepository()
    const service = new NodeTelemetryServiceImpl(repository.shape(), options)
    const run = <A, E>(effect: Effect.Effect<A, E, FleetDatabasePort>) =>
        Effect.runPromise(
            effect.pipe(Effect.provideService(FleetDatabasePort, {} as never))
        )
    return { repository, service, run }
}

describe('node telemetry ingest', () => {
    it('persists a measured snapshot and is idempotent for the same key/hash', async () => {
        const h = harness()
        const input = ingestInput()
        const first = await h.run(h.service.ingest(actor(), input))

        expect(first.duplicate).toBe(false)
        expect(first.nodeId).toBe('node-1')
        expect(h.repository.snapshots).toHaveLength(1)
        expect(h.repository.snapshots[0]).toMatchObject({
            organizationId: ORG_A,
            nodeId: 'node-1',
            agentIdentity: 'system-actor:node-agent:node-1',
            source: 'node-agent',
            schemaVersion: 1,
            payloadBytes: expect.any(Number),
        })
        expect(h.repository.ingests.map((row) => row.outcome)).toEqual([
            'accepted',
        ])

        const duplicate = await h.run(h.service.ingest(actor(), input))
        expect(duplicate.duplicate).toBe(true)
        expect(duplicate.snapshotId).toBe(first.snapshotId)
        expect(h.repository.snapshots).toHaveLength(1)
        expect(h.repository.ingests.map((row) => row.outcome)).toEqual([
            'accepted',
            'duplicate',
        ])
    })

    it('refuses a payload node that differs from the authenticated node and audits it', async () => {
        const h = harness()
        await expect(
            h.run(h.service.ingest(actor(), ingestInput({ nodeId: 'node-2' })))
        ).rejects.toBeInstanceOf(FleetUnauthorized)
        expect(h.repository.snapshots).toHaveLength(0)
        expect(h.repository.ingests).toHaveLength(1)
        expect(h.repository.ingests[0]).toMatchObject({
            outcome: 'rejected',
            refusalCode: 'identity_mismatch',
            nodeId: 'node-1',
        })
    })

    it('refuses a non-node-agent system claim', async () => {
        const h = harness()
        await expect(
            h.run(
                h.service.ingest(
                    actor({ source: 'bff-inbound-webhooks' }),
                    ingestInput()
                )
            )
        ).rejects.toBeInstanceOf(FleetUnauthorized)
        expect(h.repository.ingests[0]?.refusalCode).toBe(
            'agent_identity_invalid'
        )
    })

    it('refuses an unknown or revoked node with typed errors', async () => {
        const h = harness()
        await expect(
            h.run(
                h.service.ingest(
                    actor({ subject: 'missing-node' }),
                    ingestInput({ nodeId: 'missing-node' })
                )
            )
        ).rejects.toBeInstanceOf(FleetNotFound)

        const revoked = await h
            .run(
                h.service.ingest(
                    actor({ subject: 'node-revoked' }),
                    ingestInput({ nodeId: 'node-revoked' })
                )
            )
            .catch((error: unknown) => error)
        expect(revoked).toBeDefined()
        expect((revoked as { _tag?: string })._tag).toBe('FleetConflict')
    })

    it('refuses malformed, unknown-field, oversized-string and oversized payloads', async () => {
        const h = harness()
        const malformed = {
            idempotencyKey: nodeTelemetryIdempotencyKeyFor('a'.repeat(64)),
            payload: { ...payload(), unexpected: 'field' },
        }
        await expect(
            h.run(h.service.ingest(actor(), malformed as never))
        ).rejects.toBeInstanceOf(FleetInvalid)

        const oversizedString = ingestInput({
            agentVersion: 'x'.repeat(200),
        })
        await expect(
            h.run(h.service.ingest(actor(), oversizedString))
        ).rejects.toBeInstanceOf(FleetInvalid)

        const oversized = ingestInput()
        const huge = {
            ...oversized,
            payload: {
                ...oversized.payload,
                junk: 'x'.repeat(300_000),
            },
        }
        await expect(
            h.run(h.service.ingest(actor(), huge as never))
        ).rejects.toBeInstanceOf(FleetInvalid)
        expect(h.repository.ingests.at(-1)?.refusalCode).toBe(
            'payload_too_large'
        )
        expect(h.repository.snapshots).toHaveLength(0)
    })

    it('refuses a mismatched idempotency key', async () => {
        const h = harness()
        const input = ingestInput()
        await expect(
            h.run(
                h.service.ingest(actor(), {
                    ...input,
                    idempotencyKey: nodeTelemetryIdempotencyKeyFor(
                        'b'.repeat(64)
                    ),
                })
            )
        ).rejects.toBeInstanceOf(FleetInvalid)
        expect(h.repository.ingests[0]?.refusalCode).toBe(
            'idempotency_key_mismatch'
        )
    })

    it('strips and records secret-bearing keys before persisting', async () => {
        const h = harness()
        const base = payload()
        const withSecrets = {
            ...base,
            apiKey: 'super-secret',
            cpu: { ...base.cpu, token: 'another-secret' },
        }
        const hash = payloadHashOf({
            ...base,
            cpu: base.cpu,
            redactedFields: ['apiKey', 'cpu.token'],
        })
        const result = await h.run(
            h.service.ingest(actor(), {
                idempotencyKey: nodeTelemetryIdempotencyKeyFor(hash),
                payload: withSecrets,
            })
        )
        expect(result.redactedFields).toEqual(['apiKey', 'cpu.token'])
        const stored = h.repository.snapshots[0]
        expect(stored?.redactedFields).toEqual(['apiKey', 'cpu.token'])
        expect(JSON.stringify(stored?.payload)).not.toContain('super-secret')
        expect(JSON.stringify(stored?.payload)).not.toContain('another-secret')
        expect(h.repository.ingests[0]?.redactedFields).toEqual([
            'apiKey',
            'cpu.token',
        ])
    })
})

describe('node telemetry reads and staleness', () => {
    it('reports unknown (not fresh or healthy) when no snapshot exists', async () => {
        const h = harness()
        const read = await h.run(h.service.read(ORG_A, 'node-1'))
        expect(read.availability).toBe('unknown')
        expect(read.freshness).toBe('unknown')
        expect(read.snapshot).toBeNull()
        expect(read.sourceAgent).toBeNull()
        expect(read.observedAt).toBeNull()
        expect(read.receivedAt).toBeNull()
        expect(read.staleReason).toContain('No hardware telemetry snapshot')
        const recent = await h.run(h.service.snapshots(ORG_A, 'node-1'))
        expect(recent.availability).toBe('unknown')
        expect(recent.items).toEqual([])
    })

    it('is Fresh for a current snapshot and Stale past the TTL', async () => {
        let nowMs = NOW.getTime()
        const h = harness({ now: () => new Date(nowMs) })
        await h.run(h.service.ingest(actor(), ingestInput()))

        const fresh = await h.run(h.service.read(ORG_A, 'node-1'))
        expect(fresh.availability).toBe('inventory')
        expect(fresh.freshness).toBe('fresh')
        expect(fresh.staleReason).toBeNull()
        expect(fresh.observedAt).toBe(NOW.toISOString())
        expect(fresh.receivedAt).toBe(NOW.toISOString())
        expect(fresh.sourceAgent).toEqual({
            identity: 'system-actor:node-agent:node-1',
            version: 'agent:v1',
            source: 'node-agent',
        })
        expect(fresh.snapshot?.cpu.model).toBe('Example CPU')
        expect(fresh.snapshot?.gpus).toEqual({
            available: false,
            reason: 'No GPU probe source exists on this host',
            devices: [],
        })

        nowMs += 20 * 60 * 1000
        const stale = await h.run(h.service.read(ORG_A, 'node-1'))
        expect(stale.availability).toBe('inventory')
        expect(stale.freshness).toBe('stale')
        expect(stale.staleReason).toContain('stale')
        expect(stale.snapshot?.id).toBe(fresh.snapshot?.id)

        const recent = await h.run(h.service.snapshots(ORG_A, 'node-1'))
        expect(recent.items[0]).toMatchObject({
            id: fresh.snapshot?.id,
            freshness: 'stale',
        })
    })

    it('rejects cross-tenant reads after a snapshot exists in another organization', async () => {
        const h = harness()
        await h.run(h.service.ingest(actor(), ingestInput()))
        await expect(
            h.run(h.service.read(ORG_B, 'node-1'))
        ).rejects.toBeInstanceOf(FleetNotFound)
        await expect(
            h.run(h.service.snapshots(ORG_B, 'node-1'))
        ).rejects.toBeInstanceOf(FleetNotFound)
    })

    it('refuses reads for an unknown node', async () => {
        const h = harness()
        await expect(
            h.run(h.service.read(ORG_A, 'missing'))
        ).rejects.toBeInstanceOf(FleetNotFound)
    })
})

describe('NodeTelemetryRepository tag', () => {
    it('is a Context service token usable by the module', () => {
        expect(NodeTelemetryRepository.key).toBe(
            'fleet/NodeTelemetryRepository'
        )
    })
})

describe('node telemetry ingest audit', () => {
    it('persists accepted, duplicate and rejected outcomes with bounded reasons', async () => {
        const h = harness()
        await h.run(h.service.ingest(actor(), ingestInput()))
        await h.run(h.service.ingest(actor(), ingestInput()))
        await expect(
            h.run(
                h.service.ingest(actor(), ingestInput({ nodeId: 'node-other' }))
            )
        ).rejects.toBeInstanceOf(FleetUnauthorized)
        expect(h.repository.ingests.map((row) => row.outcome)).toEqual([
            'accepted',
            'duplicate',
            'rejected',
        ])
        for (const row of h.repository.ingests) {
            if (row.reason !== null) {
                expect(row.reason.length).toBeLessThanOrEqual(1000)
            }
        }
    })
})

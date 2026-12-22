import { describe, expect, it } from 'vitest'

import {
    formatTelemetryAge,
    nodeTelemetryPanelState,
    type NodeTelemetryReadView,
    type NodeTelemetrySnapshotView,
} from './node-telemetry-model'

const NOW = '2026-12-16T12:10:00.000Z'

const snapshot: NodeTelemetrySnapshotView = {
    id: '00000000-0000-4000-8000-000000000001',
    nodeId: 'node-1',
    source: 'node-agent',
    schemaVersion: 1,
    agentVersion: 'agent:v1',
    agentIdentity: 'system-actor:node-agent:node-1',
    collectedAt: '2026-12-16T12:00:00.000Z',
    receivedAt: '2026-12-16T12:00:05.000Z',
    staleAfter: '2026-12-16T12:15:00.000Z',
    expiresAt: '2027-01-15T12:00:00.000Z',
    payloadHash: 'a'.repeat(64),
    payloadBytes: 512,
    cpu: {
        model: 'Example CPU',
        logicalCount: 8,
        physicalCount: 4,
        unavailableReason: null,
    },
    memory: {
        totalBytes: 16 * 1024 ** 3,
        availableBytes: 8 * 1024 ** 3,
        unavailableReason: null,
    },
    disks: {
        devices: [
            {
                device: '/dev/sda1',
                mountPoint: '/',
                filesystem: 'ext4',
                totalBytes: 100 * 1024 ** 3,
                availableBytes: 40 * 1024 ** 3,
                usedBytes: 60 * 1024 ** 3,
            },
        ],
        totalBytes: 100 * 1024 ** 3,
        availableBytes: 40 * 1024 ** 3,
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
        reason: 'No GPU probe source is available on this host.',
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
    redactedFields: ['apiKey'],
}

function freshRead(
    over: Partial<NodeTelemetryReadView> = {}
): NodeTelemetryReadView {
    return {
        nodeId: 'node-1',
        availability: 'inventory',
        freshness: 'fresh',
        staleReason: null,
        observedAt: snapshot.collectedAt,
        receivedAt: snapshot.receivedAt,
        staleAfter: snapshot.staleAfter,
        expiresAt: snapshot.expiresAt,
        sourceAgent: {
            identity: snapshot.agentIdentity,
            version: snapshot.agentVersion,
            source: 'node-agent',
        },
        snapshot,
        redactedFields: snapshot.redactedFields,
        ...over,
    }
}

describe('nodeTelemetryPanelState', () => {
    it('maps missing rows to unknown/unavailable copy, never healthy', () => {
        const state = nodeTelemetryPanelState(null, NOW)
        expect(state.state).toBe('unknown')
        expect(state.availability).toBe('unknown')
        expect(state.freshness).toBe('unknown')
        expect(state.headline).toBe('Telemetry unknown')
        expect(state.reason).toContain('No hardware telemetry inventory')
        expect(state.snapshot).toBeNull()
        expect(state.facts).toEqual([])
        expect(JSON.stringify(state).toLowerCase()).not.toContain('healthy')
    })

    it('downgrades an inconsistent fresh+unknown payload to unknown', () => {
        const state = nodeTelemetryPanelState(
            freshRead({ availability: 'unknown' }),
            NOW
        )
        expect(state.state).toBe('unknown')
        expect(state.freshness).toBe('unknown')
        expect(state.snapshot).toBeNull()
        expect(state.facts).toEqual([])
    })

    it('returns fresh facts with collectedAt, source and explicit unavailable GPU reason', () => {
        const state = nodeTelemetryPanelState(freshRead(), NOW)
        expect(state.state).toBe('fresh')
        expect(state.freshness).toBe('fresh')
        expect(state.reason).toBeNull()
        expect(state.observedAt).toBe(snapshot.collectedAt)
        expect(state.receivedAt).toBe(snapshot.receivedAt)
        expect(state.source).toEqual({
            identity: snapshot.agentIdentity,
            version: snapshot.agentVersion,
            source: 'node-agent',
        })
        expect(state.redactedFields).toEqual(['apiKey'])
        const facts = new Map(state.facts.map((fact) => [fact.key, fact]))
        expect(facts.get('cpu')?.value).toBe(
            'Example CPU · 8 logical · 4 physical'
        )
        expect(facts.get('memoryTotal')?.value).toBe('16 GiB')
        expect(facts.get('memoryAvailable')?.value).toBe('8 GiB')
        expect(facts.get('os')?.value).toBe('linux 6.8.0')
        expect(facts.get('kernel')?.value).toBe('6.8.0')
        expect(facts.get('arch')?.value).toBe('x64')
        expect(facts.get('disks')?.value).toContain('100 GiB')
        expect(facts.get('filesystems')?.value).toContain('/ (ext4)')
        expect(facts.get('network')?.value).toContain('eth0: 10.0.0.2')
        expect(facts.get('gpus')?.value).toBeNull()
        expect(facts.get('gpus')?.unknownReason).toContain('No GPU probe')
        expect(JSON.stringify(state).toLowerCase()).not.toContain('healthy')
    })

    it('returns stale state with age and reason while keeping facts visible', () => {
        const state = nodeTelemetryPanelState(
            freshRead({
                freshness: 'stale',
                staleReason:
                    'The last telemetry snapshot is stale: collected 20m ago exceeds the 15 minutes freshness window.',
            }),
            NOW
        )
        expect(state.state).toBe('stale')
        expect(state.availability).toBe('inventory')
        expect(state.freshness).toBe('stale')
        expect(state.headline).toBe('Telemetry stale')
        expect(state.reason).toContain('freshness window')
        expect(state.ageLabel).toBe('10m')
        expect(state.facts.length).toBeGreaterThan(0)
        expect(JSON.stringify(state).toLowerCase()).not.toContain('healthy')
    })

    it('keeps unavailable fields null with their reason rather than zero', () => {
        const partial: NodeTelemetrySnapshotView = {
            ...snapshot,
            cpu: {
                model: null,
                logicalCount: null,
                physicalCount: null,
                unavailableReason: 'CPU facts unavailable.',
            },
            memory: {
                totalBytes: null,
                availableBytes: null,
                unavailableReason: 'Memory facts unavailable.',
            },
            disks: {
                devices: [],
                totalBytes: null,
                availableBytes: null,
                unavailableReason: 'Disk usage facts unavailable.',
            },
            network: {
                interfaces: [],
                unavailableReason: 'Network interface facts unavailable.',
            },
        }
        const state = nodeTelemetryPanelState(
            freshRead({
                snapshot: partial,
                observedAt: partial.collectedAt,
                receivedAt: partial.receivedAt,
            }),
            NOW
        )
        const facts = new Map(state.facts.map((fact) => [fact.key, fact]))
        for (const key of [
            'cpu',
            'memoryTotal',
            'memoryAvailable',
            'disks',
            'filesystems',
            'network',
        ]) {
            expect(facts.get(key)?.value).toBeNull()
            expect(facts.get(key)?.unknownReason).not.toBeNull()
            expect(facts.get(key)?.value).not.toBe('0 B')
        }
    })
})

describe('formatTelemetryAge', () => {
    it('formats seconds, minutes, hours and days', () => {
        expect(formatTelemetryAge(30_000)).toBe('30s')
        expect(formatTelemetryAge(5 * 60_000)).toBe('5m')
        expect(formatTelemetryAge(65 * 60_000)).toBe('1h 5m')
        expect(formatTelemetryAge(26 * 60 * 60_000)).toBe('1d 2h')
    })
})

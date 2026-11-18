import { describe, expect, it } from 'vitest'

import type { DockerContainer, DockerImage } from '@deployer/contracts-entities'

import { deriveAttention, deriveWorkloads, summarizeImages } from './overview'

const container = (over: Partial<DockerContainer> = {}): DockerContainer => ({
    id: 'c-1',
    hash: 'h-1',
    name: 'api',
    projectId: 'p-1',
    serviceId: 's-1',
    stackId: null,
    imageId: null,
    status: 'running',
    health: 'none',
    environment: null,
    cpuPercent: null,
    memoryPercent: null,
    restartCount: 0,
    ports: [],
    networkIds: [],
    volumeIds: [],
    managedBy: 'orphan',
    managedReason: null,
    managedDeploymentId: null,
    managedServiceId: null,
    managedProjectId: null,
    managedImageRef: null,
    managedNetworkMode: null,
    logsStreamId: null,
    startedAt: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...over,
})

const image = (over: Partial<DockerImage> = {}): DockerImage => ({
    id: 'img-1',
    registry: 'docker.io',
    repository: 'acme/api',
    tag: '3.0.0',
    digest: null,
    sizeBytes: 100,
    createdAt: '2026-10-01T00:00:00.000Z',
    lastSeenAt: '2026-10-01T00:00:00.000Z',
    labels: {},
    ...over,
})

describe('deriveAttention', () => {
    it('ranks severity before recency', () => {
        const rows = deriveAttention([
            container({ id: 'warn', name: 'b-warn', restartCount: 2 }),
            container({ id: 'dead', name: 'z-dead', status: 'dead' }),
            container({ id: 'ok', name: 'a-ok' }),
        ])
        expect(rows.map((row) => row.id)).toEqual(['dead', 'warn'])
    })

    it('uses real fields only and caps the list', () => {
        const rows = deriveAttention(
            Array.from({ length: 8 }, (_, i) =>
                container({
                    id: `u-${String(i)}`,
                    name: `u-${String(i)}`,
                    health: 'unhealthy',
                })
            ),
            5
        )
        expect(rows).toHaveLength(5)
        expect(rows[0]?.reason).toBe('Failing its health check')
    })

    it('flags a stopped deployment container, not a sanitized one', () => {
        expect(
            deriveAttention([
                container({
                    status: 'exited',
                    managedBy: 'deployment_service',
                }),
            ])[0]?.reason
        ).toBe('A deployment container is down')
        expect(deriveAttention([container({ status: 'exited' })])).toEqual([])
    })
})

describe('deriveWorkloads', () => {
    it('orders by CPU then memory, keeps null as null', () => {
        const rows = deriveWorkloads([
            container({ id: 'a', name: 'a', cpuPercent: null }),
            container({ id: 'b', name: 'b', cpuPercent: 12 }),
            container({ id: 'c', name: 'c', cpuPercent: 12, memoryPercent: 40 }),
        ])
        expect(rows.map((row) => row.id)).toEqual(['c', 'b', 'a'])
        expect(rows[2]?.cpuPercent).toBeNull()
    })

    it('drops exited and dead containers', () => {
        expect(
            deriveWorkloads([
                container({ id: 'x', status: 'exited' }),
                container({ id: 'y', status: 'dead' }),
            ])
        ).toEqual([])
    })
})

describe('summarizeImages', () => {
    it('sums known sizes and separates untagged images', () => {
        const summary = summarizeImages([
            image({ sizeBytes: 100 }),
            image({ id: 'img-2', tag: null, sizeBytes: 50 }),
            image({ id: 'img-3', sizeBytes: null }),
        ])
        expect(summary.knownBytes).toBe(150)
        expect(summary.danglingCount).toBe(1)
        expect(summary.danglingBytes).toBe(50)
        expect(summary.unknownSizes).toBe(1)
        expect(summary.truncated).toBe(false)
    })

    it('says the sum is a lower bound when the window is partial', () => {
        expect(summarizeImages([image()], 250).truncated).toBe(true)
    })
})

import { describe, expect, it } from 'vitest'

import {
    actionTargets,
    applyLiveMetrics,
    attentionOf,
    fallbackImageRef,
    filterContainerRows,
    formatPorts,
    hasActiveFilters,
    pageOf,
    sortContainerRows,
    summarizeContainers,
} from './container-rows'

import type { ContainerRow } from '../_models/container-list.model'

function row(overrides: Partial<ContainerRow>): ContainerRow {
    return {
        id: 'abc123',
        name: 'web',
        image: 'docker.io/library/nginx:1',
        imageId: null,
        status: 'running',
        health: 'none',
        environment: null,
        managedBy: 'orphan',
        managedDeploymentId: null,
        restartCount: 0,
        startedAt: null,
        cpuPercent: null,
        memoryPercent: null,
        ports: [],
        updatedAt: '2026-01-01T00:00:00Z',
        ...overrides,
    }
}

const NO_FILTER = {
    q: '',
    status: '',
    env: '',
    ownership: '',
    attention: false,
} as const

describe('formatPorts', () => {
    it('shows published and unpublished ports', () => {
        expect(
            formatPorts([
                { containerPort: 80, hostPort: 8080, protocol: 'tcp' },
                { containerPort: 53, hostPort: null, protocol: 'udp' },
            ])
        ).toEqual(['8080→80/tcp', '53/udp'])
    })
})

describe('fallbackImageRef', () => {
    it('shortens sha ids and handles null', () => {
        expect(fallbackImageRef('sha256:0123456789abcdef0123')).toBe(
            'sha256:0123456789ab'
        )
        expect(fallbackImageRef(null)).toBe('unknown image')
    })
})

describe('filterContainerRows', () => {
    const rows = [
        row({ id: 'a', name: 'api', status: 'running', health: 'healthy' }),
        row({
            id: 'b',
            name: 'db',
            status: 'exited',
            managedBy: 'deployment_service',
            environment: 'production',
        }),
        row({ id: 'c', name: 'cache', status: 'running', health: 'unhealthy' }),
    ]
    it('attention keeps only rows that need a look', () => {
        expect(
            filterContainerRows(rows, {
                ...NO_FILTER,
                attention: true,
            }).map((r) => r.id)
        ).toEqual(['b', 'c'])
    })
    it('applies ownership, environment and search', () => {
        expect(
            filterContainerRows(rows, {
                ...NO_FILTER,
                ownership: 'deployment_service',
            }).map((r) => r.id)
        ).toEqual(['b'])
        expect(
            filterContainerRows(rows, {
                ...NO_FILTER,
                env: 'production',
            }).map((r) => r.id)
        ).toEqual(['b'])
        expect(
            filterContainerRows(rows, { ...NO_FILTER, q: ' CAC ' }).map(
                (r) => r.id
            )
        ).toEqual(['c'])
    })
    it('knows when a filter is active', () => {
        expect(hasActiveFilters(NO_FILTER)).toBe(false)
        expect(hasActiveFilters({ ...NO_FILTER, q: 'x' })).toBe(true)
        expect(hasActiveFilters({ ...NO_FILTER, attention: true })).toBe(true)
    })
})

describe('attentionOf', () => {
    it('ranks dead and unhealthy above merely stopped', () => {
        const dead = attentionOf(row({ status: 'dead' }))
        const unhealthy = attentionOf(row({ health: 'unhealthy' }))
        const stopped = attentionOf(row({ status: 'exited' }))
        const healthy = attentionOf(row({ status: 'running' }))
        expect(dead.rank).toBeLessThan(unhealthy.rank)
        expect(unhealthy.rank).toBeLessThan(stopped.rank)
        expect(stopped.rank).toBeLessThan(healthy.rank)
        expect(healthy.reason).toBeNull()
    })
})

describe('sortContainerRows', () => {
    it('puts an unhealthy row before a more recently updated running row', () => {
        const sorted = sortContainerRows(
            [
                row({
                    id: 'fresh',
                    status: 'running',
                    updatedAt: '2026-03-01T00:00:00Z',
                }),
                row({
                    id: 'bad',
                    health: 'unhealthy',
                    updatedAt: '2026-01-01T00:00:00Z',
                }),
            ],
            'attention',
            'asc'
        )
        expect(sorted.map((r) => r.id)).toEqual(['bad', 'fresh'])
    })
    it('keeps unknown resource readings last in both directions', () => {
        const rows = [
            row({ id: 'unknown', cpuPercent: null }),
            row({ id: 'busy', cpuPercent: 80 }),
            row({ id: 'calm', cpuPercent: 5 }),
        ]
        expect(
            sortContainerRows(rows, 'resources', 'desc').map((r) => r.id)
        ).toEqual(['busy', 'calm', 'unknown'])
        expect(
            sortContainerRows(rows, 'resources', 'asc').map((r) => r.id)
        ).toEqual(['calm', 'busy', 'unknown'])
    })
})

describe('pageOf', () => {
    it('slices one page without changing the total', () => {
        const rows = Array.from({ length: 5 }, (_, index) =>
            row({ id: String(index) })
        )
        expect(pageOf(rows, 2, 2).map((r) => r.id)).toEqual(['2', '3'])
        expect(pageOf(rows, 3, 2).map((r) => r.id)).toEqual(['4'])
    })
})

describe('actionTargets', () => {
    const rows = [
        row({ id: 'run', status: 'running' }),
        row({ id: 'off', status: 'exited' }),
        row({ id: 'paused', status: 'paused' }),
    ]
    it('applies the lifecycle rules per action', () => {
        expect(actionTargets('stop', rows).map((r) => r.id)).toEqual([
            'run',
            'paused',
        ])
        expect(actionTargets('restart', rows).map((r) => r.id)).toEqual([
            'run',
            'paused',
        ])
        expect(actionTargets('kill', rows).map((r) => r.id)).toEqual([
            'run',
            'paused',
        ])
        expect(actionTargets('start', rows).map((r) => r.id)).toEqual(['off'])
        expect(actionTargets('pause', rows).map((r) => r.id)).toEqual(['run'])
        expect(actionTargets('unpause', rows).map((r) => r.id)).toEqual([
            'paused',
        ])
        expect(actionTargets('remove', rows)).toHaveLength(3)
    })
})

describe('applyLiveMetrics', () => {
    it('overlays a live reading on a running row only', () => {
        const rows = [
            row({ id: 'run', status: 'running' }),
            row({ id: 'off', status: 'exited', cpuPercent: 3 }),
            row({ id: 'quiet', status: 'running' }),
        ]
        const merged = applyLiveMetrics(
            rows,
            new Map([
                ['run', { cpu: 12, memory: 34 }],
                ['off', { cpu: 99, memory: 99 }],
            ])
        )
        expect(merged[0]?.cpuPercent).toBe(12)
        expect(merged[0]?.memoryPercent).toBe(34)
        // A stopped container has no current reading: its snapshot is not one.
        expect(merged[1]?.cpuPercent).toBe(3)
        // No event means unknown, not zero.
        expect(merged[2]?.cpuPercent).toBeNull()
        expect(merged[2]?.memoryPercent).toBeNull()
    })
})

describe('summarizeContainers', () => {
    it('counts running, stopped and unhealthy', () => {
        expect(
            summarizeContainers([
                row({ status: 'running', health: 'unhealthy' }),
                row({ status: 'exited' }),
                row({ status: 'paused' }),
            ])
        ).toEqual({ total: 3, running: 1, stopped: 1, unhealthy: 1 })
    })
})

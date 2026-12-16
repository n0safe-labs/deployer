import { describe, expect, it } from 'vitest'

import type { SwarmTaskRuntime } from '@deployer/contracts-entities'

import {
    buildTaskHistoryEventRow,
    buildTaskHistoryRows,
    taskHistoryFingerprint,
    type TaskHistorySnapshot,
} from './task-history-mapping'

const NOW = new Date('2026-12-15T10:00:00.000Z')

function task(over: Partial<SwarmTaskRuntime> = {}): SwarmTaskRuntime {
    return {
        id: 'task-1',
        serviceId: 'svc-1',
        nodeId: 'node-1',
        slot: 1,
        state: 'running',
        desiredState: 'running',
        error: null,
        containerId: 'container-1',
        updatedAt: '2026-12-15T09:59:00.000Z',
        serviceName: 'api',
        image: 'api:1',
        ...over,
    }
}

const services = new Map([['svc-1', { name: 'api' }]])

describe('taskHistoryFingerprint', () => {
    it('is stable and changes when an observation field changes', () => {
        const base = taskHistoryFingerprint(task())
        expect(taskHistoryFingerprint(task())).toBe(base)
        expect(taskHistoryFingerprint(task({ state: 'failed' }))).not.toBe(base)
        expect(taskHistoryFingerprint(task({ updatedAt: 'x' }))).not.toBe(base)
    })
})

describe('buildTaskHistoryRows', () => {
    it('records a first observation as observed with null previousState', () => {
        const { rows, nextPrevious } = buildTaskHistoryRows(
            [task({ nodeId: '  node-1  ' })],
            services,
            new Map(),
            NOW
        )

        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            taskId: 'task-1',
            serviceId: 'svc-1',
            serviceName: 'api',
            nodeId: 'node-1',
            state: 'running',
            desiredState: 'running',
            previousState: null,
            eventKind: 'observed',
            source: 'poll',
            image: 'api:1',
            occurredAt: new Date('2026-12-15T09:59:00.000Z'),
            observedAt: NOW,
        })
        expect(nextPrevious.get('task-1')?.state).toBe('running')
    })

    it('treats a blank node tag as null and falls back to now when updatedAt is unparsable', () => {
        const { rows } = buildTaskHistoryRows(
            [task({ nodeId: '   ', serviceId: 'unknown', updatedAt: '' })],
            services,
            new Map(),
            NOW
        )

        expect(rows[0]).toMatchObject({
            nodeId: null,
            serviceName: null,
            occurredAt: NOW,
        })
    })

    it('skips an unchanged task with the same fingerprint', () => {
        const first = buildTaskHistoryRows([task()], services, new Map(), NOW)
        const second = buildTaskHistoryRows(
            [task()],
            services,
            first.nextPrevious,
            new Date(NOW.getTime() + 30_000)
        )

        expect(second.rows).toEqual([])
        expect(second.nextPrevious.get('task-1')?.state).toBe('running')
    })

    it('emits state-change with previousState when state differs', () => {
        const first = buildTaskHistoryRows([task()], services, new Map(), NOW)
        const second = buildTaskHistoryRows(
            [
                task({
                    state: 'failed',
                    error: 'OOM',
                    updatedAt: '2026-12-15T10:00:29.000Z',
                }),
            ],
            services,
            first.nextPrevious,
            new Date(NOW.getTime() + 30_000)
        )

        expect(second.rows).toHaveLength(1)
        expect(second.rows[0]).toMatchObject({
            state: 'failed',
            previousState: 'running',
            eventKind: 'state-change',
            error: 'OOM',
        })
    })

    it('keeps previous state when only updatedAt changes (observed, not state-change)', () => {
        const previous: TaskHistorySnapshot = {
            fingerprint: 'old',
            state: 'running',
            desiredState: 'running',
            error: null,
            containerId: 'container-1',
        }
        const { rows } = buildTaskHistoryRows(
            [task({ state: 'running' })],
            services,
            new Map([['task-1', previous]]),
            NOW
        )

        expect(rows[0]).toMatchObject({
            eventKind: 'observed',
            previousState: 'running',
        })
    })
})

describe('buildTaskHistoryEventRow', () => {
    const event = (over: Record<string, unknown> = {}) => ({
        Type: 'container',
        Action: 'create',
        time: 1_766_300_000,
        id: 'evt-1',
        Actor: {
            ID: 'container-1',
            Attributes: {
                'com.docker.swarm.task.id': 'task-9',
                'com.docker.swarm.service.id': 'svc-1',
                'com.docker.swarm.service.name': 'api',
                'com.docker.swarm.task.slot': '2',
                'com.docker.swarm.node.id': 'node-7',
                image: 'ghcr.io/acme/api:2',
            },
        },
        ...over,
    })

    it('captures a transient task create event with image, node and container attribution', () => {
        const { row } = buildTaskHistoryEventRow({
            event: event(),
            servicesById: services,
            previousByTaskId: new Map(),
            now: NOW,
        })

        expect(row).toMatchObject({
            taskId: 'task-9',
            serviceId: 'svc-1',
            serviceName: 'api',
            nodeId: 'node-7',
            slot: 2,
            state: 'new',
            previousState: null,
            eventKind: 'observed',
            source: 'docker-event',
            image: 'ghcr.io/acme/api:2',
            containerId: 'container-1',
            occurredAt: new Date(1_766_300_000 * 1000),
        })
    })

    it('preserves previousState across start/die events and marks the transition', () => {
        const created = buildTaskHistoryEventRow({
            event: event(),
            servicesById: services,
            previousByTaskId: new Map(),
            now: NOW,
        })
        const started = buildTaskHistoryEventRow({
            event: event({ Action: 'start', id: 'evt-2' }),
            servicesById: services,
            previousByTaskId: created.nextPrevious,
            now: NOW,
        })
        expect(started.row).toMatchObject({
            state: 'running',
            previousState: 'new',
            eventKind: 'state-change',
            image: 'ghcr.io/acme/api:2',
        })
        const died = buildTaskHistoryEventRow({
            event: event({
                Action: 'die',
                id: 'evt-3',
                Actor: {
                    ID: 'container-1',
                    Attributes: {
                        ...event().Actor.Attributes,
                        exitCode: '1',
                    },
                },
            }),
            servicesById: services,
            previousByTaskId: started.nextPrevious,
            now: NOW,
        })
        expect(died.row).toMatchObject({
            state: 'failed',
            previousState: 'running',
            eventKind: 'state-change',
            error: 'exit code 1',
            source: 'docker-event',
        })
    })

    it('ignores events without a swarm task label', () => {
        const result = buildTaskHistoryEventRow({
            event: event({ Actor: { ID: 'container-2', Attributes: {} } }),
            servicesById: services,
            previousByTaskId: new Map(),
            now: NOW,
        })
        expect(result.row).toBeNull()
    })
})

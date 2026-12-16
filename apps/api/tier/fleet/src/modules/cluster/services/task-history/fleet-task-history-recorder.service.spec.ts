import { Effect, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { SwarmTaskRuntime } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import type { NewDockerTaskHistoryRow } from '@deployer/schema/global/runtime/docker-runtime-activity'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FleetTaskHistoryRecorder } from './fleet-task-history-recorder.service'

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

function setup() {
    let tasks: SwarmTaskRuntime[] = [task()]
    let tasksFail = false
    let insertFail = false
    const batches: NewDockerTaskHistoryRow[][] = []
    const attempts: NewDockerTaskHistoryRow[][] = []
    const listTasks = vi.fn(() =>
        tasksFail
            ? Effect.fail(new Error('This node is not a swarm manager'))
            : Effect.succeed(tasks)
    )
    const listServices = vi.fn(() =>
        Effect.succeed([{ id: 'svc-1', name: 'api' }])
    )
    const recordTaskObservations = vi.fn(
        (rows: readonly NewDockerTaskHistoryRow[]) => {
            attempts.push([...rows])
            if (insertFail) return Effect.fail(new Error('db down'))
            batches.push([...rows])
            return Effect.succeed(rows.length)
        }
    )
    const recorder = new FleetTaskHistoryRecorder.live({
        fleet: { listTasks, listServices } as never,
        repo: { recordTaskObservations } as never,
        now: () => new Date(NOW.getTime()),
    })
    const observe = () =>
        Effect.runPromise(
            recorder
                .observeNow()
                .pipe(
                    Effect.provideService(DockerEngine, {} as never),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )
    return {
        recorder,
        observe,
        batches,
        attempts,
        listTasks,
        setTasks: (next: SwarmTaskRuntime[]) => {
            tasks = next
        },
        setTasksFail: (value: boolean) => {
            tasksFail = value
        },
        setInsertFail: (value: boolean) => {
            insertFail = value
        },
    }
}

describe('FleetTaskHistoryRecorder', () => {
    it('records the initial observation and later state transitions, skipping unchanged polls', async () => {
        const harness = setup()

        await harness.observe()
        expect(harness.batches).toHaveLength(1)
        expect(harness.batches[0]?.[0]).toMatchObject({
            taskId: 'task-1',
            serviceName: 'api',
            state: 'running',
            previousState: null,
            eventKind: 'observed',
        })

        harness.setTasks([
            task({
                state: 'failed',
                error: 'task: non-zero exit',
                updatedAt: '2026-12-15T10:00:20.000Z',
            }),
        ])
        await harness.observe()
        expect(harness.batches).toHaveLength(2)
        expect(harness.batches[1]?.[0]).toMatchObject({
            state: 'failed',
            previousState: 'running',
            eventKind: 'state-change',
            error: 'task: non-zero exit',
        })

        // Same tasks again: no repository write.
        await harness.observe()
        expect(harness.batches).toHaveLength(2)
    })

    it('leaves the previous map intact when the task list fails', async () => {
        const harness = setup()
        await harness.observe()

        harness.setTasksFail(true)
        await harness.observe()
        expect(harness.batches).toHaveLength(1)
        expect(harness.listTasks).toHaveBeenCalledTimes(2)

        harness.setTasksFail(false)
        harness.setTasks([
            task({ state: 'shutdown', updatedAt: '2026-12-15T10:01:00.000Z' }),
        ])
        await harness.observe()
        expect(harness.batches).toHaveLength(2)
        expect(harness.batches[1]?.[0]).toMatchObject({
            state: 'shutdown',
            previousState: 'running',
            eventKind: 'state-change',
        })
    })

    it('retries a transition when the repository insert fails', async () => {
        const harness = setup()
        harness.setInsertFail(true)

        await harness.observe()
        expect(harness.batches).toHaveLength(0)
        expect(harness.attempts).toHaveLength(1)
        expect(harness.attempts[0]?.[0]).toMatchObject({
            eventKind: 'observed',
            previousState: null,
        })

        harness.setInsertFail(false)
        await harness.observe()
        expect(harness.batches).toHaveLength(1)
        expect(harness.batches[0]?.[0]).toMatchObject({
            taskId: 'task-1',
            eventKind: 'observed',
        })
    })
})

describe('FleetTaskHistoryRecorder Docker event stream', () => {
    function event(over: Record<string, unknown> = {}) {
        return {
            Type: 'container',
            Action: 'create',
            time: 1_766_300_000,
            id: 'evt-1',
            Actor: {
                ID: 'container-9',
                Attributes: {
                    'com.docker.swarm.task.id': 'task-transient',
                    'com.docker.swarm.service.id': 'svc-1',
                    'com.docker.swarm.service.name': 'api',
                    'com.docker.swarm.task.slot': '1',
                    'com.docker.swarm.node.id': 'node-1',
                    image: 'ghcr.io/acme/api:2',
                },
            },
            ...over,
        }
    }

    function setupStream(events: readonly unknown[], failStream = false) {
        const batches: NewDockerTaskHistoryRow[][] = []
        const listTasks = vi.fn(() =>
            Effect.fail(new Error('polling must not be needed'))
        )
        const listServices = vi.fn(() =>
            Effect.succeed([{ id: 'svc-1', name: 'api' }])
        )
        const recordTaskObservations = vi.fn(
            (rows: readonly NewDockerTaskHistoryRow[]) => {
                batches.push([...rows])
                return Effect.succeed(rows.length)
            }
        )
        const recorder = new FleetTaskHistoryRecorder.live({
            fleet: { listTasks, listServices } as never,
            repo: { recordTaskObservations },
            now: () => new Date(NOW.getTime()),
        })
        const stream = failStream
            ? Stream.fail(new Error('engine stream dropped'))
            : Stream.fromIterable(events as never[])
        const docker = { events: { stream: vi.fn(() => stream) } }
        const observeEvents = () =>
            Effect.runPromise(
                recorder
                    .observeEventStream()
                    .pipe(
                        Effect.provideService(DockerEngine, docker as never),
                        Effect.provideService(DatabasePort, {} as never)
                    )
            )
        return { observeEvents, batches, listTasks, docker }
    }

    it('persists transient task events from the stream with image and previousState, without polling', async () => {
        const harness = setupStream([
            event(),
            event({ Action: 'start', id: 'evt-2', time: 1_766_300_001 }),
            event({ Action: 'die', id: 'evt-3', time: 1_766_300_002 }),
        ])

        await harness.observeEvents()

        expect(harness.listTasks).not.toHaveBeenCalled()
        expect(harness.docker.events.stream).toHaveBeenCalledWith({
            filters: { type: ['container', 'task', 'service'] },
            since: Math.floor(NOW.getTime() / 1000),
        })
        expect(harness.batches.map((batch) => batch[0])).toEqual([
            expect.objectContaining({
                taskId: 'task-transient',
                state: 'new',
                previousState: null,
                eventKind: 'observed',
                source: 'docker-event',
                image: 'ghcr.io/acme/api:2',
                containerId: 'container-9',
                nodeId: 'node-1',
            }),
            expect.objectContaining({
                state: 'running',
                previousState: 'new',
                eventKind: 'state-change',
                image: 'ghcr.io/acme/api:2',
            }),
            expect.objectContaining({
                state: 'shutdown',
                previousState: 'running',
                eventKind: 'state-change',
            }),
        ])
    })

    it('logs a dropped event stream and completes without throwing', async () => {
        const harness = setupStream([], true)
        await expect(harness.observeEvents()).resolves.toBeUndefined()
        expect(harness.batches).toEqual([])
    })
})

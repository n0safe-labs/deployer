import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { nodeAgentLog } from '@/observability/log'

import {
    type ContainerSummary,
    DockerEngine,
    type DockerEngineShape,
    DockerEngineError,
} from '../docker-engine/docker-engine'
import { DoorConverger, resetDoorConvergerLogState } from './door-converger'
import {
    DOOR_HASH_LABEL,
    DOOR_LABEL,
    type NodeDoorsSetting,
} from '../doors.types'

const setting: NodeDoorsSetting = {
    image: 'nginx:alpine',
    network: 'deployer-platform-overlay',
    namePrefix: 'deployer',
    entryPort: 80,
    upstream: 'deployer-traefik',
    lanes: {
        local: { upstreamPort: 8000 },
        private: { upstreamPort: 8001 },
        lan: null,
    },
    rescue: [
        { host: 'api.deployer.localhost', target: 'deployer-api', port: 3005 },
    ],
}

type MutableContainer = {
    -readonly [K in keyof ContainerSummary]: ContainerSummary[K]
}

/** An in-memory engine: the port is a value, so no socket, no docker, no process. */
function memoryEngine() {
    const containers = new Map<string, MutableContainer>()
    const state = {
        network: true,
        portHolder: null as string | null,
        failStart: null as string | null,
        failRemove: null as string | null,
    }
    const counts = { created: 0, removed: 0 }

    const engine: DockerEngineShape = {
        inspectContainer: (name) =>
            Effect.succeed(containers.get(name) ?? null),
        containerStats: () => Effect.succeed({}),
        listContainers: () => Effect.succeed([]),
        containerLogs: () =>
            Effect.succeed(
                (async function* () {
                    /* empty */
                })()
            ),
        execInContainer: () =>
            Effect.succeed({ exitCode: 0, output: '', timedOut: false }),
        swarmNodeId: () => Effect.succeed(null),
        listNetworks: () => Effect.succeed([]),
        listServices: () => Effect.succeed([]),
        listTasks: () => Effect.succeed([]),
        createContainer: (name, spec) =>
            Effect.sync(() => {
                counts.created += 1
                containers.set(name, {
                    id: name,
                    running: false,
                    labels: (spec.Labels ?? {}) as Record<string, string>,
                    networks: [
                        String(
                            (spec.HostConfig as { NetworkMode?: string })
                                .NetworkMode
                        ),
                    ],
                    networkAddresses: {},
                    publishedPorts: ['80/tcp'],
                    health: 'none',
                    healthcheckCommand: null,
                    healthLog: null,
                })
                return name
            }),
        startContainer: (id) => {
            if (state.failStart !== null)
                return Effect.fail(
                    new DockerEngineError({
                        status: 500,
                        message: state.failStart,
                    })
                )
            return Effect.sync(() => {
                const container = containers.get(id)
                if (container !== undefined) container.running = true
            })
        },
        removeContainer: (id) => {
            if (state.failRemove !== null)
                return Effect.fail(
                    new DockerEngineError({
                        status: 500,
                        message: state.failRemove,
                    })
                )
            return Effect.sync(() => {
                counts.removed += 1
                containers.delete(id)
            })
        },
        imageExists: () => Effect.succeed(true),
        pullImage: () => Effect.void,
        networkExists: () => Effect.succeed(state.network),
        findPortHolder: () => Effect.succeed(state.portHolder),
    }

    return { engine, containers, state, counts }
}

const converge = (
    engine: DockerEngineShape,
    plan: NodeDoorsSetting | null,
    mesh: string | null,
    lan: string | null
) =>
    Effect.runPromise(
        new DoorConverger.live()
            .converge(plan, mesh, lan)
            .pipe(Effect.provideService(DockerEngine, engine))
    )

describe('DoorConverger', () => {
    beforeEach(() => {
        resetDoorConvergerLogState()
    })

    afterEach(() => {
        resetDoorConvergerLogState()
        vi.restoreAllMocks()
    })

    it('does nothing before the API published a plan', async () => {
        const fake = memoryEngine()

        expect(await converge(fake.engine, null, '100.88.4.2', null)).toEqual(
            []
        )
        expect(fake.counts.created).toBe(0)
    })

    it('creates the planned doors', async () => {
        const fake = memoryEngine()

        const views = await converge(fake.engine, setting, '100.88.4.2', null)

        expect(views).toEqual([
            {
                lane: 'local',
                container: 'deployer-door-local',
                bindAddress: '127.0.0.1',
                port: 80,
                state: 'running',
                detail: null,
            },
            {
                lane: 'private',
                container: 'deployer-door-private',
                bindAddress: '100.88.4.2',
                port: 80,
                state: 'running',
                detail: null,
            },
        ])
        expect(fake.counts.created).toBe(2)
    })

    it('leaves an intact door alone, and only starts it when it is stopped', async () => {
        const fake = memoryEngine()
        await converge(fake.engine, setting, '100.88.4.2', null)

        await converge(fake.engine, setting, '100.88.4.2', null)
        expect(fake.counts).toEqual({ created: 2, removed: 0 })

        const door = fake.containers.get('deployer-door-local')
        if (door === undefined) throw new Error('door missing')
        door.running = false

        const views = await converge(fake.engine, setting, '100.88.4.2', null)

        expect(views[0]?.state).toBe('running')
        expect(fake.containers.get('deployer-door-local')?.running).toBe(true)
        expect(fake.counts).toEqual({ created: 2, removed: 0 })
    })

    it('recreates a door whose hash matches but that lost its network and published port', async () => {
        const fake = memoryEngine()
        await converge(fake.engine, setting, '100.88.4.2', null)

        const door = fake.containers.get('deployer-door-local')
        if (door === undefined) throw new Error('door missing')
        door.networks = []
        door.publishedPorts = []

        await converge(fake.engine, setting, '100.88.4.2', null)

        expect(fake.counts.created).toBe(3)
        expect(
            fake.containers.get('deployer-door-local')?.publishedPorts
        ).toEqual(['80/tcp'])
    })

    it('waits instead of starting onto a port another container holds', async () => {
        const fake = memoryEngine()
        fake.state.portHolder = 'deployer-traefik'

        const held = await converge(fake.engine, setting, '100.88.4.2', null)

        expect(held.map((view) => view.state)).toEqual(['absent', 'absent'])
        expect(held[0]?.detail).toContain('deployer-traefik')
        expect(fake.counts.created).toBe(0)

        fake.state.portHolder = null
        const released = await converge(
            fake.engine,
            setting,
            '100.88.4.2',
            null
        )

        expect(released.map((view) => view.state)).toEqual([
            'running',
            'running',
        ])
        expect(fake.counts.created).toBe(2)
    })

    it('reports a foreign container squatting a door name and never removes it', async () => {
        const fake = memoryEngine()
        fake.containers.set('deployer-door-local', {
            id: 'x',
            running: true,
            labels: {},
            networks: [],
            networkAddresses: {},
            publishedPorts: [],
            health: 'none',
            healthcheckCommand: null,
            healthLog: null,
        })

        const [local] = await converge(fake.engine, setting, null, null)

        expect(local?.state).toBe('failed')
        expect(local?.detail).toContain('is not a door')
        expect(fake.containers.get('deployer-door-local')?.id).toBe('x')
        expect(fake.counts.removed).toBe(0)
    })

    it('removes its own door when its lane is disabled, and only that one', async () => {
        const fake = memoryEngine()
        await converge(fake.engine, setting, '100.88.4.2', null)

        await converge(
            fake.engine,
            { ...setting, lanes: { ...setting.lanes, private: null } },
            '100.88.4.2',
            null
        )

        expect([...fake.containers.keys()]).toEqual(['deployer-door-local'])
    })

    it('reports a failed start and leaves no container behind', async () => {
        const fake = memoryEngine()
        fake.state.failStart = 'address already in use'

        const views = await converge(fake.engine, setting, null, null)

        expect(views[0]).toMatchObject({
            state: 'failed',
            detail: 'address already in use',
        })
        expect(fake.containers.size).toBe(0)
    })

    it('logs a cleanup failure after a failed start instead of swallowing it', async () => {
        const warn = vi
            .spyOn(nodeAgentLog, 'warn')
            .mockImplementation(() => undefined)
        const fake = memoryEngine()
        fake.state.failStart = 'address already in use'
        fake.state.failRemove = 'engine refused removal'

        const views = await converge(fake.engine, setting, null, null)

        expect(views[0]).toMatchObject({
            state: 'failed',
            detail: 'address already in use',
        })
        const messages = warn.mock.calls.map(([message]) => String(message))
        expect(
            messages.some((message) =>
                message.includes('cleanup after failed start failed')
            )
        ).toBe(true)
        expect(
            messages.some((message) =>
                message.includes('engine refused removal')
            )
        ).toBe(true)
    })

    it('waits for the overlay instead of failing hard', async () => {
        const fake = memoryEngine()
        fake.state.network = false

        const [local] = await converge(fake.engine, setting, null, null)

        expect(local?.state).toBe('absent')
        expect(fake.counts.created).toBe(0)
    })

    it('labels its doors so it only ever touches its own', async () => {
        const fake = memoryEngine()
        await converge(fake.engine, setting, null, null)

        const labels = fake.containers.get('deployer-door-local')?.labels ?? {}

        expect(labels[DOOR_LABEL]).toBe('local')
        expect(labels[DOOR_HASH_LABEL]).toMatch(/^[0-9a-f]{16}$/)
    })

    it('logs creation once and stays quiet on a steady pass', async () => {
        const info = vi
            .spyOn(nodeAgentLog, 'info')
            .mockImplementation(() => undefined)
        const fake = memoryEngine()
        const single = {
            ...setting,
            lanes: { ...setting.lanes, private: null },
        }

        await converge(fake.engine, single, '100.88.4.2', null)
        expect(info).toHaveBeenCalledTimes(1)
        expect(info.mock.calls[0]?.[0]).toContain('created')

        await converge(fake.engine, single, '100.88.4.2', null)
        expect(info).toHaveBeenCalledTimes(1)
    })

    it('logs a port-held wait once and logs recovery', async () => {
        const info = vi
            .spyOn(nodeAgentLog, 'info')
            .mockImplementation(() => undefined)
        const fake = memoryEngine()
        const single = {
            ...setting,
            lanes: { ...setting.lanes, private: null },
        }
        fake.state.portHolder = 'deployer-traefik'

        await converge(fake.engine, single, '100.88.4.2', null)
        await converge(fake.engine, single, '100.88.4.2', null)

        const waits = info.mock.calls.filter(([message]) =>
            String(message).includes('waiting')
        )
        expect(waits).toHaveLength(1)
        expect(String(waits[0]?.[0])).toContain('deployer-traefik')

        fake.state.portHolder = null
        await converge(fake.engine, single, '100.88.4.2', null)

        const recovered = info.mock.calls.filter(([message]) =>
            String(message).includes('recovered')
        )
        expect(recovered).toHaveLength(1)
    })

    it('logs a missing-network wait once and logs recovery', async () => {
        const info = vi
            .spyOn(nodeAgentLog, 'info')
            .mockImplementation(() => undefined)
        const fake = memoryEngine()
        const single = {
            ...setting,
            lanes: { ...setting.lanes, private: null },
        }
        fake.state.network = false

        await converge(fake.engine, single, '100.88.4.2', null)
        await converge(fake.engine, single, '100.88.4.2', null)

        expect(
            info.mock.calls.filter(([message]) =>
                String(message).includes('waiting')
            )
        ).toHaveLength(1)

        fake.state.network = true
        await converge(fake.engine, single, '100.88.4.2', null)

        expect(
            info.mock.calls.filter(([message]) =>
                String(message).includes('recovered')
            )
        ).toHaveLength(1)
    })

    it('logs a failed start once while it persists, logs a changed failure, and logs recovery', async () => {
        const warn = vi
            .spyOn(nodeAgentLog, 'warn')
            .mockImplementation(() => undefined)
        const info = vi
            .spyOn(nodeAgentLog, 'info')
            .mockImplementation(() => undefined)
        const fake = memoryEngine()
        const single = {
            ...setting,
            lanes: { ...setting.lanes, private: null },
        }
        fake.state.failStart = 'address already in use'

        await converge(fake.engine, single, null, null)
        await converge(fake.engine, single, null, null)

        const failed = warn.mock.calls.filter(([message]) =>
            String(message).includes('failed')
        )
        expect(failed).toHaveLength(1)
        expect(String(failed[0]?.[0])).toContain('address already in use')

        fake.state.failStart = 'permission denied'
        await converge(fake.engine, single, null, null)
        expect(
            warn.mock.calls.filter(([message]) =>
                String(message).includes('permission denied')
            )
        ).toHaveLength(1)

        fake.state.failStart = null
        await converge(fake.engine, single, null, null)
        expect(
            info.mock.calls.filter(([message]) =>
                String(message).includes('recovered')
            )
        ).toHaveLength(1)
    })

    it('logs a foreign container failure once and not on every pass', async () => {
        const warn = vi
            .spyOn(nodeAgentLog, 'warn')
            .mockImplementation(() => undefined)
        const fake = memoryEngine()
        const single = {
            ...setting,
            lanes: { ...setting.lanes, private: null },
        }
        fake.containers.set('deployer-door-local', {
            id: 'foreign-1',
            running: true,
            labels: {},
            networks: [],
            networkAddresses: {},
            publishedPorts: [],
            health: 'none',
            healthcheckCommand: null,
            healthLog: null,
        })

        await converge(fake.engine, single, null, null)
        await converge(fake.engine, single, null, null)

        const warnings = warn.mock.calls.filter(([message]) =>
            String(message).includes('is not a door')
        )
        expect(warnings).toHaveLength(1)
    })

    it('logs removal when a lane is disabled', async () => {
        const info = vi
            .spyOn(nodeAgentLog, 'info')
            .mockImplementation(() => undefined)
        const fake = memoryEngine()
        await converge(fake.engine, setting, '100.88.4.2', null)
        info.mockClear()

        await converge(
            fake.engine,
            { ...setting, lanes: { ...setting.lanes, private: null } },
            '100.88.4.2',
            null
        )

        expect(
            info.mock.calls.some(([message]) =>
                String(message).includes('Removed door deployer-door-private')
            )
        ).toBe(true)
    })
})

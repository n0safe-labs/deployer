import { Effect, Stream } from 'effect'
import { Observable } from 'rxjs'
import { describe, expect, it, vi } from 'vitest'

import {
    logsExplorerQuerySchema,
    type LogsExplorerQuery,
    type LogsStreamEvent,
    type LogsStreamQuery,
} from '@deployer/bff-contracts/modules/logs'

import {
    ProjectReadsPort,
    RuntimeReadsPort,
} from '@/clients/service-clients.clients.port'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { LogsClientsPort } from '../logs.clients.port'

import { LogsService } from './logs.service'

import type { ScreenReadServiceShape } from '../../../shared/screen-read/services/screen-read.service'

const VISIBLE = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const SECOND = '33333333-3333-4333-8333-333333333333'

const SERVICES = [{ id: VISIBLE, name: 'api', projectId: 'p-1' }]

type TestService = { id: string; name: string; projectId: string }

function observableOf<T>(values: readonly T[]) {
    return new Observable<T>((subscriber) => {
        for (const value of values) subscriber.next(value)
        subscriber.complete()
    })
}

const STREAM_LINE = {
    id: 'line-1',
    containerId: 'c-1',
    containerName: 'api-1',
    nodeId: 'node-b',
    serviceId: VISIBLE,
    deploymentId: null,
    projectId: null,
    environment: 'production',
    occurredAt: '2026-12-09T10:00:00.000Z',
    stream: 'stdout' as const,
    level: 'info' as const,
    message: 'hello',
}

function streamWorld(
    stream: ReturnType<typeof vi.fn>,
    options: {
        readonly services?: readonly TestService[]
        readonly projectServices?: readonly TestService[]
        readonly findService?: ReturnType<typeof vi.fn>
    } = {}
) {
    const services = options.services ?? SERVICES
    const projectServices = options.projectServices ?? services
    const findService = options.findService ?? vi.fn(() => Effect.succeed(null))
    const clients = {
        effectFor: vi.fn(() => ({
            explore: vi.fn(() => Effect.succeed({})),
            stream,
            listNodes: vi.fn(() => Effect.succeed([])),
        })),
    } as unknown as never
    const listServices = vi.fn(() =>
        Effect.succeed({
            data: services,
            meta: { limit: 200, hasMore: false },
        })
    )
    const listProjectServices = vi.fn(() =>
        Effect.succeed({
            data: projectServices,
            meta: { limit: 200, hasMore: false },
        })
    )
    const reads = {
        listServices,
        listProjectServices,
        listDeployments: vi.fn(() =>
            Effect.succeed({ data: [], meta: { limit: 100, hasMore: false } })
        ),
        findService,
    } as unknown as ScreenReadServiceShape
    const run = async (query: Partial<LogsStreamQuery> = {}) => {
        const full: LogsStreamQuery = {
            follow: true,
            limit: 300,
            ...query,
        }
        const effect = new LogsService.live()
            .stream(full)
            .pipe(
                Effect.provideService(LogsClientsPort, clients),
                Effect.provideService(ScreenReadService, reads),
                Effect.provideService(ProjectReadsPort, {} as never),
                Effect.provideService(RuntimeReadsPort, {} as never)
            )
        const outcome = await Effect.runPromise(Effect.result(effect))
        if (outcome._tag === 'Failure') {
            return { ok: false as const, error: outcome.failure }
        }
        const events = await Effect.runPromise(
            Stream.runCollect(outcome.success)
        )
        return { ok: true as const, events: [...events] }
    }
    return {
        run,
        clients,
        stream,
        listServices,
        listProjectServices,
        findService,
    }
}

function runWithReads(
    explore: ReturnType<typeof vi.fn>,
    options: {
        readonly services?: readonly TestService[]
        readonly projectServices?: readonly TestService[]
        readonly query?: Partial<LogsExplorerQuery>
        readonly findService?: ReturnType<typeof vi.fn>
        readonly listNodes?: readonly { nodeId: string; hostname: string }[]
    } = {}
) {
    const services = options.services ?? SERVICES
    const projectServices = options.projectServices ?? services
    const findService = options.findService ?? vi.fn(() => Effect.succeed(null))
    const listNodes = vi.fn(() =>
        Effect.succeed(
            options.listNodes ?? [{ nodeId: 'node-b', hostname: 'beta' }]
        )
    )
    const clients = {
        effectFor: vi.fn(() => ({ explore, listNodes })),
    } as unknown as never
    const listServices = vi.fn(() =>
        Effect.succeed({
            data: services,
            meta: { limit: 200, hasMore: false },
        })
    )
    const listProjectServices = vi.fn(() =>
        Effect.succeed({
            data: projectServices,
            meta: { limit: 200, hasMore: false },
        })
    )
    const reads = {
        listServices,
        listProjectServices,
        listDeployments: vi.fn(() =>
            Effect.succeed({ data: [], meta: { limit: 100, hasMore: false } })
        ),
        findService,
    } as unknown as ScreenReadServiceShape
    const promise = Effect.runPromise(
        new LogsService.live()
            .explore({ limit: 300, ...options.query })
            .pipe(
                Effect.provideService(LogsClientsPort, clients),
                Effect.provideService(ScreenReadService, reads),
                Effect.provideService(ProjectReadsPort, {} as never),
                Effect.provideService(RuntimeReadsPort, {} as never)
            )
    )
    return { promise, reads, listServices, listProjectServices, findService }
}

function run(
    explore: ReturnType<typeof vi.fn>,
    services: readonly TestService[],
    query: Partial<LogsExplorerQuery> = {},
    findService: ReturnType<typeof vi.fn> = vi.fn(() => Effect.succeed(null))
) {
    return runWithReads(explore, { services, query, findService }).promise
}

describe('the log explorer screen read', () => {
    it('sends only the services the caller can see to the runtime', async () => {
        const explore = vi.fn((_input: unknown) =>
            Effect.succeed({
                lines: [
                    {
                        id: 'line-1',
                        containerId: 'c-1',
                        containerName: 'api-1',
                        serviceId: VISIBLE,
                        deploymentId: null,
                        projectId: null,
                        environment: 'production',
                        occurredAt: '2026-12-09T10:00:00.000Z',
                        stream: 'stdout',
                        level: 'info',
                        message: 'hello',
                    },
                ],
                nextCursor: null,
                truncated: false,
                retentionFrom: '2026-12-02T10:00:00.000Z',
                generatedAt: '2026-12-09T10:00:01.000Z',
            })
        )

        const page = await run(explore, SERVICES)

        expect(explore).toHaveBeenCalledTimes(1)
        expect(explore.mock.calls[0]?.[0]).toMatchObject({
            query: { serviceIds: [VISIBLE] },
        })
        expect(page.lines[0]).toMatchObject({
            serviceName: 'api',
            message: 'hello',
        })
    })

    it('drops a service id the caller cannot see instead of forwarding it', async () => {
        const explore = vi.fn(() => Effect.succeed({}))

        const page = await run(explore, SERVICES, { serviceIds: [OTHER] })

        expect(page.services.map((service) => service.id)).toEqual([VISIBLE])
        expect(page.denied).toEqual(['services'])
        expect(explore).not.toHaveBeenCalled()
    })

    it('does not call the runtime when no service is visible', async () => {
        const explore = vi.fn(() => Effect.succeed({}))
        const page = await run(explore, [])

        expect(explore).not.toHaveBeenCalled()
        expect(page.lines).toEqual([])
        expect(page.denied).toEqual([])
        expect(page.retentionFrom).toBe(new Date(0).toISOString())
    })

    it('resolves a visible service that is not in the first visible page', async () => {
        const explore = vi.fn((_input: unknown) => Effect.succeed({}))
        const findService = vi.fn(() =>
            Effect.succeed({ id: OTHER, name: 'worker', projectId: 'p-2' })
        )

        const page = await run(
            explore,
            SERVICES,
            { serviceIds: [VISIBLE, OTHER] },
            findService
        )

        expect(findService).toHaveBeenCalledWith(OTHER)
        expect(page.services.map((service) => service.id)).toEqual([
            VISIBLE,
            OTHER,
        ])
        expect(page.denied).toEqual([])
        expect(explore.mock.calls[0]?.[0]).toMatchObject({
            query: { serviceIds: [VISIBLE, OTHER] },
        })
    })

    it('marks a requested id denied only when it still does not resolve', async () => {
        const findService = vi.fn(() => Effect.fail(new Error('forbidden')))

        const page = await run(
            vi.fn(() => Effect.succeed({})),
            SERVICES,
            { serviceIds: [OTHER] },
            findService
        )

        expect(page.services.map((service) => service.id)).toEqual([VISIBLE])
        expect(page.denied).toEqual(['services'])
    })

    it('reports no retention when the runtime read failed', async () => {
        const explore = vi.fn(() => Effect.fail(new Error('runtime down')))

        const page = await run(explore, SERVICES)

        expect(page.retentionFrom).toBe(new Date(0).toISOString())
        expect(page.notChecked).toEqual(['logs'])
    })

    it('resolves project services only and forwards the project filter', async () => {
        const projectId = '33333333-3333-4333-8333-333333333333'
        const inProject = {
            id: VISIBLE,
            name: 'api',
            projectId,
        }
        const elsewhere = { id: OTHER, name: 'worker', projectId: 'p-2' }
        const explore = vi.fn((_input: unknown) =>
            Effect.succeed({
                lines: [],
                nextCursor: null,
                truncated: false,
                retentionFrom: '2026-12-02T10:00:00.000Z',
                generatedAt: '2026-12-09T10:00:01.000Z',
            })
        )

        const { promise, listProjectServices, listServices } = runWithReads(
            explore,
            {
                services: [inProject, elsewhere],
                projectServices: [inProject],
                query: { projectId },
            }
        )
        const page = await promise

        expect(listProjectServices).toHaveBeenCalledWith(projectId)
        expect(listServices).not.toHaveBeenCalled()
        expect(page.services).toEqual([{ id: VISIBLE, name: 'api', projectId }])
        expect(page.services.some((service) => service.id === OTHER)).toBe(
            false
        )
        expect(explore.mock.calls[0]?.[0]).toMatchObject({
            query: { serviceIds: [VISIBLE], projectId },
        })
    })

    it('denies a deep-linked service outside the selected project', async () => {
        const projectId = '33333333-3333-4333-8333-333333333333'
        const inProject = { id: VISIBLE, name: 'api', projectId }
        const elsewhere = { id: OTHER, name: 'worker', projectId: 'p-2' }
        const explore = vi.fn(() => Effect.succeed({}))
        const findService = vi.fn(() => Effect.succeed(elsewhere))

        const { promise } = runWithReads(explore, {
            services: [inProject],
            projectServices: [inProject],
            query: { projectId, serviceIds: [OTHER] },
            findService,
        })
        const page = await promise

        expect(findService).toHaveBeenCalledWith(OTHER)
        expect(page.denied).toEqual(['services'])
        expect(page.services).toEqual([inProject])
        expect(explore).not.toHaveBeenCalled()
    })

    it('accepts a deep-linked service inside the selected project', async () => {
        const projectId = '33333333-3333-4333-8333-333333333333'
        const inProject = { id: VISIBLE, name: 'api', projectId }
        const deep = { id: OTHER, name: 'worker', projectId }
        const explore = vi.fn((_input: unknown) =>
            Effect.succeed({
                lines: [],
                nextCursor: null,
                truncated: false,
                retentionFrom: '2026-12-02T10:00:00.000Z',
                generatedAt: '2026-12-09T10:00:01.000Z',
            })
        )
        const findService = vi.fn(() => Effect.succeed(deep))

        const { promise } = runWithReads(explore, {
            services: [inProject],
            projectServices: [inProject],
            query: { projectId, serviceIds: [OTHER] },
            findService,
        })
        const page = await promise

        expect(page.denied).toEqual([])
        expect(page.services).toEqual([inProject, deep])
        expect(explore.mock.calls[0]?.[0]).toMatchObject({
            query: { serviceIds: [OTHER], projectId },
        })
    })

    it('resolves node names for persisted lines and forwards the node filter', async () => {
        const explore = vi.fn((_input: unknown) =>
            Effect.succeed({
                lines: [
                    {
                        id: 'line-1',
                        containerId: 'c-1',
                        containerName: 'api-1',
                        nodeId: 'node-b',
                        serviceId: VISIBLE,
                        deploymentId: null,
                        projectId: null,
                        environment: 'production',
                        occurredAt: '2026-12-09T10:00:00.000Z',
                        stream: 'stdout',
                        level: 'info',
                        message: 'hello',
                    },
                    {
                        id: 'line-2',
                        containerId: 'c-2',
                        containerName: 'api-2',
                        nodeId: null,
                        serviceId: VISIBLE,
                        deploymentId: null,
                        projectId: null,
                        environment: 'production',
                        occurredAt: '2026-12-09T10:00:01.000Z',
                        stream: 'stdout',
                        level: 'info',
                        message: 'unknown node',
                    },
                ],
                nextCursor: null,
                truncated: false,
                retentionFrom: '2026-12-02T10:00:00.000Z',
                generatedAt: '2026-12-09T10:00:01.000Z',
            })
        )

        const page = await runWithReads(explore, {
            query: { nodeId: 'node-b' },
        }).promise

        expect(explore.mock.calls[0]?.[0]).toMatchObject({
            query: { serviceIds: [VISIBLE], nodeId: 'node-b' },
        })
        expect(page.lines[0]).toMatchObject({
            nodeId: 'node-b',
            nodeName: 'beta',
        })
        expect(page.lines[1]).toMatchObject({
            nodeId: null,
            nodeName: null,
        })
    })

    it('forwards structured search intact and caps it at 512 characters', async () => {
        const explore = vi.fn((_input: unknown) =>
            Effect.succeed({
                lines: [],
                nextCursor: null,
                truncated: false,
                retentionFrom: '2026-12-02T10:00:00.000Z',
                generatedAt: '2026-12-09T10:00:01.000Z',
            })
        )
        const search =
            'level:error stream:stderr -timeout "connection reset" environment:production'

        const page = await run(explore, SERVICES, { search })

        expect(page.denied).toEqual([])
        expect(explore.mock.calls[0]?.[0]).toMatchObject({
            query: { serviceIds: [VISIBLE], search },
        })
        expect(
            logsExplorerQuerySchema.safeParse({
                serviceIds: [VISIBLE],
                search: 'x'.repeat(512),
            }).success
        ).toBe(true)
        expect(
            logsExplorerQuerySchema.safeParse({
                serviceIds: [VISIBLE],
                search: 'x'.repeat(513),
            }).success
        ).toBe(false)
    })
})

describe('the log stream visibility and delegation', () => {
    it('sends the visible-service intersection and forwards stream filters', async () => {
        const events: LogsStreamEvent[] = [
            { type: 'line', line: STREAM_LINE },
            { type: 'end', emitted: 1, reason: 'caught-up' },
        ]
        const stream = vi.fn((_input: unknown) =>
            Effect.succeed(observableOf(events))
        )
        const world = streamWorld(stream, {
            services: [
                { id: VISIBLE, name: 'api', projectId: 'p-1' },
                { id: SECOND, name: 'worker', projectId: 'p-1' },
            ],
        })

        const result = await world.run({
            serviceIds: [VISIBLE],
            environment: 'production',
            levels: ['info'],
            streams: ['stdout'],
            search: 'timeout',
            after: new Date('2026-12-09T09:59:59.000Z'),
            afterId: OTHER,
            follow: false,
        })

        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(stream).toHaveBeenCalledTimes(1)
        expect(stream.mock.calls[0]?.[0]).toMatchObject({
            query: {
                serviceIds: [VISIBLE],
                environment: 'production',
                levels: ['info'],
                streams: ['stdout'],
                search: 'timeout',
                after: new Date('2026-12-09T09:59:59.000Z'),
                afterId: OTHER,
                follow: false,
                limit: 300,
            },
        })
        expect(result.events).toEqual(events)
    })

    it('excludes a hidden service id from a mixed request before calling the runtime', async () => {
        const stream = vi.fn((_input: unknown) =>
            Effect.succeed(observableOf<LogsStreamEvent>([]))
        )
        const world = streamWorld(stream)

        const result = await world.run({
            serviceIds: [VISIBLE, OTHER],
            follow: true,
        })

        expect(result.ok).toBe(true)
        expect(stream).toHaveBeenCalledTimes(1)
        expect(stream.mock.calls[0]?.[0]).toMatchObject({
            query: { serviceIds: [VISIBLE] },
        })
        expect(world.findService).toHaveBeenCalledWith(OTHER)
    })

    it('refuses a request for only hidden services without calling the runtime', async () => {
        const stream = vi.fn(() =>
            Effect.succeed(observableOf<LogsStreamEvent>([]))
        )
        const world = streamWorld(stream, {
            findService: vi.fn(() => Effect.fail(new Error('forbidden'))),
        })

        const result = await world.run({ serviceIds: [OTHER] })

        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error).toMatchObject({ code: 'FORBIDDEN' })
        expect(stream).not.toHaveBeenCalled()
    })

    it('refuses a cross-tenant project request and never forwards the service', async () => {
        const projectId = '44444444-4444-4444-8444-444444444444'
        const stream = vi.fn(() =>
            Effect.succeed(observableOf<LogsStreamEvent>([]))
        )
        const world = streamWorld(stream, {
            services: [],
            projectServices: [],
            findService: vi.fn(() =>
                Effect.succeed({
                    id: OTHER,
                    name: 'foreign',
                    projectId: 'p-other',
                })
            ),
        })

        const result = await world.run({ projectId, serviceIds: [OTHER] })

        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error).toMatchObject({ code: 'FORBIDDEN' })
        expect(world.listProjectServices).toHaveBeenCalledWith(projectId)
        expect(stream).not.toHaveBeenCalled()
    })

    it('ends an empty visible tail without calling the runtime', async () => {
        const stream = vi.fn(() =>
            Effect.succeed(observableOf<LogsStreamEvent>([]))
        )
        const world = streamWorld(stream, { services: [] })

        const result = await world.run()

        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(stream).not.toHaveBeenCalled()
        expect(result.events).toEqual([
            { type: 'end', emitted: 0, reason: 'caught-up' },
        ])
    })
})

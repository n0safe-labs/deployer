import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { ReleasesClientsPort } from '../releases.clients.port'

import { ReleaseSetService } from './release-set.service'

/**
 * Release sets: what the BFF asks of the runtime, and how it reports a rollback.
 *
 * The runtime owns waves, statuses and whether a member can be restored. These
 * cases pin the BFF's own decisions: expanding a group into ids, walking the
 * waves in reverse, and reporting each service's outcome without aborting the
 * rest of the set.
 */

const SERVICE_A = '11111111-1111-4111-8111-111111111111'
const SERVICE_B = '22222222-2222-4222-8222-222222222222'
const SERVICE_C = '33333333-3333-4333-8333-333333333333'
const GROUP_ID = '44444444-4444-4444-8444-444444444444'
const OTHER_GROUP_ID = '55555555-5555-4555-8555-555555555555'
const PROJECT_ID = '66666666-6666-4666-8666-666666666666'
const SET_ID = '77777777-7777-4777-8777-777777777777'
const DEPLOYMENT_A = '88888888-8888-4888-8888-888888888888'
const DEPLOYMENT_B = '99999999-9999-4999-8999-999999999999'
const TARGET_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const TARGET_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ROLLBACK_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const ROLLBACK_B = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

type RuntimeMember = {
    serviceId: string
    serviceName: string | null
    deploymentId: string | null
    status: string
    requested: boolean
    error: string | null
}

const member = (overrides: Partial<RuntimeMember> = {}): RuntimeMember => ({
    serviceId: SERVICE_A,
    serviceName: 'api',
    deploymentId: DEPLOYMENT_A,
    status: 'success',
    requested: true,
    error: null,
    ...overrides,
})

const releaseSet = (overrides: Record<string, unknown> = {}) => ({
    releaseSetId: SET_ID,
    projectId: PROJECT_ID,
    environment: 'production',
    status: 'succeeded',
    waves: [{ index: 0, members: [member()] }],
    services: [member()],
    createdAt: '2026-12-01T10:00:00.000Z',
    finishedAt: '2026-12-01T10:05:00.000Z',
    ...overrides,
})

const summary = (overrides: Record<string, unknown> = {}) => ({
    releaseSetId: SET_ID,
    projectId: PROJECT_ID,
    environment: 'production',
    status: 'succeeded',
    serviceCount: 1,
    createdAt: '2026-12-01T10:00:00.000Z',
    finishedAt: '2026-12-01T10:05:00.000Z',
    ...overrides,
})

type RuntimeFake = {
    createReleaseSet: ReturnType<typeof vi.fn>
    getReleaseSet: ReturnType<typeof vi.fn>
    listReleaseSets: ReturnType<typeof vi.fn>
    list: ReturnType<typeof vi.fn>
    findById: ReturnType<typeof vi.fn>
    rollback: ReturnType<typeof vi.fn>
}

function makeRuntime(overrides: Partial<RuntimeFake> = {}): RuntimeFake {
    return {
        createReleaseSet: vi.fn(() => Effect.succeed(releaseSet())),
        getReleaseSet: vi.fn(() => Effect.succeed(releaseSet())),
        listReleaseSets: vi.fn(() => Effect.succeed({ items: [summary()] })),
        list: vi.fn(() => Effect.succeed({ data: [] })),
        findById: vi.fn(() => Effect.succeed(null)),
        rollback: vi.fn(() =>
            Effect.succeed({ rollbackDeploymentId: ROLLBACK_A })
        ),
        ...overrides,
    }
}

function makeService(
    runtime: RuntimeFake,
    tree: { services: { id: string; groupId: string | null }[] } = {
        services: [],
    }
) {
    return provideTo(new ReleaseSetService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ReleasesClientsPort, {
                bindEffect: () => runtime,
            } as unknown as ReleasesClientsPort['Service']),
            Effect.provideService(ProjectReadsPort, {
                effect: {
                    group: { tree: () => Effect.succeed(tree) },
                },
            } as unknown as ProjectReadsPort['Service'])
        )
    )
}

describe('create', () => {
    it('sends the named services and maps the runtime answer into progress', async () => {
        const runtime = makeRuntime()
        const service = makeService(runtime)

        const answer = await Effect.runPromise(
            service.create({
                serviceIds: [SERVICE_A, SERVICE_B],
                environment: 'production',
            })
        )

        expect(runtime.createReleaseSet).toHaveBeenCalledWith({
            serviceIds: [SERVICE_A, SERVICE_B],
            environment: 'production',
        })
        expect(answer.id).toBe(SET_ID)
        expect(answer.waves).toHaveLength(1)
        expect(answer.waves[0]?.members[0]?.serviceId).toBe(SERVICE_A)
        expect(answer.progress).toEqual({
            total: 1,
            pending: 0,
            running: 0,
            succeeded: 1,
            failed: 0,
        })
        expect(answer.requestedServiceIds).toEqual([SERVICE_A])
    })

    it('expands a group through the project tree, keeping only its services', async () => {
        const runtime = makeRuntime()
        const service = makeService(runtime, {
            services: [
                { id: SERVICE_A, groupId: GROUP_ID },
                { id: SERVICE_B, groupId: OTHER_GROUP_ID },
                { id: SERVICE_C, groupId: GROUP_ID },
            ],
        })

        await Effect.runPromise(
            service.create({ groupId: GROUP_ID, environment: 'staging' })
        )

        expect(runtime.createReleaseSet).toHaveBeenCalledWith({
            serviceIds: [SERVICE_A, SERVICE_C],
            environment: 'staging',
        })
    })

    it('refuses a group with no services instead of asking the runtime to release nothing', async () => {
        const runtime = makeRuntime()
        const service = makeService(runtime, {
            services: [{ id: SERVICE_A, groupId: OTHER_GROUP_ID }],
        })

        const failure = await Effect.runPromise(
            Effect.flip(
                service.create({ groupId: GROUP_ID, environment: 'production' })
            )
        )

        expect(failure).toMatchObject({ _tag: 'ReleaseSetInvalidError' })
        expect(runtime.createReleaseSet).not.toHaveBeenCalled()
    })

    it('forwards the environment id and idempotency key only when they are named', async () => {
        const runtime = makeRuntime()
        const service = makeService(runtime)
        const environmentId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

        await Effect.runPromise(
            service.create({
                serviceIds: [SERVICE_A],
                environment: 'production',
                environmentId,
                idempotencyKey: 'release-set-2026-12-01',
            })
        )

        expect(runtime.createReleaseSet).toHaveBeenCalledWith({
            serviceIds: [SERVICE_A],
            environment: 'production',
            environmentId,
            idempotencyKey: 'release-set-2026-12-01',
        })
    })
})

describe('get', () => {
    it('maps the set, ordering the waves by index', async () => {
        const runtime = makeRuntime({
            getReleaseSet: vi.fn(() =>
                Effect.succeed(
                    releaseSet({
                        waves: [
                            {
                                index: 1,
                                members: [
                                    member({
                                        status: 'queued',
                                        deploymentId: null,
                                    }),
                                ],
                            },
                            { index: 0, members: [member()] },
                        ],
                    })
                )
            ),
        })
        const service = makeService(runtime)

        const answer = await Effect.runPromise(service.get(SET_ID))

        expect(runtime.getReleaseSet).toHaveBeenCalledWith({
            params: { releaseSetId: SET_ID },
        })
        expect(answer.waves.map((wave) => wave.index)).toEqual([0, 1])
        expect(answer.notChecked).toEqual([])
    })
})

describe('list', () => {
    it('maps the set summaries without reading their members', async () => {
        const runtime = makeRuntime()
        const service = makeService(runtime)

        const answer = await Effect.runPromise(
            service.list({ limit: 20, offset: 0 })
        )

        expect(runtime.listReleaseSets).toHaveBeenCalledWith({
            query: { limit: 20, offset: 0 },
        })
        expect(runtime.getReleaseSet).not.toHaveBeenCalled()
        expect(answer.items).toEqual([
            {
                id: SET_ID,
                projectId: PROJECT_ID,
                environment: 'production',
                status: 'succeeded' as const,
                serviceCount: 1,
                createdAt: '2026-12-01T10:00:00.000Z',
                finishedAt: '2026-12-01T10:05:00.000Z',
            },
        ])
        expect(answer.notChecked).toEqual([])
    })

    it('keeps only the sets whose members include the named service', async () => {
        const otherSetId = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
        const runtime = makeRuntime({
            listReleaseSets: vi.fn(() =>
                Effect.succeed({
                    items: [
                        summary({ releaseSetId: SET_ID }),
                        summary({ releaseSetId: otherSetId }),
                    ],
                })
            ),
            getReleaseSet: vi.fn(
                ({ params }: { params: { releaseSetId: string } }) =>
                    Effect.succeed(
                        params.releaseSetId === SET_ID
                            ? releaseSet()
                            : releaseSet({
                                  releaseSetId: otherSetId,
                                  waves: [
                                      {
                                          index: 0,
                                          members: [
                                              member({
                                                  serviceId: SERVICE_B,
                                                  deploymentId: DEPLOYMENT_B,
                                              }),
                                          ],
                                      },
                                  ],
                              })
                    )
            ),
        })
        const service = makeService(runtime)

        const answer = await Effect.runPromise(
            service.list({ limit: 20, offset: 0, serviceId: SERVICE_A })
        )

        expect(answer.items.map((item) => item.id)).toEqual([SET_ID])
    })

    it('names the runtime when a set could not be read, instead of hiding it', async () => {
        const runtime = makeRuntime({
            getReleaseSet: vi.fn(() => Effect.fail(new Error('down'))),
        })
        const service = makeService(runtime)

        const answer = await Effect.runPromise(
            service.list({ limit: 20, offset: 0, serviceId: SERVICE_A })
        )

        expect(answer.items).toEqual([])
        expect(answer.notChecked).toEqual(['runtime'])
    })
})

/** Every runtime call the rollback makes, in order. */
function recordingRuntime(
    deployments: Record<string, { id: string; createdAt: string }>,
    targets: Record<string, { id: string; createdAt: string }[]>,
    calls: string[]
): RuntimeFake {
    return makeRuntime({
        getReleaseSet: vi.fn(() => Effect.succeed(rollbackSet())),
        findById: vi.fn(({ params }: { params: { id: string } }) => {
            calls.push(`find:${params.id}`)
            const all = {
                ...deployments,
                [ROLLBACK_A]: {
                    id: ROLLBACK_A,
                    createdAt: '2026-12-01T10:20:00.000Z',
                    status: 'success',
                },
                [ROLLBACK_B]: {
                    id: ROLLBACK_B,
                    createdAt: '2026-12-01T10:30:00.000Z',
                    status: 'success',
                },
            }
            return Effect.succeed(all[params.id] ?? null)
        }),
        list: vi.fn(
            ({
                query,
            }: {
                query: { filter: { serviceId: { value: string } } }
            }) => {
                const serviceId = query.filter.serviceId.value
                calls.push(`list:${serviceId}`)
                return Effect.succeed({ data: targets[serviceId] ?? [] })
            }
        ),
        rollback: vi.fn(({ params }: { params: { id: string } }) => {
            calls.push(`rollback:${params.id}`)
            return Effect.succeed({
                rollbackDeploymentId:
                    params.id === DEPLOYMENT_A ? ROLLBACK_A : ROLLBACK_B,
            })
        }),
    })
}

const rollbackSet = () =>
    releaseSet({
        waves: [
            { index: 0, members: [member()] },
            {
                index: 1,
                members: [
                    member({
                        serviceId: SERVICE_B,
                        serviceName: 'worker',
                        deploymentId: DEPLOYMENT_B,
                    }),
                ],
            },
        ],
    })

describe('rollback', () => {
    it('walks the waves in reverse order and restores each successful member', async () => {
        const calls: string[] = []
        const runtime = recordingRuntime(
            {
                [DEPLOYMENT_A]: {
                    id: DEPLOYMENT_A,
                    createdAt: '2026-12-01T10:00:00.000Z',
                },
                [DEPLOYMENT_B]: {
                    id: DEPLOYMENT_B,
                    createdAt: '2026-12-01T10:10:00.000Z',
                },
            },
            {
                [SERVICE_A]: [
                    { id: TARGET_A, createdAt: '2026-11-01T10:00:00.000Z' },
                ],
                [SERVICE_B]: [
                    { id: TARGET_B, createdAt: '2026-11-01T10:00:00.000Z' },
                ],
            },
            calls
        )
        const service = makeService(runtime)

        const result = await Effect.runPromise(
            service.rollback(SET_ID, 'regression')
        )

        expect(calls).toEqual([
            `find:${DEPLOYMENT_B}`,
            `list:${SERVICE_B}`,
            `rollback:${DEPLOYMENT_B}`,
            `find:${ROLLBACK_B}`,
            `find:${DEPLOYMENT_A}`,
            `list:${SERVICE_A}`,
            `rollback:${DEPLOYMENT_A}`,
            `find:${ROLLBACK_A}`,
        ])
        expect(runtime.rollback).toHaveBeenNthCalledWith(1, {
            params: { id: DEPLOYMENT_B },
            body: { targetDeploymentId: TARGET_B, reason: 'regression' },
        })
        expect(result.status).toBe('succeeded')
        expect(result.rolledBack).toEqual([
            {
                serviceId: SERVICE_B,
                deploymentId: DEPLOYMENT_B,
                targetId: TARGET_B,
                releaseId: ROLLBACK_B,
                status: 'succeeded' as const,
            },
            {
                serviceId: SERVICE_A,
                deploymentId: DEPLOYMENT_A,
                targetId: TARGET_A,
                releaseId: ROLLBACK_A,
                status: 'succeeded' as const,
            },
        ])
    })

    it('skips a member that is not a successful release and reports the rest', async () => {
        const calls: string[] = []
        const runtime = recordingRuntime(
            {
                [DEPLOYMENT_A]: {
                    id: DEPLOYMENT_A,
                    createdAt: '2026-12-01T10:00:00.000Z',
                },
            },
            {
                [SERVICE_A]: [
                    { id: TARGET_A, createdAt: '2026-11-01T10:00:00.000Z' },
                ],
            },
            calls
        )
        runtime.getReleaseSet = vi.fn(() =>
            Effect.succeed(
                releaseSet({
                    waves: [
                        {
                            index: 0,
                            members: [
                                member({
                                    serviceId: SERVICE_B,
                                    deploymentId: DEPLOYMENT_B,
                                    status: 'failed',
                                }),
                                member(),
                            ],
                        },
                    ],
                })
            )
        )
        const service = makeService(runtime)

        const result = await Effect.runPromise(
            service.rollback(SET_ID, undefined)
        )

        expect(calls).toEqual([
            `find:${DEPLOYMENT_A}`,
            `list:${SERVICE_A}`,
            `rollback:${DEPLOYMENT_A}`,
            `find:${ROLLBACK_A}`,
        ])
        expect(result.status).toBe('partial')
        expect(result.failed).toEqual([
            {
                serviceId: SERVICE_B,
                deploymentId: DEPLOYMENT_B,
                reason: 'release failed; only a successful release can be rolled back',
            },
        ])
        expect(result.rolledBack).toHaveLength(1)
    })

    it('reports a member with no deployment without asking the runtime about it', async () => {
        const calls: string[] = []
        const runtime = recordingRuntime({}, {}, calls)
        runtime.getReleaseSet = vi.fn(() =>
            Effect.succeed(
                releaseSet({
                    waves: [
                        {
                            index: 0,
                            members: [
                                member({
                                    serviceId: SERVICE_C,
                                    deploymentId: null,
                                    status: 'queued',
                                }),
                            ],
                        },
                    ],
                })
            )
        )
        const service = makeService(runtime)

        const result = await Effect.runPromise(
            service.rollback(SET_ID, undefined)
        )

        expect(calls).toEqual([])
        expect(result.status).toBe('failed')
        expect(result.failed[0]).toMatchObject({
            serviceId: SERVICE_C,
            deploymentId: null,
        })
    })

    it('records a service with no earlier release and continues with the others', async () => {
        const calls: string[] = []
        const runtime = recordingRuntime(
            {
                [DEPLOYMENT_A]: {
                    id: DEPLOYMENT_A,
                    createdAt: '2026-12-01T10:00:00.000Z',
                },
                [DEPLOYMENT_B]: {
                    id: DEPLOYMENT_B,
                    createdAt: '2026-12-01T10:10:00.000Z',
                },
            },
            {
                // The newest success of A IS A: nothing earlier to restore.
                [SERVICE_A]: [
                    { id: DEPLOYMENT_A, createdAt: '2026-12-01T10:00:00.000Z' },
                ],
                [SERVICE_B]: [
                    { id: TARGET_B, createdAt: '2026-11-01T10:00:00.000Z' },
                ],
            },
            calls
        )
        const service = makeService(runtime)

        const result = await Effect.runPromise(
            service.rollback(SET_ID, undefined)
        )

        expect(result.status).toBe('partial')
        expect(result.rolledBack.map((entry) => entry.serviceId)).toEqual([
            SERVICE_B,
        ])
        expect(result.failed).toEqual([
            {
                serviceId: SERVICE_A,
                deploymentId: DEPLOYMENT_A,
                reason: 'no earlier successful release to restore',
            },
        ])
    })

    it('records a runtime refusal per service and never aborts the set', async () => {
        const calls: string[] = []
        const runtime = recordingRuntime(
            {
                [DEPLOYMENT_A]: {
                    id: DEPLOYMENT_A,
                    createdAt: '2026-12-01T10:00:00.000Z',
                },
                [DEPLOYMENT_B]: {
                    id: DEPLOYMENT_B,
                    createdAt: '2026-12-01T10:10:00.000Z',
                },
            },
            {
                [SERVICE_A]: [
                    { id: TARGET_A, createdAt: '2026-11-01T10:00:00.000Z' },
                ],
                [SERVICE_B]: [
                    { id: TARGET_B, createdAt: '2026-11-01T10:00:00.000Z' },
                ],
            },
            calls
        )
        runtime.rollback = vi.fn(({ params }: { params: { id: string } }) => {
            calls.push(`rollback:${params.id}`)
            return params.id === DEPLOYMENT_B
                ? Effect.fail(new Error('runtime said no'))
                : Effect.succeed({ rollbackDeploymentId: ROLLBACK_A })
        })
        const service = makeService(runtime)

        const result = await Effect.runPromise(
            service.rollback(SET_ID, undefined)
        )

        expect(result.status).toBe('partial')
        expect(result.rolledBack.map((entry) => entry.serviceId)).toEqual([
            SERVICE_A,
        ])
        expect(result.failed).toEqual([
            {
                serviceId: SERVICE_B,
                deploymentId: DEPLOYMENT_B,
                reason: 'runtime said no',
            },
        ])
    })
})

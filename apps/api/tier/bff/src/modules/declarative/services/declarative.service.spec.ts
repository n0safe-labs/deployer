import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { declarativeContract as projectDeclarativeContract } from '@deployer/project-contracts/modules/declarative/index'
import { deploymentContract } from '@deployer/runtime-contracts'

import { DeclarativeClientsPort } from '../declarative.clients.port'

import { DeclarativeService } from './declarative.service'

const projectId = '11111111-1111-4111-8111-111111111111'
const secondProjectId = '22222222-2222-4222-8222-222222222222'
const environmentId = '33333333-3333-4333-8333-333333333333'
const secondEnvironmentId = '44444444-4444-4444-8444-444444444444'
const deploymentId = '55555555-5555-4555-8555-555555555555'

const projects = [
    { id: projectId, name: 'api' },
    { id: secondProjectId, name: 'web' },
]

function environmentOf(ownerId: string, id: string) {
    return {
        id,
        projectId: ownerId,
        name: 'production',
        slug: 'production',
        description: null,
        kind: 'stable' as const,
        status: 'healthy' as const,
        isActive: false,
        requireApproval: true,
    }
}

const planResult = { planHash: 'plan-hash-1' }
const applyResult = { status: 'refused' as const }
const promoteResult = {
    deploymentId,
    status: 'awaiting_approval' as const,
    message: 'waiting for approval',
}

const matrixRow = {
    key: 'DATABASE_URL',
    scope: 'runtime' as const,
    required: true,
    valueType: 'url' as const,
    allowedValues: [],
    secretRef: 'secret://db-url',
    value: null,
    isSecret: true,
    description: null,
}

function fakeClient(overrides: Record<string, unknown> = {}) {
    return {
        plan: vi.fn(() => Effect.succeed(planResult)),
        apply: vi.fn(() => Effect.succeed(applyResult)),
        drift: vi.fn(() => Effect.succeed({ drifted: false })),
        history: vi.fn(() => Effect.succeed({ items: [], total: 0 })),
        secrets: {
            list: vi.fn(() => Effect.succeed({ items: [] })),
            create: vi.fn(() => Effect.succeed({ name: 'db-url' })),
            remove: vi.fn(() =>
                Effect.succeed({ name: 'db-url', removed: true })
            ),
        },
        matrix: {
            read: vi.fn(() => Effect.succeed({ hash: 'matrix-hash-1' })),
            preview: vi.fn(() => Effect.succeed({ hash: 'matrix-hash-2' })),
            save: vi.fn(() => Effect.succeed({ hash: 'matrix-hash-2' })),
            copy: vi.fn(() =>
                Effect.succeed({ hash: 'matrix-hash-3', copied: 1 })
            ),
        },
        environments: {
            clone: vi.fn(() => Effect.succeed({ dryRun: true })),
            pause: vi.fn(() =>
                Effect.succeed({
                    environmentId,
                    name: 'production',
                    paused: true,
                })
            ),
        },
        list: vi.fn(
            (input?: {
                query?: {
                    filter?: { id?: { operator?: string; value?: string } }
                }
            }) => {
                const wanted = input?.query?.filter?.id?.value
                const data =
                    wanted === undefined
                        ? projects
                        : projects.filter((project) => project.id === wanted)
                return Effect.succeed({
                    data,
                    meta: { total: data.length, hasMore: false },
                })
            }
        ),
        listEnvironments: vi.fn((input: { params: { id: string } }) =>
            Effect.succeed({
                environments: [
                    environmentOf(
                        input.params.id,
                        input.params.id === projectId
                            ? environmentId
                            : secondEnvironmentId
                    ),
                ],
            })
        ),
        promote: vi.fn(() => Effect.succeed(promoteResult)),
        ...overrides,
    }
}

function harness(client = fakeClient()) {
    const bindEffect = vi.fn(() => client as never)
    const port = { bindEffect } as never
    const run = <A, E>(effect: Effect.Effect<A, E, DeclarativeClientsPort>) =>
        Effect.runPromise(
            effect.pipe(Effect.provideService(DeclarativeClientsPort, port))
        )
    return { client, bindEffect, run }
}

describe('BFF declarative delegation', () => {
    it('forwards plan unchanged to the project service declarative contract', async () => {
        const h = harness()
        const service = new DeclarativeService.live()

        const input = {
            params: { projectId },
            body: { document: { name: 'api' }, branch: 'main' },
        }
        const result = await h.run(service.plan(input))

        expect(result).toEqual(planResult)
        expect(h.bindEffect).toHaveBeenCalledWith(
            'project',
            projectDeclarativeContract
        )
        expect(h.client.plan).toHaveBeenCalledTimes(1)
        expect(h.client.plan).toHaveBeenCalledWith(input)
    })

    it('forwards apply with its expectedPlanHash unchanged and returns the refusal untouched', async () => {
        const h = harness()
        const service = new DeclarativeService.live()

        const input = {
            params: { projectId },
            body: {
                document: { name: 'api' },
                expectedPlanHash: 'plan-hash-1',
            },
        }
        const result = await h.run(service.apply(input))

        expect(result).toEqual(applyResult)
        expect(h.client.apply).toHaveBeenCalledWith(input)
    })

    it('passes a typed apply failure through unchanged', async () => {
        const refusal = Object.assign(new Error('stale plan'), {
            _tag: 'Conflict',
            code: 'CONFLICT',
        })
        const h = harness(
            fakeClient({ apply: vi.fn(() => Effect.fail(refusal)) })
        )
        const service = new DeclarativeService.live()

        await expect(
            h.run(
                service.apply({
                    params: { projectId },
                    body: { document: {}, expectedPlanHash: 'stale' },
                })
            )
        ).rejects.toBe(refusal)
    })

    it('forwards drift and history unchanged', async () => {
        const h = harness()
        const service = new DeclarativeService.live()

        await h.run(service.drift({ params: { projectId } }))
        // The project contract's `read()` builder merges a phantom entity
        // `id` param (not a path placeholder); the service supplies it.
        expect(h.client.drift).toHaveBeenCalledWith({
            params: { projectId, id: projectId },
        })

        const historyInput = {
            params: { projectId },
            query: { limit: 20, offset: 0 },
        }
        await h.run(service.history(historyInput))
        expect(h.client.history).toHaveBeenCalledWith(historyInput)
    })

    it('forwards the secret registry procedures unchanged', async () => {
        const h = harness()
        const service = new DeclarativeService.live()

        await h.run(service.secretList({ params: { projectId } }))
        expect(h.client.secrets.list).toHaveBeenCalledWith({
            params: { projectId },
        })

        const createInput = {
            params: { projectId },
            body: {
                name: 'db-url',
                environmentId,
                variableId: secondEnvironmentId,
                description: 'the database url',
            },
        }
        await h.run(service.secretCreate(createInput))
        expect(h.client.secrets.create).toHaveBeenCalledWith(createInput)

        await h.run(
            service.secretRemove({
                params: { projectId, name: 'db-url' },
            })
        )
        expect(h.client.secrets.remove).toHaveBeenCalledWith({
            params: { projectId, name: 'db-url', id: 'db-url' },
        })
    })

    it('forwards matrix preview, save and copy with their hashes and dryRun unchanged', async () => {
        const h = harness()
        const service = new DeclarativeService.live()

        const previewInput = {
            params: { projectId },
            body: { environmentId, rows: [matrixRow] },
        }
        await h.run(service.matrixPreview(previewInput))
        expect(h.client.matrix.preview).toHaveBeenCalledWith(previewInput)

        const saveInput = {
            params: { projectId },
            body: {
                environmentId,
                rows: [matrixRow],
                expectedHash: 'matrix-hash-2',
            },
        }
        await h.run(service.matrixSave(saveInput))
        expect(h.client.matrix.save).toHaveBeenCalledWith({
            params: { projectId, id: projectId },
            body: saveInput.body,
        })

        const copyInput = {
            params: { projectId },
            body: {
                fromEnvironmentId: environmentId,
                toEnvironmentId: secondEnvironmentId,
                dryRun: true,
            },
        }
        await h.run(service.matrixCopy(copyInput))
        expect(h.client.matrix.copy).toHaveBeenCalledWith(copyInput)
    })

    it('forwards a clone unchanged, dryRun included', async () => {
        const h = harness()
        const service = new DeclarativeService.live()

        const input = {
            params: { projectId, environmentId },
            body: {
                target: {
                    mode: 'existing' as const,
                    environmentId: secondEnvironmentId,
                },
                copy: { services: true, variables: true, resources: true },
                dryRun: true,
            },
        }
        await h.run(service.environmentClone(input))

        expect(h.client.environments.clone).toHaveBeenCalledWith(input)
    })

    it('re-asserts the literal pause confirmation at the edge', async () => {
        const h = harness()
        const service = new DeclarativeService.live()

        await h.run(
            service.environmentPause({
                params: { projectId, environmentId },
                body: { paused: true, confirm: true },
            })
        )

        expect(h.client.environments.pause).toHaveBeenCalledWith({
            params: { projectId, environmentId, id: environmentId },
            body: { paused: true, confirm: true },
        })
    })

    it('composes environments.list from the project list and one read per project', async () => {
        const h = harness()
        const service = new DeclarativeService.live()

        const view = await h.run(service.environmentsList({ query: {} }))

        expect(view.projects).toEqual(projects)
        expect(view.notChecked).toEqual([])
        expect(typeof view.generatedAt).toBe('string')
        expect(view.items).toHaveLength(2)
        expect(view.items[0]).toEqual({
            projectId,
            projectName: 'api',
            id: environmentId,
            name: 'production',
            slug: 'production',
            kind: 'stable',
            active: false,
            requireApproval: true,
            status: 'healthy',
        })
        expect(view.items[1]?.projectName).toBe('web')

        expect(h.client.list).toHaveBeenCalledTimes(1)
        expect(h.client.listEnvironments).toHaveBeenCalledTimes(2)
        expect(h.client.listEnvironments).toHaveBeenCalledWith({
            params: { id: projectId },
            query: {},
        })
    })

    it('narrows environments.list to the named project when the query gives one', async () => {
        const h = harness()
        const service = new DeclarativeService.live()

        const view = await h.run(
            service.environmentsList({ query: { projectId: secondProjectId } })
        )

        expect(view.projects).toEqual([projects[1]])
        expect(view.items).toHaveLength(1)
        expect(view.items[0]?.projectId).toBe(secondProjectId)
        expect(h.client.listEnvironments).toHaveBeenCalledTimes(1)
        expect(h.client.listEnvironments).toHaveBeenCalledWith({
            params: { id: secondProjectId },
            query: {},
        })
    })

    it('degrades a failed per-project environment read to that project id in notChecked', async () => {
        const h = harness(
            fakeClient({
                listEnvironments: vi.fn((input: { params: { id: string } }) =>
                    input.params.id === secondProjectId
                        ? Effect.fail(
                              new Error('upstream said token=super-secret')
                          )
                        : Effect.succeed({
                              environments: [
                                  environmentOf(projectId, environmentId),
                              ],
                          })
                ),
            })
        )
        const service = new DeclarativeService.live()

        const view = await h.run(service.environmentsList({ query: {} }))

        expect(view.items).toHaveLength(1)
        expect(view.items[0]?.projectId).toBe(projectId)
        expect(view.notChecked).toEqual([secondProjectId])
        expect(JSON.stringify(view)).not.toContain('super-secret')
    })

    it('degrades a failed project list to the whole source in notChecked', async () => {
        const h = harness(
            fakeClient({
                list: vi.fn(() =>
                    Effect.fail(
                        new Error('project list down token=super-secret')
                    )
                ),
            })
        )
        const service = new DeclarativeService.live()

        const view = await h.run(service.environmentsList({ query: {} }))

        expect(view.projects).toEqual([])
        expect(view.items).toEqual([])
        expect(view.notChecked).toEqual(['project list'])
        expect(JSON.stringify(view)).not.toContain('super-secret')
        expect(h.client.listEnvironments).not.toHaveBeenCalled()
    })

    it('maps promote onto the runtime deployment promote and returns its answer untouched', async () => {
        const h = harness()
        const service = new DeclarativeService.live()

        const result = await h.run(
            service.environmentPromote({
                params: { projectId, environmentId },
                body: { deploymentId, note: 'ship it' },
            })
        )

        expect(result).toEqual(promoteResult)
        expect(h.bindEffect).toHaveBeenCalledWith('runtime', deploymentContract)
        expect(h.client.promote).toHaveBeenCalledWith({
            params: { id: deploymentId },
            body: { environmentId, reason: 'ship it' },
        })
    })

    it('omits the runtime reason when the screen gave no note', async () => {
        const h = harness()
        const service = new DeclarativeService.live()

        await h.run(
            service.environmentPromote({
                params: { projectId, environmentId },
                body: { deploymentId },
            })
        )

        expect(h.client.promote).toHaveBeenCalledWith({
            params: { id: deploymentId },
            body: { environmentId },
        })
    })
})

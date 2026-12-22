import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import {
    ProjectAccessDenied,
    ProjectNotFound,
    ProjectAccessService,
    type ProjectAccessShape,
} from '@deployer/shared/core/modules/project/services/project-access.service'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'
import type {
    ComposeStack,
    ComposeStackList,
    ComposeStackListQuery,
    ComposeStackOperation,
    ComposeStackServiceResult,
} from '@deployer/runtime-contracts/modules/docker/stacks/schemas'

import {
    RuntimeConflict,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import {
    ComposeStackRuntimePort,
    type ComposeStackAdapterOutcome,
    type ComposeStackRuntimePortShape,
} from './compose-stack.adapter'
import {
    ComposeStackGitSyncUnsupported,
    ComposeStackIdempotencyConflict,
    ComposeStackOwnershipConflict,
    ComposeStackPartialFailure,
    composeRuntimeUnavailable,
    type ComposeRuntimeUnavailable,
} from './compose-stack.errors'
import { composeHashOf } from './compose-stack.rules'
import { ComposeStackService } from './compose-stack.service'
import {
    ComposeStackStore,
    type ComposeStackInsert,
    type ComposeStackOperationInsert,
    type ComposeStackOperationPatch,
    type ComposeStackPatch,
    type ComposeStackStoreShape,
} from './compose-stack.store'

const OWNER = 'owner-1'
const MEMBER = 'member-1'
const STRANGER = 'stranger-1'
const PROJECT = '11111111-1111-4111-8111-111111111111'

class MemoryStore implements ComposeStackStoreShape {
    readonly stacks = new Map<string, ComposeStack>()
    readonly operations = new Map<string, ComposeStackOperation>()
    private readonly operationOrg = new Map<string, string>()
    private readonly fingerprints = new Map<string, string | null>()
    private tick = 0
    private nextTime(): string {
        this.tick += 1
        return new Date(
            Date.UTC(2026, 11, 16, 0, 0, 0, this.tick)
        ).toISOString()
    }

    list(organizationId: string, query: ComposeStackListQuery) {
        const all = [...this.stacks.values()]
            .filter((stack) => this.orgOf(stack.id) === organizationId)
            .filter(
                (stack) =>
                    query.projectId === undefined ||
                    stack.projectId === query.projectId
            )
            .filter(
                (stack) =>
                    query.environment === undefined ||
                    stack.environment === query.environment
            )
            .filter(
                (stack) =>
                    query.status === undefined || stack.status === query.status
            )
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        const items = all.slice(query.offset, query.offset + query.limit)
        return Effect.succeed({
            items: items.map((stack) => {
                const {
                    composeContent: _content,
                    envRefs: _refs,
                    ...summary
                } = stack
                return summary
            }),
            total: all.length,
            limit: query.limit,
            offset: query.offset,
        } satisfies ComposeStackList)
    }

    get(organizationId: string, stackId: string) {
        const stack = this.stacks.get(stackId)
        return Effect.succeed(
            stack !== undefined && this.orgOf(stack.id) === organizationId
                ? stack
                : null
        )
    }

    findByName(
        organizationId: string,
        projectId: string,
        environment: string,
        name: string
    ) {
        const found =
            [...this.stacks.values()].find(
                (stack) =>
                    this.orgOf(stack.id) === organizationId &&
                    stack.projectId === projectId &&
                    stack.environment === environment &&
                    stack.name === name
            ) ?? null
        return Effect.succeed(found)
    }

    insertStack(input: ComposeStackInsert) {
        const existing = [...this.stacks.values()].find(
            (stack) =>
                this.orgOf(stack.id) === input.organizationId &&
                stack.projectId === input.projectId &&
                stack.environment === input.environment &&
                stack.name === input.name
        )
        if (existing !== undefined) {
            return Effect.fail(
                new RuntimeConflict({ reason: 'duplicate compose stack name' })
            )
        }
        const now = this.nextTime()
        const stack: ComposeStack = {
            id: input.id,
            projectId: input.projectId,
            environment: input.environment,
            name: input.name,
            origin: input.origin,
            composePath: input.composePath,
            composeContent: input.composeContent,
            composeHash: input.composeHash,
            deployedHash: input.deployedHash,
            profiles: [...input.profiles],
            envRefs: [...input.envRefs],
            sourceKind: input.sourceKind,
            sourceProvider: input.sourceProvider,
            sourceConnectionId: input.sourceConnectionId,
            sourceRepository: input.sourceRepository,
            sourceBranch: input.sourceBranch,
            sourcePath: input.sourcePath,
            sourceCommit: input.sourceCommit,
            status: input.status,
            lastOperationId: input.lastOperationId,
            lastError: input.lastError,
            rowVersion: 1,
            createdBy: input.createdBy,
            updatedBy: input.updatedBy,
            createdAt: now,
            updatedAt: now,
        }
        this.stacks.set(stack.id, stack)
        this.stackOrg.set(stack.id, input.organizationId)
        return Effect.succeed(stack)
    }

    updateStack(
        organizationId: string,
        stackId: string,
        expectedRowVersion: number,
        patch: ComposeStackPatch
    ) {
        const current = this.stacks.get(stackId)
        if (
            current === undefined ||
            this.orgOf(stackId) !== organizationId ||
            current.rowVersion !== expectedRowVersion
        ) {
            return Effect.succeed(null)
        }
        const next: ComposeStack = {
            ...current,
            ...patch,
            profiles:
                patch.profiles === undefined
                    ? current.profiles
                    : [...patch.profiles],
            envRefs:
                patch.envRefs === undefined
                    ? current.envRefs
                    : [...patch.envRefs],
            rowVersion: current.rowVersion + 1,
            updatedAt: this.nextTime(),
        }
        this.stacks.set(stackId, next)
        return Effect.succeed(next)
    }

    getOperation(organizationId: string, operationId: string) {
        const operation = this.operations.get(operationId)
        return Effect.succeed(
            operation !== undefined &&
                this.operationOrg.get(operationId) === organizationId
                ? operation
                : null
        )
    }

    findOperationByKey(
        organizationId: string,
        stackId: string,
        idempotencyKey: string
    ) {
        const found =
            [...this.operations.values()].find(
                (operation) =>
                    this.operationOrg.get(operation.id) === organizationId &&
                    operation.stackId === stackId &&
                    operation.idempotencyKey === idempotencyKey
            ) ?? null
        return Effect.succeed(found)
    }

    findActiveOperation(organizationId: string, stackId: string) {
        const found =
            [...this.operations.values()].find(
                (operation) =>
                    this.operationOrg.get(operation.id) === organizationId &&
                    operation.stackId === stackId &&
                    operation.status === 'running'
            ) ?? null
        return Effect.succeed(found)
    }

    getOperationFingerprint(organizationId: string, operationId: string) {
        return Effect.succeed(
            this.operationOrg.get(operationId) === organizationId
                ? (this.fingerprints.get(operationId) ?? null)
                : null
        )
    }

    listOperations(organizationId: string, stackId: string, limit: number) {
        const items = [...this.operations.values()]
            .filter(
                (operation) =>
                    this.operationOrg.get(operation.id) === organizationId &&
                    operation.stackId === stackId
            )
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, limit)
        return Effect.succeed(items)
    }

    insertOperation(input: ComposeStackOperationInsert) {
        const all = [...this.operations.values()].filter(
            (operation) =>
                this.operationOrg.get(operation.id) === input.organizationId &&
                operation.stackId === input.stackId
        )
        if (
            input.idempotencyKey !== null &&
            all.some(
                (operation) => operation.idempotencyKey === input.idempotencyKey
            )
        ) {
            return Effect.fail(
                new RuntimeConflict({ reason: 'duplicate idempotency key' })
            )
        }
        if (
            input.status === 'running' &&
            all.some((operation) => operation.status === 'running')
        ) {
            return Effect.fail(
                new RuntimeConflict({ reason: 'active operation exists' })
            )
        }
        const now = this.nextTime()
        const operation: ComposeStackOperation = {
            id: input.id,
            stackId: input.stackId,
            action: input.action,
            status: input.status,
            idempotencyKey: input.idempotencyKey,
            actorId: input.actorId,
            actorLabel: input.actorLabel,
            serviceResults: { ...(input.serviceResults ?? {}) },
            errorCode: input.errorCode ?? null,
            errorMessage: input.errorMessage ?? null,
            logExcerpt: input.logExcerpt ?? null,
            startedAt: now,
            finishedAt: input.finishedAt ?? null,
            createdAt: now,
            updatedAt: now,
        }
        this.operations.set(operation.id, operation)
        this.operationOrg.set(operation.id, input.organizationId)
        this.fingerprints.set(operation.id, input.requestFingerprint ?? null)
        return Effect.succeed(operation)
    }

    updateOperation(
        organizationId: string,
        operationId: string,
        patch: ComposeStackOperationPatch
    ) {
        const current = this.operations.get(operationId)
        if (
            current === undefined ||
            this.operationOrg.get(operationId) !== organizationId
        ) {
            return Effect.succeed(null)
        }
        const next: ComposeStackOperation = {
            ...current,
            ...patch,
            serviceResults:
                patch.serviceResults === undefined
                    ? current.serviceResults
                    : { ...patch.serviceResults },
            updatedAt: this.nextTime(),
        }
        this.operations.set(operationId, next)
        return Effect.succeed(next)
    }

    private readonly stackOrg = new Map<string, string>()
    private orgOf(stackId: string): string | undefined {
        return this.stackOrg.get(stackId)
    }
}

type Harness = {
    readonly store: MemoryStore
    readonly service: InstanceType<typeof ComposeStackService.live>
    readonly calls: {
        up: number
        down: number
        redeploy: number
        preflightAdopt: number
        inspect: number
        status: number
        logs: number
    }
    readonly state: {
        up: () => Effect.Effect<
            ComposeStackAdapterOutcome,
            ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
        >
        down: () => Effect.Effect<
            ComposeStackAdapterOutcome,
            ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
        >
        redeploy: () => Effect.Effect<
            ComposeStackAdapterOutcome,
            ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
        >
        logs: () => Effect.Effect<
            {
                lines: {
                    service: string | null
                    line: string
                    timestamp: string | null
                }[]
                truncated: boolean
            },
            ComposeRuntimeUnavailable | ComposeStackOwnershipConflict
        >
    }
    readonly run: <A, E>(
        effect: Effect.Effect<A, E, unknown>,
        options?: { tenant?: string; actorId?: string; role?: string }
    ) => Promise<A>
    readonly createStack: (
        overrides?: Partial<
            Parameters<
                InstanceType<typeof ComposeStackService.live>['create']
            >[0]
        >
    ) => Promise<{ stack: ComposeStack; operation: ComposeStackOperation }>
}

const SUCCESS_OUTCOME: ComposeStackAdapterOutcome = {
    status: 'succeeded',
    services: {
        web: { status: 'succeeded', containerId: 'container-web' },
    },
    logExcerpt: null,
    reason: null,
}

function success(): Effect.Effect<ComposeStackAdapterOutcome> {
    return Effect.succeed(SUCCESS_OUTCOME)
}

function makeHarness(): Harness {
    const store = new MemoryStore()
    const calls = {
        up: 0,
        down: 0,
        redeploy: 0,
        preflightAdopt: 0,
        inspect: 0,
        status: 0,
        logs: 0,
    }
    const state: Harness['state'] = {
        up: success,
        down: success,
        redeploy: success,
        logs: () => Effect.succeed({ lines: [], truncated: false }),
    }
    const adapter: ComposeStackRuntimePortShape = {
        inspect: vi.fn(() => {
            calls.inspect += 1
            return Effect.succeed({ services: [], ownedResourceCount: 0 })
        }),
        preflightAdopt: vi.fn(() => {
            calls.preflightAdopt += 1
            return Effect.succeed({
                services: [
                    {
                        service: 'web',
                        status: 'running' as const,
                        containerId: 'c-adopt',
                        serviceId: null,
                        detail: null,
                    },
                ],
                ownedResourceCount: 1,
            })
        }),
        up: vi.fn(() => {
            calls.up += 1
            return state.up()
        }),
        down: vi.fn(() => {
            calls.down += 1
            return state.down()
        }),
        redeploy: vi.fn(() => {
            calls.redeploy += 1
            return state.redeploy()
        }),
        status: vi.fn(() => {
            calls.status += 1
            return Effect.succeed({
                services: [
                    {
                        service: 'web',
                        status: 'running' as const,
                        containerId: 'container-web',
                        serviceId: null,
                        detail: null,
                    },
                ],
                ownedResourceCount: 1,
            })
        }),
        logs: vi.fn(() => {
            calls.logs += 1
            return state.logs()
        }),
    }
    const projects = new Map([
        [
            PROJECT,
            {
                id: PROJECT,
                ownerId: OWNER,
                organizationId: 'org-1',
                archivedAt: null,
            },
        ],
    ])
    const collabRoles = new Map<
        string,
        'owner' | 'maintainer' | 'deployer' | 'member'
    >([
        [`${MEMBER}:${PROJECT}`, 'member'],
        [`deployer-1:${PROJECT}`, 'deployer'],
    ])
    const access: ProjectAccessShape = {
        findProjectById: (projectId) =>
            Effect.succeed(projects.get(projectId) ?? (null as never)),
        findCollaboratorByUserAndProject: (userId, projectId) =>
            Effect.succeed(
                collabRoles.has(`${userId}:${projectId}`)
                    ? { role: collabRoles.get(`${userId}:${projectId}`)! }
                    : null
            ),
        assertProjectAccess: (projectId, requesterId, allowedRoles) =>
            Effect.gen(function* () {
                const project = projects.get(projectId)
                if (project === undefined) {
                    return yield* Effect.fail(
                        new ProjectNotFound({ projectId })
                    )
                }
                if (project.ownerId === requesterId) {
                    return project as never
                }
                const role = collabRoles.get(`${requesterId}:${projectId}`)
                if (role === undefined || !allowedRoles.includes(role)) {
                    return yield* Effect.fail(
                        new ProjectAccessDenied({
                            message:
                                'You do not have permission to perform this action',
                            projectId,
                        })
                    )
                }
                return project as never
            }),
    }
    const service = new ComposeStackService.live()
    const run = <A, E>(
        effect: Effect.Effect<A, E, unknown>,
        options: { tenant?: string; actorId?: string; role?: string } = {}
    ): Promise<A> => {
        const provided = (effect as Effect.Effect<A, E, never>).pipe(
            Effect.provideService(ComposeStackStore, store as never),
            Effect.provideService(ComposeStackRuntimePort, adapter as never),
            Effect.provideService(ProjectAccessService, access as never),
            Effect.provideService(
                CurrentActor,
                Actor.user(
                    options.actorId ?? OWNER,
                    options.role ?? 'user',
                    'session-1'
                )
            )
        )
        return runWithTenant(options.tenant ?? 'org-1', async () => {
            const exit = await Effect.runPromiseExit(provided)
            if (Exit.isSuccess(exit)) return exit.value
            throw Cause.squash(exit.cause)
        })
    }
    const createStack: Harness['createStack'] = (overrides = {}) =>
        run(
            service.create({
                projectId: PROJECT,
                environment: 'production',
                name: 'shop-stack',
                composePath: 'compose.yaml',
                composeContent: 'services:\n  web:\n    image: nginx:1\n',
                profiles: [],
                envRefs: [],
                ...overrides,
            })
        )
    return { store, service, calls, state, run, createStack }
}

async function expectRejects<E extends Error>(
    promise: Promise<unknown>,
    predicate: (error: E) => void,
    tag?: string
): Promise<void> {
    try {
        await promise
        throw new Error('Expected promise to reject')
    } catch (error) {
        if (
            error instanceof Error &&
            error.message === 'Expected promise to reject'
        ) {
            throw error
        }
        if (tag !== undefined) {
            expect((error as { _tag?: unknown })._tag).toBe(tag)
        }
        predicate(error as E)
    }
}

describe('ComposeStackService lifecycle with fake runtime adapter', () => {
    it('creates, ups, downs and redeploys with persisted real results', async () => {
        const h = makeHarness()
        const { stack, operation } = await h.createStack()
        expect(stack.status).toBe('stopped')
        expect(operation.action).toBe('create')
        expect(operation.status).toBe('succeeded')
        expect(stack.composeHash).toBe(
            composeHashOf('services:\n  web:\n    image: nginx:1\n')
        )

        const up = await h.run(
            h.service.up(stack.id, { expectedRowVersion: stack.rowVersion })
        )
        expect(up.stack.status).toBe('running')
        expect(up.stack.deployedHash).toBe(stack.composeHash)
        expect(up.operation.action).toBe('up')
        expect(up.operation.status).toBe('succeeded')
        expect(up.operation.serviceResults.web?.status).toBe('succeeded')
        expect(h.calls.up).toBe(1)

        const down = await h.run(h.service.down(stack.id, {}))
        expect(down.stack.status).toBe('stopped')
        expect(down.stack.deployedHash).toBe(stack.composeHash)
        expect(h.calls.down).toBe(1)

        const redeploy = await h.run(h.service.redeploy(stack.id, {}))
        expect(redeploy.stack.status).toBe('running')
        expect(h.calls.redeploy).toBe(1)
    })

    it('persists typed compose_runtime_unavailable without faking running', async () => {
        const h = makeHarness()
        const { stack } = await h.createStack()
        h.state.up = () =>
            Effect.fail(
                composeRuntimeUnavailable({
                    dependency: 'docker engine',
                    reason: 'socket refused',
                    manualPath: 'start docker manually',
                })
            )
        await expectRejects(
            h.run(h.service.up(stack.id, {})),
            (error: ComposeRuntimeUnavailable) => {
                expect(error.code).toBe('compose_runtime_unavailable')
                expect(error.dependency).toBe('docker engine')
                expect(error.manualPath).toBe('start docker manually')
            },
            'ComposeRuntimeUnavailable'
        )
        const persisted = await h.run(h.service.get(stack.id))
        expect(persisted.status).toBe('stopped')
        expect(persisted.deployedHash).toBeNull()
        expect(persisted.lastError).toContain('socket refused')
        const ops = await h.run(h.service.operations(stack.id, { limit: 10 }))
        const latest = ops.items.find((entry) => entry.action === 'up')
        expect(latest?.status).toBe('refused')
        expect(latest?.errorCode).toBe('compose_runtime_unavailable')
    })

    it('persists partial failure as partial op + degraded stack and retains deployed hash', async () => {
        const h = makeHarness()
        const { stack } = await h.createStack()
        const first = await h.run(h.service.up(stack.id, {}))
        const oldDeployed = first.stack.deployedHash
        expect(oldDeployed).toBe(stack.composeHash)

        const updated = await h.run(
            h.service.update(stack.id, {
                expectedRowVersion: first.stack.rowVersion,
                composeContent:
                    'services:\n  web:\n    image: nginx:2\n  worker:\n    image: busybox:1\n',
            })
        )
        h.state.redeploy = () =>
            Effect.succeed({
                status: 'partial',
                services: {
                    web: { status: 'succeeded', containerId: 'c-web' },
                    worker: { status: 'failed', error: 'exit 1' },
                },
                logExcerpt: 'worker exited 1',
                reason: 'worker failed',
            })

        const operationsBefore = (
            await h.run(h.service.operations(stack.id, { limit: 20 }))
        ).items.length
        await expectRejects(
            h.run(h.service.redeploy(stack.id, {})),
            (error: ComposeStackPartialFailure) => {
                expect(error.code).toBe('compose_stack_partial_failure')
                expect(error.succeeded).toEqual(['web'])
                expect(error.failed).toEqual([
                    { service: 'worker', error: 'exit 1' },
                ])
                expect(error.reason).toBe('worker failed')
                expect(error.operationId).toBeTruthy()
            },
            'ComposeStackPartialFailure'
        )
        const persisted = await h.run(h.service.get(stack.id))
        expect(persisted.status).toBe('degraded')
        expect(persisted.deployedHash).toBe(oldDeployed)
        expect(persisted.composeHash).toBe(
            composeHashOf(
                'services:\n  web:\n    image: nginx:2\n  worker:\n    image: busybox:1\n'
            )
        )
        const ops = await h.run(h.service.operations(stack.id, { limit: 20 }))
        expect(ops.items.length).toBe(operationsBefore + 1)
        const latest = ops.items[0]!
        expect(latest.action).toBe('redeploy')
        expect(latest.status).toBe('partial')
        expect(latest.serviceResults.web?.status).toBe('succeeded')
        expect(latest.serviceResults.worker?.status).toBe('failed')
        expect(latest.finishedAt).not.toBeNull()
        expect(updated.stack.rowVersion).toBeGreaterThan(1)
    })

    it('refuses ownership conflicts and keeps previous stack status', async () => {
        const h = makeHarness()
        const { stack } = await h.createStack()
        h.state.up = () =>
            Effect.fail(
                new ComposeStackOwnershipConflict({
                    code: 'compose_stack_ownership_conflict',
                    resource: 'container web',
                    owner: 'deployment other',
                    reason: 'owned elsewhere',
                })
            )
        await expectRejects(
            h.run(h.service.up(stack.id, {})),
            (error: ComposeStackOwnershipConflict) => {
                expect(error.code).toBe('compose_stack_ownership_conflict')
                expect(error.resource).toBe('container web')
                expect(error.owner).toBe('deployment other')
            },
            'ComposeStackOwnershipConflict'
        )
        const persisted = await h.run(h.service.get(stack.id))
        expect(persisted.status).toBe('stopped')
        const ops = await h.run(h.service.operations(stack.id, { limit: 10 }))
        expect(ops.items[0]?.status).toBe('refused')
        expect(ops.items[0]?.errorCode).toBe('compose_stack_ownership_conflict')
    })

    it('rejects stale expectedRowVersion and active operation exclusion before calling the adapter', async () => {
        const h = makeHarness()
        const { stack } = await h.createStack()
        await expectRejects(
            h.run(
                h.service.up(stack.id, {
                    expectedRowVersion: stack.rowVersion + 5,
                })
            ),
            (error: RuntimeConflict) => {
                expect(error.reason).toContain('Stale row version')
            },
            'RuntimeConflict'
        )
        expect(h.calls.up).toBe(0)

        await h.run(
            h.store.insertOperation({
                id: randomUUID(),
                stackId: stack.id,
                organizationId: 'org-1',
                action: 'update',
                status: 'running',
                idempotencyKey: null,
                actorId: OWNER,
                actorLabel: OWNER,
            })
        )
        await expectRejects(
            h.run(h.service.up(stack.id, {})),
            (error: RuntimeConflict) => {
                expect(error.reason).toContain('already running')
            },
            'RuntimeConflict'
        )
        await expectRejects(
            h.run(
                h.service.update(stack.id, {
                    expectedRowVersion: stack.rowVersion,
                    composeContent: 'services: {}',
                })
            ),
            (error: RuntimeConflict) => {
                expect(error.reason).toContain('already running')
            },
            'RuntimeConflict'
        )
        expect(h.calls.up).toBe(0)
    })

    it('replays a same-key idempotent operation and conflicts on a different action', async () => {
        const h = makeHarness()
        const { stack } = await h.createStack()
        const first = await h.run(h.service.up(stack.id, {}, 'key-1'))
        const replay = await h.run(h.service.up(stack.id, {}, 'key-1'))
        expect(replay.operation.id).toBe(first.operation.id)
        expect(h.calls.up).toBe(1)

        await expectRejects(
            h.run(
                h.service.up(
                    stack.id,
                    { expectedRowVersion: stack.rowVersion + 1 },
                    'key-1'
                )
            ),
            (error: ComposeStackIdempotencyConflict) => {
                expect(error.reason).toContain('different request body')
            },
            'ComposeStackIdempotencyConflict'
        )
        expect(h.calls.up).toBe(1)

        await expectRejects(
            h.run(h.service.down(stack.id, {}, 'key-1')),
            (error: ComposeStackIdempotencyConflict) => {
                expect(error.action).toBe('down')
                expect(error.existingAction).toBe('up')
            },
            'ComposeStackIdempotencyConflict'
        )
        expect(h.calls.down).toBe(0)
    })

    it('refuses cross-tenant reads/actions as not found and non-member same-tenant as forbidden', async () => {
        const h = makeHarness()
        const { stack } = await h.createStack()
        await expectRejects(
            h.run(h.service.get(stack.id), {
                tenant: 'org-2',
                actorId: 'other-owner',
            }),
            () => undefined,
            'RuntimeNotFound'
        )
        await expectRejects(
            h.run(h.service.up(stack.id, {}), {
                tenant: 'org-2',
                actorId: 'other-owner',
            }),
            () => undefined,
            'RuntimeNotFound'
        )
        const otherList = await h.run(
            h.service.list({ limit: 50, offset: 0 }),
            {
                tenant: 'org-2',
                actorId: 'other-owner',
            }
        )
        expect(otherList.items).toEqual([])
        expect(otherList.total).toBe(0)

        await expectRejects(
            h.run(h.service.get(stack.id), { actorId: STRANGER }),
            (error: RuntimeForbidden) => {
                expect(error.reason).toContain('permission')
            },
            'RuntimeForbidden'
        )
        await expectRejects(
            h.run(h.service.up(stack.id, {}), { actorId: STRANGER }),
            () => undefined,
            'RuntimeForbidden'
        )
        await expectRejects(
            h.run(
                h.service.list({ projectId: PROJECT, limit: 50, offset: 0 }),
                { actorId: STRANGER }
            ),
            () => undefined,
            'RuntimeForbidden'
        )
        expect(h.calls.up).toBe(0)
        // A member can read but not mutate (write ceiling is owner/maintainer/deployer).
        expect(
            (await h.run(h.service.get(stack.id), { actorId: MEMBER })).id
        ).toBe(stack.id)
        await expectRejects(
            h.run(h.service.up(stack.id, {}), { actorId: MEMBER }),
            () => undefined,
            'RuntimeForbidden'
        )
    })

    it('refuses git sync for unsupported providers with typed refusal and no content change', async () => {
        const h = makeHarness()
        const { stack } = await h.createStack({
            source: {
                provider: 'gitlab',
                repository: 'acme/shop',
                branch: 'main',
            },
        })
        const before = await h.run(h.service.get(stack.id))
        await expectRejects(
            h.run(h.service.gitSync(stack.id, {})),
            (error: ComposeStackGitSyncUnsupported) => {
                expect(error.code).toBe('compose_stack_git_sync_unsupported')
                expect(error.provider).toBe('gitlab')
                expect(error.manualPath).toContain('paste')
            },
            'ComposeStackGitSyncUnsupported'
        )
        const after = await h.run(h.service.get(stack.id))
        expect(after.composeContent).toBe(before.composeContent)
        expect(after.composeHash).toBe(before.composeHash)
        const ops = await h.run(h.service.operations(stack.id, { limit: 10 }))
        expect(ops.items[0]?.action).toBe('git_sync')
        expect(ops.items[0]?.status).toBe('refused')
        expect(ops.items[0]?.errorCode).toBe(
            'compose_stack_git_sync_unsupported'
        )
    })

    it('adopts existing resources by label and refuses duplicate or name collisions', async () => {
        const h = makeHarness()
        const adopted = await h.run(
            h.service.adopt({
                projectId: PROJECT,
                environment: 'production',
                name: 'legacy-stack',
                adoptExisting: true,
                composePath: 'compose.yaml',
                composeContent: 'services:\n  web:\n    image: nginx:1\n',
                profiles: [],
                envRefs: [],
            })
        )
        expect(adopted.stack.origin).toBe('adopted')
        expect(adopted.stack.status).toBe('running')
        expect(adopted.operation.action).toBe('adopt')
        expect(adopted.operation.serviceResults.web?.status).toBe('succeeded')

        await expectRejects(
            h.run(
                h.service.adopt({
                    projectId: PROJECT,
                    environment: 'production',
                    name: 'legacy-stack',
                    adoptExisting: true,
                    composePath: 'compose.yaml',
                    composeContent: 'services:\n  web:\n    image: nginx:1\n',
                    profiles: [],
                    envRefs: [],
                })
            ),
            () => undefined,
            'ComposeStackOwnershipConflict'
        )
        await expectRejects(
            h.createStack({ name: 'legacy-stack' }),
            () => undefined,
            'ComposeStackOwnershipConflict'
        )
        // Validation failures stay validation errors, not success.
        await expectRejects(
            h.createStack({
                expectedComposeHash: '0'.repeat(64),
                name: 'hash-check',
            }),
            (error: RuntimeInvalid) => {
                expect(error.reason).toContain('Expected compose hash')
            },
            'RuntimeInvalid'
        )
    })

    it('bounds and redacts logs, and preserves operation excerpts', async () => {
        const h = makeHarness()
        const { stack } = await h.createStack()
        h.state.logs = () =>
            Effect.succeed({
                lines: [
                    {
                        service: 'web',
                        line: 'PASSWORD=supersecret',
                        timestamp: null,
                    },
                    { service: 'web', line: 'line 2', timestamp: null },
                    { service: 'web', line: 'line 3', timestamp: null },
                    { service: 'web', line: 'line 4', timestamp: null },
                ],
                truncated: false,
            })
        const logOp = await h.run(
            h.store.insertOperation({
                id: randomUUID(),
                stackId: stack.id,
                organizationId: 'org-1',
                action: 'up',
                status: 'succeeded',
                idempotencyKey: null,
                actorId: OWNER,
                actorLabel: OWNER,
                logExcerpt: 'TOKEN=leaked\nrunner line',
                finishedAt: new Date().toISOString(),
            })
        )
        const logs = await h.run(
            h.service.logs(stack.id, { tail: 3, operationId: logOp.id })
        )
        expect(logs.lines.length).toBe(3)
        expect(logs.truncated).toBe(true)
        expect(logs.lines.map((entry) => entry.line).join('\n')).not.toContain(
            'supersecret'
        )
        expect(logs.lines.map((entry) => entry.line).join('\n')).not.toContain(
            'leaked'
        )
        expect(logs.lines.map((entry) => entry.line).join('\n')).toContain(
            '[redacted]'
        )
        expect(logs.operationId).toBe(logOp.id)
    })
})

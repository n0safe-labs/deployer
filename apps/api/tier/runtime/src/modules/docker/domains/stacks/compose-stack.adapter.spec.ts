import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Cause, Effect, Exit } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import type { ComposeStack } from '@deployer/runtime-contracts/modules/docker/stacks/schemas'

import { ComposeRuntimeRunner } from '../../../runners/compose/compose-runtime-runner.service'
import {
    ComposeStackRuntimeAdapter,
    type ComposeStackRuntimePortShape,
} from './compose-stack.adapter'
import {
    ComposeStackOwnershipConflict,
    type ComposeRuntimeUnavailable,
} from './compose-stack.errors'

const STACK_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '11111111-1111-4111-8111-111111111111'

function makeStack(overrides: Partial<ComposeStack> = {}): ComposeStack {
    const now = '2026-12-16T00:00:00.000Z'
    return {
        id: STACK_ID,
        projectId: PROJECT_ID,
        environment: 'production',
        name: 'shop',
        origin: 'managed',
        composePath: 'deploy/compose.yaml',
        composeContent:
            'services:\n  web:\n    image: nginx:1\n  worker:\n    image: busybox:1\n',
        composeHash: 'a'.repeat(64),
        deployedHash: null,
        profiles: [],
        envRefs: [],
        sourceKind: 'paste',
        sourceProvider: null,
        sourceConnectionId: null,
        sourceRepository: null,
        sourceBranch: null,
        sourcePath: null,
        sourceCommit: null,
        status: 'stopped',
        lastOperationId: null,
        lastError: null,
        rowVersion: 1,
        createdBy: 'owner-1',
        updatedBy: 'owner-1',
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

type FakeContainer = {
    Id: string
    Names: string[]
    State: string
    Labels: Record<string, string>
}

type FakeService = {
    ID: string
    Spec: { Name: string; Labels: Record<string, string> }
    UpdateStatus?: { State?: string; Message?: string }
}

type FakeEngine = {
    readonly engine: DockerEngineShape
    containers: FakeContainer[]
    services: FakeService[]
    readonly removeContainer: ReturnType<typeof vi.fn>
    readonly removeService: ReturnType<typeof vi.fn>
    readonly listTasks: ReturnType<typeof vi.fn>
    readonly readLogs: ReturnType<typeof vi.fn>
    setPing: (value: boolean) => void
}

function makeEngine(
    containers: FakeContainer[] = [],
    services: FakeService[] = []
): FakeEngine {
    let ping = true
    const state = {
        containers,
        services,
    }
    const removeContainer = vi.fn((id: string) =>
        Effect.sync(() => {
            state.containers = state.containers.filter(
                (entry) => entry.Id !== id
            )
        })
    )
    const removeService = vi.fn((name: string) =>
        Effect.sync(() => {
            state.services = state.services.filter(
                (entry) => entry.Spec.Name !== name
            )
        })
    )
    const listTasks = vi.fn(() =>
        Effect.succeed([
            {
                ID: 't1',
                ServiceID: 's1',
                DesiredState: 'running',
                Status: { State: 'running' },
            },
        ])
    )
    const readLogs = vi.fn(() => Effect.succeed('PASSWORD=abc\nline 2\nline 3'))
    const engine = {
        ping: vi.fn(() => Effect.succeed(ping)),
        info: vi.fn(() => Effect.succeed({})),
        containers: {
            list: vi.fn(() => Effect.succeed(state.containers)),
            remove: removeContainer,
        },
        swarmServices: {
            list: vi.fn(() => Effect.succeed(state.services)),
            listTasks,
            remove: removeService,
            logs: vi.fn(() => Effect.succeed('service line')),
        },
        logs: { read: readLogs },
    } as unknown as DockerEngineShape
    return {
        engine,
        get containers() {
            return state.containers
        },
        set containers(next) {
            state.containers = next
        },
        get services() {
            return state.services
        },
        set services(next) {
            state.services = next
        },
        removeContainer,
        removeService,
        listTasks,
        readLogs,
        setPing: (value) => {
            ping = value
        },
    }
}

type RunnerOverrides = {
    readonly onRun?: (input: { deployment: { deploymentId: string } }) => void
}

function makeRunner(engine: FakeEngine, overrides: RunnerOverrides = {}) {
    return {
        runnerType: 'docker_compose',
        executeRuntime: vi.fn(
            (input: { deployment: { deploymentId: string } }) =>
                Effect.sync(() => {
                    overrides.onRun?.(input)
                    const labels = {
                        'deployer.deployment_id': input.deployment.deploymentId,
                        'deployer.compose_service': 'web',
                        'com.docker.compose.service': 'web',
                    }
                    engine.containers.push({
                        Id: 'c-web',
                        Names: ['/deployer-web'],
                        State: 'running',
                        Labels: labels,
                    })
                    return {
                        containerId: 'c-web',
                        containerName: 'deployer-web',
                        containerImage: 'nginx:1',
                    } as never
                })
        ),
    }
}

async function run<A, E>(
    effect: Effect.Effect<A, E, unknown>,
    context: {
        readonly engine?: DockerEngineShape
        readonly runner?: ReturnType<typeof makeRunner>
    } = {}
): Promise<A> {
    let provided = effect as Effect.Effect<A, E, never>
    if (context.engine !== undefined) {
        provided = provided.pipe(
            Effect.provideService(DockerEngine, context.engine as never)
        )
    }
    if (context.runner !== undefined) {
        provided = provided.pipe(
            Effect.provideService(ComposeRuntimeRunner, context.runner as never)
        )
    }
    const exit = await Effect.runPromiseExit(provided)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

const workspaces: string[] = []

async function workspace(): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'stack-workspace-'))
    workspaces.push(dir)
    vi.stubEnv('WORKSPACE_DIR', dir)
    return dir
}

afterEach(async () => {
    vi.unstubAllEnvs()
    while (workspaces.length > 0) {
        const dir = workspaces.pop()
        if (dir !== undefined) await rm(dir, { recursive: true, force: true })
    }
})

const adapter: ComposeStackRuntimePortShape =
    new ComposeStackRuntimeAdapter.live()

describe('live compose runtime adapter', () => {
    it('writes the persisted compose file and calls the runner once for a multi-service stack', async () => {
        const dir = await workspace()
        const engine = makeEngine()
        const runner = makeRunner(engine, {
            onRun: () => {
                engine.containers.push({
                    Id: 'c-worker',
                    Names: ['/deployer-worker'],
                    State: 'running',
                    Labels: {
                        'deployer.deployment_id': STACK_ID,
                        'deployer.compose_service': 'worker',
                        'com.docker.compose.service': 'worker',
                    },
                })
            },
        })
        const stack = makeStack()
        const outcome = await run(adapter.up(stack), {
            engine: engine.engine,
            runner,
        })
        expect(runner.executeRuntime).toHaveBeenCalledTimes(1)
        const input = runner.executeRuntime.mock.calls[0]?.[0] as {
            deployment: { deploymentId: string; environment: string }
            runtimeRunnerOptions: { dockerCompose: { composeFile: string } }
        }
        expect(input.deployment.deploymentId).toBe(STACK_ID)
        expect(input.runtimeRunnerOptions.dockerCompose.composeFile).toBe(
            'deploy/compose.yaml'
        )
        const written = await readFile(
            path.join(dir, `deployment-${STACK_ID}`, 'deploy', 'compose.yaml'),
            'utf8'
        )
        expect(written).toBe(stack.composeContent)
        expect(outcome.status).toBe('succeeded')
        expect(outcome.services.web?.containerId).toBe('c-web')
        expect(outcome.services.worker?.containerId).toBe('c-worker')

        const status = await run(adapter.status(stack), {
            engine: engine.engine,
            runner,
        })
        expect(status.ownedResourceCount).toBe(2)
        expect(status.services.map((service) => service.service)).toEqual([
            'web',
            'worker',
        ])
        expect(
            status.services.every((service) => service.status === 'running')
        ).toBe(true)
    })

    it('inspects ownership labels and refuses before runner/file mutation on a foreign owner', async () => {
        const dir = await workspace()
        const engine = makeEngine(
            [
                {
                    Id: 'c-foreign',
                    Names: ['/foreign-web'],
                    State: 'running',
                    Labels: {
                        'deployer.deployment_id': 'other-deployment',
                        'com.docker.compose.project': 'shop',
                    },
                },
            ],
            []
        )
        const runner = makeRunner(engine)
        let caught: unknown = null
        try {
            await run(adapter.up(makeStack()), {
                engine: engine.engine,
                runner,
            })
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(ComposeStackOwnershipConflict)
        expect((caught as ComposeStackOwnershipConflict).code).toBe(
            'compose_stack_ownership_conflict'
        )
        expect((caught as ComposeStackOwnershipConflict).owner).toContain(
            'other-deployment'
        )
        expect(runner.executeRuntime).not.toHaveBeenCalled()
        await expect(
            stat(
                path.join(
                    dir,
                    `deployment-${STACK_ID}`,
                    'deploy',
                    'compose.yaml'
                )
            )
        ).rejects.toThrow()
    })

    it('checks ownership before down and removes only owned containers/services', async () => {
        const foreign: FakeContainer = {
            Id: 'c-foreign',
            Names: ['/foreign'],
            State: 'running',
            Labels: {
                'deployer.deployment_id': 'other-deployment',
                'com.docker.compose.project': 'shop',
            },
        }
        const owned: FakeContainer = {
            Id: 'c-owned',
            Names: ['/owned'],
            State: 'running',
            Labels: {
                'deployer.deployment_id': STACK_ID,
                'com.docker.compose.service': 'web',
                'deployer.compose_service': 'web',
            },
        }
        const engine = makeEngine([owned, foreign], [])
        const runner = makeRunner(engine)
        let conflict: unknown = null
        try {
            await run(adapter.down(makeStack()), {
                engine: engine.engine,
                runner,
            })
        } catch (error) {
            conflict = error
        }
        expect(conflict).toBeInstanceOf(ComposeStackOwnershipConflict)
        expect(engine.removeContainer).not.toHaveBeenCalled()

        engine.containers = [owned]
        engine.services = [
            {
                ID: 'svc-1',
                Spec: {
                    Name: 'deployer-project-api',
                    Labels: {
                        'deployer.deployment_id': STACK_ID,
                        'deployer.compose_service': 'api',
                    },
                },
            },
        ]
        const outcome = await run(adapter.down(makeStack()), {
            engine: engine.engine,
            runner,
        })
        expect(outcome.status).toBe('succeeded')
        expect(engine.removeContainer).toHaveBeenCalledWith('c-owned')
        expect(engine.removeService).toHaveBeenCalledWith(
            'deployer-project-api'
        )
    })

    it('maps missing engine/runner to typed compose_runtime_unavailable with dependency and manual path', async () => {
        await workspace()
        const stack = makeStack()
        let missingEngine: unknown = null
        try {
            await run(adapter.up(stack), { runner: makeRunner(makeEngine()) })
        } catch (error) {
            missingEngine = error
        }
        expect((missingEngine as ComposeRuntimeUnavailable)._tag).toBe(
            'ComposeRuntimeUnavailable'
        )
        expect((missingEngine as ComposeRuntimeUnavailable).code).toBe(
            'compose_runtime_unavailable'
        )
        expect(
            (missingEngine as ComposeRuntimeUnavailable).dependency
        ).toContain('docker engine')
        expect(
            (missingEngine as ComposeRuntimeUnavailable).manualPath.length
        ).toBeGreaterThan(0)

        const engine = makeEngine()
        engine.setPing(false)
        let unreachable: unknown = null
        try {
            await run(adapter.status(stack), {
                engine: engine.engine,
                runner: makeRunner(engine),
            })
        } catch (error) {
            unreachable = error
        }
        expect((unreachable as ComposeRuntimeUnavailable).dependency).toContain(
            'docker engine'
        )

        const reachable = makeEngine()
        let missingRunner: unknown = null
        try {
            await run(adapter.up(stack), { engine: reachable.engine })
        } catch (error) {
            missingRunner = error
        }
        expect((missingRunner as ComposeRuntimeUnavailable).code).toBe(
            'compose_runtime_unavailable'
        )
        expect(
            (missingRunner as ComposeRuntimeUnavailable).dependency
        ).toContain('compose runner')
        expect(
            (missingRunner as ComposeRuntimeUnavailable).manualPath
        ).toContain('docker compose')
    })

    it('reads bounded redacted logs from owned containers', async () => {
        await workspace()
        const engine = makeEngine([
            {
                Id: 'c-log',
                Names: ['/logs'],
                State: 'running',
                Labels: {
                    'deployer.deployment_id': STACK_ID,
                    'deployer.compose_service': 'web',
                    'com.docker.compose.service': 'web',
                },
            },
        ])
        const logs = await run(adapter.logs(makeStack(), { tail: 2 }), {
            engine: engine.engine,
        })
        expect(engine.readLogs).toHaveBeenCalledWith(
            'c-log',
            expect.objectContaining({ tail: 2 })
        )
        expect(logs.lines.length).toBe(2)
        expect(logs.truncated).toBe(true)
        expect(logs.lines.map((entry) => entry.line).join('\n')).not.toContain(
            'abc'
        )
    })
})

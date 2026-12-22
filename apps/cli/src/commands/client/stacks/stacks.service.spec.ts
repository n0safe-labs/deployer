import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    BffClient,
    type BffClientShape,
    type BffEffectClient,
} from '../../../client/bff-client'
import {
    CredentialStore,
    type CredentialStoreShape,
} from '../../../client/credential-store'

import { StacksListCommand, StacksLogsCommand } from './stacks.command'
import { StacksCommandService, type StackActionOptions } from './stacks.service'

import type { CliError } from '../../../runtime/output-errors/errors'

const STACK_ID = '22222222-2222-4222-8222-222222222222'
const OPERATION_ID = '33333333-3333-4333-8333-333333333333'

const STACK = {
    id: STACK_ID,
    projectId: '11111111-1111-4111-8111-111111111111',
    environment: 'production',
    name: 'shop',
    origin: 'managed',
    composePath: 'compose.yaml',
    composeContent: 'services:\n  web:\n    image: nginx:1\n',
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
    status: 'running',
    lastOperationId: null,
    lastError: null,
    rowVersion: 3,
    createdBy: 'u1',
    updatedBy: 'u1',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
}

const OPERATION = {
    id: OPERATION_ID,
    stackId: STACK_ID,
    action: 'up',
    status: 'succeeded',
    idempotencyKey: null,
    actorId: 'u1',
    actorLabel: 'u1',
    serviceResults: {},
    errorCode: null,
    errorMessage: null,
    logExcerpt: null,
    startedAt: '2026-12-16T00:00:00.000Z',
    finishedAt: '2026-12-16T00:00:01.000Z',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:01.000Z',
}

const emptyStore = {} as CredentialStoreShape

function bffWith(client: unknown): BffClientShape {
    return {
        connect: () =>
            Effect.succeed({
                apiUrl: 'http://bff.test',
                profile: null,
                credential: null,
                client: client as BffEffectClient,
            }),
    }
}

async function run<A, E>(
    effect: Effect.Effect<A, E, BffClient | CredentialStore>,
    client: unknown
): Promise<A> {
    const exit = await Effect.runPromiseExit(
        effect.pipe(
            Effect.provideService(BffClient, bffWith(client)),
            Effect.provideService(CredentialStore, emptyStore)
        )
    )
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

async function expectCliError(
    promise: Promise<unknown>,
    predicate: (error: CliError) => void
): Promise<void> {
    try {
        await promise
        throw new Error('Expected rejection')
    } catch (error) {
        if (error instanceof Error && error.message === 'Expected rejection')
            throw error
        predicate(error as CliError)
    }
}

describe('CLI stacks service', () => {
    it('forwards list filters and renders stack rows without compose content', async () => {
        const list = vi.fn(() =>
            Effect.succeed({
                items: [{ ...STACK, composeContent: undefined }],
                total: 1,
                limit: 10,
                offset: 0,
            })
        )
        const service = new StacksCommandService.live()
        const result = await run(
            service.list({
                projectId: STACK.projectId,
                environment: 'production',
                status: 'running',
                limit: 10,
                offset: 0,
            }),
            { stacks: { list } }
        )
        expect(list).toHaveBeenCalledWith({
            query: {
                projectId: STACK.projectId,
                environment: 'production',
                status: 'running',
                limit: 10,
                offset: 0,
            },
        })
        expect(result.human).toContain('shop')
        expect(result.human).not.toContain('services:')
    })

    it('up forwards expectedRowVersion and succeeds without confirmation', async () => {
        const up = vi.fn(() =>
            Effect.succeed({ stack: STACK, operation: OPERATION })
        )
        const service = new StacksCommandService.live()
        const result = await run(
            service.up({
                stackId: STACK_ID,
                expectedRowVersion: 3,
                yes: false,
            }),
            { stacks: { up } }
        )
        expect(up).toHaveBeenCalledWith({
            params: { stackId: STACK_ID },
            body: { expectedRowVersion: 3 },
        })
        expect(result.data.stack.id).toBe(STACK_ID)
    })

    it('refuses destructive down/redeploy without --yes or interactive confirmation', async () => {
        const down = vi.fn(() =>
            Effect.succeed({ stack: STACK, operation: OPERATION })
        )
        const redeploy = vi.fn(() =>
            Effect.succeed({ stack: STACK, operation: OPERATION })
        )
        const service = new StacksCommandService.live()
        const base: StackActionOptions = { stackId: STACK_ID, yes: false }
        await expectCliError(
            run(service.down(base), { stacks: { down } }),
            (error) => {
                expect(error.code).toBe('CONFIRMATION_REQUIRED')
                expect(error.reason).toContain('non-interactive')
                expect(error.hint).toContain('--yes')
            }
        )
        expect(down).not.toHaveBeenCalled()
        await expectCliError(
            run(service.redeploy(base), { stacks: { redeploy } }),
            (error) => {
                expect(error.code).toBe('CONFIRMATION_REQUIRED')
                expect(error.hint).toContain('--yes')
            }
        )
        expect(redeploy).not.toHaveBeenCalled()

        await expectCliError(
            run(
                service.down({
                    ...base,
                    confirm: () => Promise.resolve(false),
                }),
                {
                    stacks: { down },
                }
            ),
            (error) => {
                expect(error.code).toBe('ACTION_CANCELLED')
            }
        )
        expect(down).not.toHaveBeenCalled()

        await run(
            service.down({ ...base, confirm: () => Promise.resolve(true) }),
            {
                stacks: { down },
            }
        )
        expect(down).toHaveBeenCalledTimes(1)
        await run(service.redeploy({ ...base, yes: true }), {
            stacks: { redeploy },
        })
        expect(redeploy).toHaveBeenCalledTimes(1)
    })

    it('redacts log secrets in human output and forwards bounded tail/service filters', async () => {
        const logs = vi.fn(() =>
            Effect.succeed({
                stackId: STACK_ID,
                operationId: null,
                lines: [
                    {
                        service: 'web',
                        line: 'PASSWORD=supersecret',
                        timestamp: null,
                    },
                    { service: 'web', line: 'line 2', timestamp: null },
                ],
                truncated: false,
                generatedAt: '2026-12-16T00:00:00.000Z',
            })
        )
        const service = new StacksCommandService.live()
        const result = await run(
            service.logs({
                stackId: STACK_ID,
                tail: 1000,
                service: 'web',
            }),
            { stacks: { logs } }
        )
        expect(logs).toHaveBeenCalledWith({
            params: { stackId: STACK_ID },
            query: { tail: 1000, service: 'web' },
        })
        expect(result.human).not.toContain('supersecret')
        expect(result.human).toContain('[redacted]')
    })

    it('translates typed compose runtime unavailable and partial failure errors loudly', async () => {
        const unavailable = Object.assign(new Error('unavailable'), {
            code: 'COMPOSE_RUNTIME_UNAVAILABLE',
            status: 424,
            data: {
                code: 'compose_runtime_unavailable',
                message: 'socket refused',
                dependency: 'docker engine',
                manualPath: 'start docker manually',
            },
        })
        const service = new StacksCommandService.live()
        await expectCliError(
            run(service.up({ stackId: STACK_ID, yes: false }), {
                stacks: { up: vi.fn(() => Effect.fail(unavailable)) },
            }),
            (error) => {
                expect(error.code).toBe('COMPOSE_RUNTIME_UNAVAILABLE')
                expect(error.exitCode).toBe(5)
                expect(error.reason).toContain('docker engine')
                expect(error.hint).toBe('start docker manually')
            }
        )

        const partial = Object.assign(new Error('partial'), {
            code: 'COMPOSE_STACK_PARTIAL_FAILURE',
            status: 502,
            data: {
                code: 'compose_stack_partial_failure',
                message: 'worker failed',
                operationId: OPERATION_ID,
                succeeded: ['web'],
                failed: [{ service: 'worker', error: 'exit 1' }],
                reason: 'worker failed',
            },
        })
        await expectCliError(
            run(service.redeploy({ stackId: STACK_ID, yes: true }), {
                stacks: {
                    redeploy: vi.fn(() => Effect.fail(partial)),
                },
            }),
            (error) => {
                expect(error.code).toBe('COMPOSE_STACK_PARTIAL_FAILURE')
                expect(error.details).toMatchObject({
                    operationId: OPERATION_ID,
                    succeeded: ['web'],
                    failed: ['worker: exit 1'],
                })
                expect(error.hint).toContain('worker: exit 1')
            }
        )
    })

    it('git-sync refusal names provider/manual path and never claims success', async () => {
        const refusal = Object.assign(new Error('unsupported'), {
            code: 'COMPOSE_STACK_GIT_SYNC_UNSUPPORTED',
            status: 400,
            data: {
                code: 'compose_stack_git_sync_unsupported',
                message: 'provider gitlab cannot sync',
                provider: 'gitlab',
                manualPath: 'paste the compose file manually',
            },
        })
        const service = new StacksCommandService.live()
        await expectCliError(
            run(service.gitSync({ stackId: STACK_ID }), {
                stacks: {
                    gitSync: vi.fn(() => Effect.fail(refusal)),
                },
            }),
            (error) => {
                expect(error.code).toBe('COMPOSE_STACK_GIT_SYNC_UNSUPPORTED')
                expect(error.reason).toContain('gitlab')
                expect(error.hint).toContain('paste')
            }
        )
    })
})

describe('CLI stacks commands usage errors', () => {
    it('rejects invalid log tail bounds and extra list args with usage errors', async () => {
        const logs = new StacksLogsCommand()
        const logEffect = logs.execute([STACK_ID], { tail: '1001' })
        const logExit = await Effect.runPromiseExit(logEffect as never)
        expect(Exit.isFailure(logExit)).toBe(true)
        if (Exit.isFailure(logExit)) {
            expect(
                (Cause.squash(logExit.cause) as { code?: string }).code
            ).toBe('USAGE')
        }

        const list = new StacksListCommand()
        const listExit = await Effect.runPromiseExit(
            list.execute(['unexpected'], {}) as never
        )
        expect(Exit.isFailure(listExit)).toBe(true)
        if (Exit.isFailure(listExit)) {
            expect(
                (Cause.squash(listExit.cause) as { code?: string }).code
            ).toBe('USAGE')
        }
    })
})

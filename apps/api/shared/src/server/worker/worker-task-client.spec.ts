import { Cause, Effect, Exit } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '../../core/modules/auth/orpc/secrets'
import {
    SYSTEM_ACTOR_HEADER,
    verifySystemActorClaim,
} from '../../core/modules/auth/system-actor/system-actor'
import { ServiceClients } from '../service-client/service-client'

import { WorkerTaskClient, WorkerTaskUnavailable } from './worker-task-client'

import type { ServiceClientRegistry } from '../service-client/service-client'
import type { RouterContract } from '@orpc/contract'

const bff = vi.hoisted(() => ({
    links: [] as {
        contract: unknown
        options: {
            origin: string
            headers: () => Record<string, string>
        }
    }[],
    calls: [] as {
        input: { task: string }
        headers: Record<string, string>
    }[],
}))

vi.mock('@orpc/openapi/fetch', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@orpc/openapi/fetch')>()
    return {
        ...actual,
        OpenAPILink: class {
            constructor(
                contract: unknown,
                options: {
                    origin: string
                    headers: () => Record<string, string>
                }
            ) {
                bff.links.push({ contract, options })
            }
        },
    }
})

vi.mock('@orpc/client', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@orpc/client')>()
    return {
        ...actual,
        createORPCClient: () => {
            const link = bff.links.at(-1)
            if (link === undefined) throw new Error('missing OpenAPILink')
            return {
                run: (input: { task: string }) => {
                    const headers = link.options.headers()
                    bff.calls.push({ input, headers })
                    return Promise.resolve({ result: `bff:${input.task}` })
                },
            }
        },
    }
})

const contract = {} as unknown as RouterContract

function setup(
    options: {
        secret?: () => Effect.Effect<string | null>
        run?: (input: {
            task: string
        }) => Effect.Effect<{ result: unknown }, unknown>
    } = {}
) {
    const seen: {
        name: string
        contract: unknown
        token: string
    }[] = []
    const serviceClients = {
        systemActorEffectFor: (
            name: string,
            seenContract: unknown,
            token: string
        ) => {
            seen.push({ name, contract: seenContract, token })
            return {
                run: (input: { task: string }) =>
                    options.run
                        ? options.run(input)
                        : Effect.succeed({
                              result: `ok:${name}:${input.task}`,
                          }),
            }
        },
    } as unknown as ServiceClientRegistry
    const secrets = {
        get: options.secret ?? (() => Effect.succeed('secret-one')),
        accepted: () => Effect.succeed(['secret-one']),
    }

    const provide = <A, E>(
        effect: Effect.Effect<A, E, PlatformSecret | ServiceClients>
    ): Effect.Effect<A, E> =>
        effect.pipe(
            Effect.provideService(ServiceClients, serviceClients),
            Effect.provideService(PlatformSecret, secrets)
        )

    return { seen, provide }
}

const failureOf = async <A>(
    effect: Effect.Effect<A, WorkerTaskUnavailable>
): Promise<WorkerTaskUnavailable> => {
    const exit = await Effect.runPromise(Effect.exit(effect))
    expect(Exit.isFailure(exit)).toBe(true)
    const cause = Exit.isFailure(exit) ? exit.cause : Cause.empty
    const error = Cause.squash(cause)
    expect(error).toBeInstanceOf(WorkerTaskUnavailable)
    return error as WorkerTaskUnavailable
}

beforeEach(() => {
    bff.links.length = 0
    bff.calls.length = 0
})

describe('WorkerTaskClient', () => {
    it('reads the secret and mints a fresh system-actor claim per non-bff call', async () => {
        let reads = 0
        const env = setup({
            secret: () => Effect.succeed(`secret-${(reads += 1)}`),
        })
        const client = new WorkerTaskClient.live('delivery')

        const first = await Effect.runPromise(
            env.provide(client.run('identity', contract, 'task-a'))
        )
        const second = await Effect.runPromise(
            env.provide(client.run('identity', contract, 'task-b'))
        )

        expect(first).toBe('ok:identity:task-a')
        expect(second).toBe('ok:identity:task-b')
        expect(reads).toBe(2)
        expect(env.seen).toHaveLength(2)
        expect(env.seen[0]?.name).toBe('identity')
        expect(env.seen[0]?.contract).toBe(contract)
        expect(env.seen[0]?.token).not.toBe(env.seen[1]?.token)

        const firstClaim = verifySystemActorClaim(
            env.seen[0]!.token,
            'secret-1',
            'identity'
        )
        const secondClaim = verifySystemActorClaim(
            env.seen[1]!.token,
            'secret-2',
            'identity'
        )
        expect(firstClaim).toMatchObject({
            source: 'svc-delivery-worker',
            aud: 'identity',
        })
        expect(secondClaim).toMatchObject({
            source: 'svc-delivery-worker',
            aud: 'identity',
        })
        expect(bff.calls).toHaveLength(0)
    })

    it('derives the source from scope/env with a safe fallback and honors explicit overrides', () => {
        const saved = {
            scope: process.env.DEPLOYER_WORKER_SCOPE,
            source: process.env.DEPLOYER_WORKER_SOURCE,
            url: process.env.BFF_INTERNAL_URL,
        }
        const restore = (name: string, value: string | undefined) => {
            if (value === undefined) delete process.env[name]
            else process.env[name] = value
        }
        try {
            delete process.env.DEPLOYER_WORKER_SCOPE
            delete process.env.DEPLOYER_WORKER_SOURCE

            expect(new WorkerTaskClient.live().source).toBe('svc-worker')
            expect(new WorkerTaskClient.live('execution').source).toBe(
                'svc-execution-worker'
            )
            expect(
                new WorkerTaskClient.live('execution', 'svc-explicit').source
            ).toBe('svc-explicit')

            process.env.DEPLOYER_WORKER_SCOPE = 'reconciliation'
            expect(new WorkerTaskClient.live().source).toBe(
                'svc-reconciliation-worker'
            )

            process.env.DEPLOYER_WORKER_SOURCE = 'svc-env-worker'
            expect(new WorkerTaskClient.live().source).toBe('svc-env-worker')
            expect(
                new WorkerTaskClient.live('execution', 'svc-explicit').source
            ).toBe('svc-explicit')
        } finally {
            restore('DEPLOYER_WORKER_SCOPE', saved.scope)
            restore('DEPLOYER_WORKER_SOURCE', saved.source)
            restore('BFF_INTERNAL_URL', saved.url)
        }
    })

    it('fails with WorkerTaskUnavailable when the platform secret is missing, blank, or unreadable', async () => {
        for (const secret of [null, '', '   ']) {
            const env = setup({ secret: () => Effect.succeed(secret) })
            const failure = await failureOf(
                env.provide(
                    new WorkerTaskClient.live('execution').run(
                        'fleet',
                        contract,
                        'reconcile'
                    )
                )
            )

            expect(failure.service).toBe('fleet')
            expect(failure.task).toBe('reconcile')
            expect(failure.reason).toContain('platform secret')
            expect(env.seen).toHaveLength(0)
        }

        const env = setup({
            secret: () =>
                Effect.die(new Error('token=super-secret-value rejected')),
        })
        const failure = await failureOf(
            env.provide(
                new WorkerTaskClient.live('execution').run(
                    'health',
                    contract,
                    'sweep'
                )
            )
        )

        expect(failure.service).toBe('health')
        expect(failure.task).toBe('sweep')
        expect(failure.reason).toContain('platform secret lookup failed')
        expect(failure.reason).toContain('[redacted]')
        expect(failure.reason).not.toContain('super-secret-value')
        expect(env.seen).toHaveLength(0)
    })

    it('maps task failures to sanitized WorkerTaskUnavailable and preserves interrupts', async () => {
        const env = setup({
            run: () =>
                Effect.fail(new Error('token=super-secret-value rejected')),
        })
        const failure = await failureOf(
            env.provide(
                new WorkerTaskClient.live('execution').run(
                    'project',
                    contract,
                    'verify-domain'
                )
            )
        )

        expect(failure.service).toBe('project')
        expect(failure.task).toBe('verify-domain')
        expect(failure.reason).toContain('[redacted]')
        expect(failure.reason).not.toContain('super-secret-value')
        expect(failure.cause).toBeInstanceOf(Error)

        const interrupted = setup({ run: () => Effect.interrupt })
        const exit = await Effect.runPromiseExit(
            interrupted.provide(
                new WorkerTaskClient.live('execution').run(
                    'project',
                    contract,
                    'verify-domain'
                )
            )
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(Cause.hasInterrupts(exit.cause)).toBe(true)
        }
    })

    it('calls the BFF through OpenAPILink with BFF_INTERNAL_URL and a fresh signed claim', async () => {
        const previous = process.env.BFF_INTERNAL_URL
        process.env.BFF_INTERNAL_URL = 'http://bff.test:9999'
        try {
            const env = setup({ secret: () => Effect.succeed('bff-secret') })
            const client = new WorkerTaskClient.live('maintenance')

            const result = await Effect.runPromise(
                env.provide(client.run('bff', contract, 'sync-alerts'))
            )

            expect(result).toBe('bff:sync-alerts')
            expect(env.seen).toHaveLength(0)
            expect(bff.links).toHaveLength(1)
            expect(bff.links[0]?.contract).toBe(contract)
            expect(bff.links[0]?.options.origin).toBe('http://bff.test:9999')
            expect(bff.calls).toHaveLength(1)
            expect(bff.calls[0]?.input).toEqual({ task: 'sync-alerts' })
            const token = bff.calls[0]?.headers[SYSTEM_ACTOR_HEADER]
            expect(token).toBeDefined()
            expect(
                verifySystemActorClaim(token!, 'bff-secret', 'bff')
            ).toMatchObject({
                source: 'svc-maintenance-worker',
                aud: 'bff',
            })
        } finally {
            if (previous === undefined) delete process.env.BFF_INTERNAL_URL
            else process.env.BFF_INTERNAL_URL = previous
        }
    })
})

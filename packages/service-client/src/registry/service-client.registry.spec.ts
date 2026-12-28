import { AsyncLocalStorage } from 'node:async_hooks'

import { eventIterator, oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import { Cause, Effect, Exit, Fiber } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ServiceUnreachable } from '../errors'

import { ServiceClientRegistry } from './service-client.registry'

type EffectProcedureClient = {
    alpha: (input: unknown) => Effect.Effect<unknown, unknown>
}

/**
 * A minimal Standard-Schema object, so the fixture needs no validator dependency.
 *
 * `oc.output(...)` accepts anything with a `~standard` property. This package
 * deliberately depends on `@orpc/contract` only — not on `zod` or the repo's
 * `@deployer/orpc-utils` builder — so the fixture supplies the shape directly rather
 * than pulling in a validator that is not a dependency.
 */
const passthroughSchema = {
    '~standard': {
        version: 1 as const,
        vendor: 'service-client-test',
        validate: (value: unknown) => ({ value }),
    },
}

/**
 * A router with ONE procedure, whose route path names the contract it came from.
 *
 * Built the way every real contract in this repo is built — `oc.meta(openapi({...}))`
 * for the prefix — because the whole point of this file is that a client is bound to a
 * SPECIFIC contract object. The prefix is what makes the recorded URL decisive: the
 * OpenAPI link composes the request path from it, so the URL proves which contract the
 * client was built from.
 */
function oneRoutineRouter(name: string) {
    return oc.meta(openapi({ tags: [name], prefix: `/${name}` })).router({
        [name]: oc.output(passthroughSchema),
    })
}

/**
 * A registry whose fetch records the URL instead of issuing a request.
 *
 * `resolveOrigin` returns a fixed origin so the recorded URL differs only by the
 * procedure path — the part the contract decides.
 */
function makeRegistry(
    headers: (service: string) => Record<string, string> = () => ({})
) {
    const requested: string[] = []
    const registry = new ServiceClientRegistry({
        resolveOrigin: () => 'http://svc.test',
        headers,
    })

    // The link is built inside the registry, so the stub replaces the global fetch it
    // calls. Cast to `typeof fetch` so the stub keeps the real signature — a narrower
    // `(RequestInfo | URL) => Promise<Response>` does not satisfy it, because the fetch
    // type also carries `preconnect`.
    const original: typeof fetch = globalThis.fetch
    globalThis.fetch = ((request: RequestInfo | URL) => {
        const url =
            typeof request === 'string'
                ? request
                : (request as { url: string }).url
        requested.push(url)
        return Promise.resolve(
            new Response('{}', {
                status: 200,
                headers: { 'content-type': 'application/json' },
            })
        )
    }) as typeof fetch

    return {
        registry,
        requested,
        restore: () => void (globalThis.fetch = original),
    }
}

/**
 * Why this file exists.
 *
 * The BFF binds SEVERAL contracts to ONE service — `project` alone receives
 * `projectContract`, `serviceContract`, `domainContract` and
 * `servicePreviewTopologyContract`. The registry used to key its client cache by the
 * SERVICE NAME, so every bind after the first was handed the first contract's client.
 *
 * The consequence is not a subtle wrong-data bug: an oRPC client resolves a procedure
 * through its own contract, so calling a procedure the FIRST contract does not declare
 * throws `Expected procedure or contract path`, and calling one it DOES declare
 * silently reaches that contract's route. Measured against the previous
 * implementation: a second bind's own procedure threw, while the first contract's
 * procedure succeeded and issued the wrong URL.
 */
describe('ServiceClientRegistry — contract-scoped client cache', () => {
    it('keeps a separate client per (service, contract), not per service', async () => {
        const { registry, requested, restore } = makeRegistry()
        try {
            const alphaContract = oneRoutineRouter('alpha')
            const bravoContract = oneRoutineRouter('bravo')

            // Same service, two different contracts — the shape the BFF actually uses.
            const alpha = registry.bind('project', alphaContract)
            const bravo = registry.bind('project', bravoContract)

            // Each bind must resolve ITS OWN procedure. The path is `<prefix>/<name>`
            // (the router prefix plus the routine), so the two URLs differ by contract.
            await (
                alpha as unknown as { alpha: (i: unknown) => Promise<unknown> }
            ).alpha({})
            await (
                bravo as unknown as { bravo: (i: unknown) => Promise<unknown> }
            ).bravo({})

            expect(requested).toEqual([
                'http://svc.test/alpha/alpha',
                'http://svc.test/bravo/bravo',
            ])
        } finally {
            restore()
        }
    })

    it("does not leak the first contract's routes into the second bind", async () => {
        const { registry, restore } = makeRegistry()
        try {
            const alphaContract = oneRoutineRouter('alpha')
            const bravoContract = oneRoutineRouter('bravo')

            registry.bind('project', alphaContract)
            const bravo = registry.bind(
                'project',
                bravoContract
            ) as unknown as Record<string, unknown>

            // AWAITED, because an async function never throws synchronously: a bare
            // `expect(() => fn()).not.toThrow()` would pass even when the call rejects,
            // which is exactly the bug this test exists to catch. Before the fix the
            // call rejected with `Expected procedure or contract path (bravo)`, because
            // the client handed over was still built from `alphaContract`.
            await expect(
                (bravo.bravo as (i: unknown) => Promise<unknown>)({})
            ).resolves.toBeDefined()
        } finally {
            restore()
        }
    })

    it('still reuses one client when the SAME contract is bound twice', async () => {
        const { registry, requested, restore } = makeRegistry()
        try {
            const contract = oneRoutineRouter('alpha')

            // Two binds of the identical (service, contract) pair must share a client —
            // that is what the cache is FOR, and a per-bind client would allocate a link
            // per injection.
            const first = registry.bind('project', contract)
            const second = registry.bind('project', contract)

            await (
                first as unknown as { alpha: (i: unknown) => Promise<unknown> }
            ).alpha({})
            await (
                second as unknown as { alpha: (i: unknown) => Promise<unknown> }
            ).alpha({})

            // Two calls, but the SAME client instance — proven by the bind identity below.
            expect(requested).toHaveLength(2)
            expect(first.raw).toBe(second.raw)
        } finally {
            restore()
        }
    })

    it('keeps different SERVICES apart even for the same contract', async () => {
        const { registry, requested, restore } = makeRegistry()
        try {
            const contract = oneRoutineRouter('alpha')

            const onProject = registry.bind('project', contract)
            const onFleet = registry.bind('fleet', contract)

            await (
                onProject as unknown as {
                    alpha: (i: unknown) => Promise<unknown>
                }
            ).alpha({})
            await (
                onFleet as unknown as {
                    alpha: (i: unknown) => Promise<unknown>
                }
            ).alpha({})

            // Same route, two services: the URL cannot distinguish them (the origin
            // resolver is fixed here), so the assertion is that BOTH clients exist and
            // are distinct objects rather than one shared instance.
            expect(onProject.raw).not.toBe(onFleet.raw)
            expect(requested).toHaveLength(2)
        } finally {
            restore()
        }
    })

    describe('over the mesh', () => {
        const contract = { crud: { findById: { '~orpc': {} } } } as never

        it('sends every call through the link it is given, bound to the service and the contract, and never to the origin', async () => {
            const call = vi.fn().mockResolvedValue({ id: 7 })
            const link = vi.fn(() => ({ call }))
            const resolveOrigin = vi.fn(() => 'http://never-called')
            const registry = new ServiceClientRegistry({ resolveOrigin, link })

            const bound = registry.bind('project', contract) as unknown as {
                raw: {
                    crud: { findById: (input: unknown) => Promise<unknown> }
                }
            }
            const answer = await bound.raw.crud.findById({ params: { id: 7 } })

            expect(answer).toEqual({ id: 7 })
            expect(link).toHaveBeenCalledWith(
                'project',
                contract,
                expect.any(Function)
            )
            expect(call).toHaveBeenCalledWith(
                ['crud', 'findById'],
                { params: { id: 7 } },
                expect.anything()
            )
        })

        it('hands the mesh link a per-call header provider, not a snapshot', async () => {
            let current = 'alice'
            const seen: string[] = []
            const registry = new ServiceClientRegistry({
                resolveOrigin: () => 'http://never-called',
                headers: (service) => {
                    seen.push(service)
                    return { authorization: current }
                },
                link: (_service, _contract, headers) => ({
                    call: () => Promise.resolve(headers()),
                }),
            })
            const client = registry.bind('project', contract) as unknown as {
                raw: {
                    crud: {
                        findById: (input: unknown) => Promise<unknown>
                    }
                }
            }

            await expect(
                client.raw.crud.findById({ params: { id: 1 } })
            ).resolves.toEqual({ authorization: 'alice' })
            current = 'bob'
            await expect(
                client.raw.crud.findById({ params: { id: 2 } })
            ).resolves.toEqual({ authorization: 'bob' })
            // One cached client, two credentials: the provider is read per call.
            expect(seen).toEqual(['project', 'project'])
        })

        it('builds one link per service and contract, however many times it is bound', () => {
            const link = vi.fn(() => ({ call: vi.fn() }))
            const registry = new ServiceClientRegistry({
                resolveOrigin: () => 'http://x',
                link,
            })

            registry.bind('project', contract)
            registry.bind('project', contract)
            registry.bind('fleet', contract)

            expect(link).toHaveBeenCalledTimes(2)
        })

        it('does not put the service deadline on a streamed procedure', async () => {
            const seen: { signal?: AbortSignal } = {}
            const call = vi.fn(
                async (
                    _path: readonly string[],
                    _input: unknown,
                    callOptions: { signal?: AbortSignal }
                ) => {
                    seen.signal = callOptions.signal
                    // Slower to announce than the deadline. A unary procedure would fail
                    // with ServiceTimeout before this resolved.
                    await new Promise((resolve) => setTimeout(resolve, 40))
                    return (async function* () {
                        await Promise.resolve()
                        yield 1
                        yield 2
                    })()
                }
            )
            const registry = new ServiceClientRegistry({
                resolveOrigin: () => 'http://x',
                link: () => ({ call }),
                timeoutMs: 10,
            })
            const streamed = oc.router({
                ticks: oc.output(eventIterator(passthroughSchema)),
            })
            const client = registry.bind('project', streamed) as unknown as {
                ticks: () => Promise<AsyncIterable<number>>
            }

            const stream = await client.ticks()
            const values: number[] = []
            for await (const value of stream) values.push(value)

            expect(values).toEqual([1, 2])
            expect(seen.signal?.aborted).toBe(false)
        })

        it('never replays a stream that failed after delivering, and reconnects on the next call', async () => {
            let attempts = 0
            const call = vi.fn(async () => {
                await Promise.resolve()
                attempts += 1
                const attempt = attempts
                return (async function* () {
                    await Promise.resolve()
                    if (attempt === 1) {
                        yield 1
                        throw new Error('socket reset')
                    }
                    yield 2
                })()
            })
            const registry = new ServiceClientRegistry({
                resolveOrigin: () => 'http://x',
                link: () => ({ call }),
            })
            const streamed = oc.router({
                ticks: oc.output(eventIterator(passthroughSchema)),
            })
            const client = registry.bind('project', streamed) as unknown as {
                ticks: () => Promise<AsyncIterable<number>>
            }

            const first: number[] = []
            const opened = await client.ticks()
            await expect(async () => {
                for await (const value of opened) first.push(value)
            }).rejects.toThrow('socket reset')
            expect(first).toEqual([1])
            // A stream that started delivering is never replayed automatically; the
            // caller reconnects by calling again, and that call is a fresh stream.
            expect(call).toHaveBeenCalledTimes(1)

            const second: number[] = []
            const reconnected = await client.ticks()
            for await (const value of reconnected) second.push(value)
            expect(second).toEqual([2])
            expect(call).toHaveBeenCalledTimes(2)
        })

        it('applies the caller-shaped stream transform outside the deadline link', async () => {
            const streamed = oc.router({
                ticks: oc.output(eventIterator(passthroughSchema)),
            })
            const call = vi.fn(() =>
                Promise.resolve(
                    (async function* () {
                        await Promise.resolve()
                        yield { tick: 1 }
                    })()
                )
            )
            const decorated = vi.fn()
            const registry = new ServiceClientRegistry({
                resolveOrigin: () => 'http://x',
                link: () => ({ call }),
                decorateLink: (link, boundContract) => {
                    decorated(boundContract)
                    return {
                        call: async (path, input, options) => {
                            // The decorator must receive the deadline-wrapped raw link,
                            // whose result is the decoded AsyncIterable.
                            const raw = (await link.call(
                                path,
                                input,
                                options
                            )) as AsyncIterable<{ tick: number }>
                            const values: { tick: number }[] = []
                            for await (const value of raw) values.push(value)
                            return { ticks: values }
                        },
                    }
                },
            })
            const client = registry.bind('project', streamed) as unknown as {
                ticks: () => Promise<{ ticks: { tick: number }[] }>
            }

            await expect(client.ticks()).resolves.toEqual({
                ticks: [{ tick: 1 }],
            })
            expect(decorated).toHaveBeenCalledWith(streamed)
            expect(call).toHaveBeenCalledTimes(1)
        })
    })

    describe('Effect clients', () => {
        it('returns lazy Effects: no fetch until run, then returns the result', async () => {
            const { registry, requested, restore } = makeRegistry()
            try {
                const client = registry.bindEffect(
                    'project',
                    oneRoutineRouter('alpha')
                ) as unknown as EffectProcedureClient

                const effect = client.alpha({})
                expect(requested).toEqual([])

                await expect(Effect.runPromise(effect)).resolves.toEqual({})
                expect(requested).toEqual(['http://svc.test/alpha/alpha'])
            } finally {
                restore()
            }
        })

        it('interrupting the Effect aborts the underlying request signal', async () => {
            let seen: AbortSignal | undefined
            const original = globalThis.fetch
            globalThis.fetch = ((
                _request: RequestInfo | URL,
                init?: RequestInit
            ) => {
                const signal = init?.signal ?? undefined
                seen = signal
                return new Promise<Response>((_resolve, reject) => {
                    const onAbort = () => {
                        reject(new DOMException('Aborted', 'AbortError'))
                    }
                    if (signal?.aborted === true) onAbort()
                    else
                        signal?.addEventListener('abort', onAbort, {
                            once: true,
                        })
                })
            }) as typeof fetch

            try {
                const registry = new ServiceClientRegistry({
                    resolveOrigin: () => 'http://svc.test',
                })
                const client = registry.bindEffect(
                    'project',
                    oneRoutineRouter('alpha')
                ) as unknown as EffectProcedureClient

                const fiber = Effect.runFork(client.alpha({}))
                await vi.waitFor(() => {
                    expect(seen).toBeDefined()
                })
                expect(seen?.aborted).toBe(false)

                await Effect.runPromise(Fiber.interrupt(fiber))
                expect(seen?.aborted).toBe(true)
            } finally {
                globalThis.fetch = original
            }
        })

        it('reads the synchronous header provider per call on one cached Effect client', async () => {
            let current = 'alice'
            const services: string[] = []
            const authorizations: string[] = []
            const original = globalThis.fetch
            globalThis.fetch = (async (
                _request: RequestInfo | URL,
                init?: RequestInit
            ) => {
                authorizations.push(
                    new Headers(init?.headers ?? {}).get('authorization') ??
                        'anonymous'
                )
                return new Response('{}', {
                    headers: { 'content-type': 'application/json' },
                })
            }) as typeof fetch

            try {
                const registry = new ServiceClientRegistry({
                    resolveOrigin: () => 'http://svc.test',
                    headers: (service) => {
                        services.push(service)
                        return { authorization: current }
                    },
                })
                const client = registry.bindEffect(
                    'project',
                    oneRoutineRouter('alpha')
                ) as unknown as EffectProcedureClient

                await Effect.runPromise(client.alpha({}))
                current = 'bob'
                await Effect.runPromise(client.alpha({}))

                expect(authorizations).toEqual(['alice', 'bob'])
                expect(services).toEqual(['project', 'project'])
            } finally {
                globalThis.fetch = original
            }
        })

        it('caches one Effect client per (service, contract), separating contracts and services', () => {
            const registry = new ServiceClientRegistry({
                resolveOrigin: () => 'http://svc.test',
            })
            const alphaContract = oneRoutineRouter('alpha')
            const bravoContract = oneRoutineRouter('bravo')

            const first = registry.bindEffect('project', alphaContract)
            const second = registry.bindEffect('project', alphaContract)
            const otherContract = registry.bindEffect(
                'project',
                bravoContract
            )
            const otherService = registry.bindEffect('fleet', alphaContract)

            expect(second).toBe(first)
            expect(otherContract).not.toBe(first)
            expect(otherService).not.toBe(first)
        })

        it('builds a fresh, non-cached Effect client per bindEffectWithHeaders call', () => {
            const registry = new ServiceClientRegistry({
                resolveOrigin: () => 'http://svc.test',
            })
            const contract = oneRoutineRouter('alpha')

            const first = registry.bindEffectWithHeaders(
                'project',
                contract,
                () => ({})
            )
            const second = registry.bindEffectWithHeaders(
                'project',
                contract,
                () => ({})
            )
            const cached = registry.bindEffect('project', contract)

            expect(second).not.toBe(first)
            expect(first).not.toBe(cached)
            expect(second).not.toBe(cached)
            // bindEffect's cache is untouched by the fresh variant.
            expect(registry.bindEffect('project', contract)).toBe(cached)
        })

        it('merges base and override headers per request, override wins, and leaves cached clients untouched', async () => {
            const seen: Record<string, string>[] = []
            const original = globalThis.fetch
            globalThis.fetch = (async (
                _request: RequestInfo | URL,
                init?: RequestInit
            ) => {
                const headers = new Headers(init?.headers ?? {})
                seen.push({
                    authorization: headers.get('authorization') ?? '',
                    base: headers.get('x-base') ?? '',
                    override: headers.get('x-override') ?? '',
                })
                return new Response('{}', {
                    headers: { 'content-type': 'application/json' },
                })
            }) as typeof fetch

            try {
                const baseServices: string[] = []
                const overrideServices: string[] = []
                const registry = new ServiceClientRegistry({
                    resolveOrigin: () => 'http://svc.test',
                    headers: (service) => {
                        baseServices.push(service)
                        return {
                            authorization: 'base',
                            'x-base': service,
                        }
                    },
                })
                const contract = oneRoutineRouter('alpha')
                const cached = registry.bindEffect(
                    'project',
                    contract
                ) as unknown as EffectProcedureClient

                await Effect.runPromise(cached.alpha({}))

                const fresh = registry.bindEffectWithHeaders(
                    'project',
                    contract,
                    (service) => {
                        overrideServices.push(service)
                        return {
                            authorization: 'override',
                            'x-override': service,
                        }
                    }
                ) as unknown as EffectProcedureClient
                await Effect.runPromise(fresh.alpha({}))
                await Effect.runPromise(fresh.alpha({}))

                // Cached Effect and deprecated bind clients still send base headers only.
                await Effect.runPromise(cached.alpha({}))
                const legacy = registry.bind('project', contract) as unknown as {
                    alpha: (i: unknown) => Promise<unknown>
                }
                await legacy.alpha({})

                expect(seen).toEqual([
                    {
                        authorization: 'base',
                        base: 'project',
                        override: '',
                    },
                    {
                        authorization: 'override',
                        base: 'project',
                        override: 'project',
                    },
                    {
                        authorization: 'override',
                        base: 'project',
                        override: 'project',
                    },
                    {
                        authorization: 'base',
                        base: 'project',
                        override: '',
                    },
                    {
                        authorization: 'base',
                        base: 'project',
                        override: '',
                    },
                ])
                expect(baseServices).toEqual([
                    'project',
                    'project',
                    'project',
                    'project',
                    'project',
                ])
                expect(overrideServices).toEqual(['project', 'project'])
                expect(registry.bindEffect('project', contract)).toBe(cached)
            } finally {
                globalThis.fetch = original
            }
        })

        it('merges base and override headers over the mesh transport on fresh clients', async () => {
            const linkHeaders: Record<string, string>[] = []
            const builtServices: string[] = []
            let decorated = 0
            const registry = new ServiceClientRegistry({
                resolveOrigin: () => 'http://never-called',
                headers: (service) => ({
                    authorization: 'base',
                    'x-base': service,
                }),
                link: (service, _contract, headers) => {
                    builtServices.push(service)
                    return {
                        call: async () => {
                            linkHeaders.push(headers())
                            return {}
                        },
                    }
                },
                decorateLink: (link) => {
                    decorated += 1
                    return link
                },
            })
            const contract = oneRoutineRouter('alpha')
            const override = (service: string) => ({
                authorization: 'override',
                'x-override': service,
            })
            const first = registry.bindEffectWithHeaders(
                'project',
                contract,
                override
            ) as unknown as EffectProcedureClient
            const second = registry.bindEffectWithHeaders(
                'project',
                contract,
                override
            ) as unknown as EffectProcedureClient

            await expect(
                Effect.runPromise(first.alpha({}))
            ).resolves.toEqual({})
            await expect(
                Effect.runPromise(second.alpha({}))
            ).resolves.toEqual({})

            expect(first).not.toBe(second)
            expect(builtServices).toEqual(['project', 'project'])
            expect(decorated).toBe(2)
            expect(linkHeaders).toEqual([
                {
                    authorization: 'override',
                    'x-base': 'project',
                    'x-override': 'project',
                },
                {
                    authorization: 'override',
                    'x-base': 'project',
                    'x-override': 'project',
                },
            ])
        })

        it('fails the Effect as ServiceUnreachable when the header provider throws', async () => {
            const original = globalThis.fetch
            const fetchMock = vi.fn()
            globalThis.fetch = fetchMock as unknown as typeof fetch

            try {
                const registry = new ServiceClientRegistry({
                    resolveOrigin: () => 'http://svc.test',
                    headers: () => {
                        throw new Error('vault locked')
                    },
                })
                const client = registry.bindEffect(
                    'project',
                    oneRoutineRouter('alpha')
                ) as unknown as EffectProcedureClient

                const exit = await Effect.runPromiseExit(client.alpha({}))
                const failure = Exit.isFailure(exit)
                    ? Cause.squash(exit.cause)
                    : null

                expect(failure).toBeInstanceOf(ServiceUnreachable)
                expect(
                    (failure as ServiceUnreachable).publicMessage()
                ).toContain(
                    'could not prepare the credentials: vault locked'
                )
                expect(fetchMock).not.toHaveBeenCalled()
            } finally {
                globalThis.fetch = original
            }
        })
    })

    it('tells the header provider WHICH service the call reaches, so a claim can be audience-bound', async () => {
        const seen: string[] = []
        const { registry, restore } = makeRegistry((service) => {
            seen.push(service)
            return {}
        })
        try {
            const client = registry.bind(
                'project',
                oneRoutineRouter('alpha')
            ) as unknown as { alpha: (i: unknown) => Promise<unknown> }

            await client.alpha({})

            expect(seen).toEqual(['project'])
        } finally {
            restore()
        }
    })

    it('keeps concurrent callers credentials apart on one cached client', async () => {
        const storage = new AsyncLocalStorage<string>()
        const requested: string[] = []
        const original = globalThis.fetch
        globalThis.fetch = (async (
            _request: RequestInfo | URL,
            init?: RequestInit
        ) => {
            requested.push(
                new Headers(init?.headers ?? {}).get('authorization') ??
                    'anonymous'
            )
            // Let the two calls overlap: the header must come from the caller that
            // started the request, never from whichever fetch runs last.
            await new Promise((resolve) => setTimeout(resolve, 10))
            return new Response('{}', {
                headers: { 'content-type': 'application/json' },
            })
        }) as typeof fetch

        try {
            const registry = new ServiceClientRegistry({
                resolveOrigin: () => 'http://svc.test',
                headers: () => ({
                    authorization: storage.getStore() ?? 'anonymous',
                }),
            })
            const client = registry.bind(
                'project',
                oneRoutineRouter('alpha')
            ) as unknown as { alpha: (i: unknown) => Promise<unknown> }

            await Promise.all([
                storage.run('alice', () => client.alpha({})),
                storage.run('bob', () => client.alpha({})),
            ])

            expect(requested.sort()).toEqual(['alice', 'bob'])
        } finally {
            globalThis.fetch = original
        }
    })
})

import { eventIterator, oc } from '@orpc/contract'
import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SESSION_TOKEN_HEADER } from '@deployer/auth/server/session-token'
import { runWithServiceAuth } from '@deployer/shared/core/modules/auth/service-auth/service-auth-context'
import { SYSTEM_ACTOR_HEADER } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { ServiceClientRegistry } from '@deployer/shared/server'

import { bffServiceClientOptions, describeCatalog } from './service-client-options'

/**
 * The BFF reaches its services two ways: `OpenAPILink` when it can dial them and a bare mesh
 * `ClientLink` when the node agent relays. The CALLER must not have to know which one answered.
 *
 * A streamed procedure is where that used to diverge: the direct transport installed
 * `ObservableLinkPlugin`, while the mesh link had no `StandardLink` to install into and handed
 * the BFF an `AsyncIterable`. Every BFF stream composer converts with
 * `toAsyncIteratorFromObservable`, so the mesh path failed at the mapping instead of streaming.
 *
 * `bffServiceClientOptions.decorateLink` is the seam that gives both transports the same shape;
 * this test pins the mesh side without booting Nest or an agent.
 */
const passthroughSchema = {
    '~standard': {
        version: 1 as const,
        vendor: 'bff-service-client-options-test',
        validate: (value: unknown) => ({ value }),
    },
}

const contract = oc.router({
    ticks: oc.output(eventIterator(passthroughSchema)),
})

/** The smallest stream Link: one element, then completion. */
const tickingLink = {
    call: () =>
        Promise.resolve(
            (async function* () {
                await Promise.resolve()
                yield { tick: 1 }
            })()
        ),
}

const collect = async <A>(source: {
    subscribe: (observer: {
        next: (value: A) => void
        error: (error: unknown) => void
        complete: () => void
    }) => unknown
}): Promise<A[]> =>
    await new Promise<A[]>((resolve, reject) => {
        const values: A[] = []
        source.subscribe({
            next: (value) => {
                values.push(value)
            },
            error: reject,
            complete: () => {
                resolve(values)
            },
        })
    })

const pingContract = oc.router({
    ping: oc.input(passthroughSchema).output(passthroughSchema),
})

function recordFetch(sent: Record<string, string>[]): void {
    globalThis.fetch = vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) => {
            sent.push({
                ...(init?.headers as Record<string, string>),
            })
            return Promise.resolve(
                new Response(JSON.stringify({ ok: true }), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                })
            )
        }
    ) as unknown as typeof fetch
}

describe('bffServiceClientOptions.decorateLink', () => {
    it('gives a mesh streamed procedure the Observable shape the direct transport uses', async () => {
        const decorate = bffServiceClientOptions.decorateLink
        expect(decorate).toBeDefined()

        const decorated = decorate?.(tickingLink, contract)
        const result = await decorated?.call(['ticks'], undefined, {} as never)

        expect(typeof (result as { subscribe?: unknown }).subscribe).toBe(
            'function'
        )
        await expect(
            collect<{ tick: number }>(
                result as {
                    subscribe: (observer: {
                        next: (value: { tick: number }) => void
                        error: (error: unknown) => void
                        complete: () => void
                    }) => unknown
                }
            )
        ).resolves.toEqual([{ tick: 1 }])
    })

    it('leaves a unary procedure untouched', async () => {
        const unaryContract = oc.router({
            ping: oc.output(passthroughSchema),
        })
        const ping = { ok: true }
        const decorated = bffServiceClientOptions.decorateLink?.(
            { call: () => Promise.resolve(ping) },
            unaryContract
        )

        await expect(
            decorated?.call(['ping'], undefined, {} as never)
        ).resolves.toBe(ping)
    })
})

describe('bffServiceClientOptions.resolveOrigin', () => {
    const originalPrefix = process.env.DEPLOYER_PREFIX

    afterEach(() => {
        if (originalPrefix === undefined) {
            delete process.env.DEPLOYER_PREFIX
        } else {
            process.env.DEPLOYER_PREFIX = originalPrefix
        }
    })

    it('uses the unprefixed service name when DEPLOYER_PREFIX is unset or empty', () => {
        delete process.env.DEPLOYER_PREFIX
        expect(bffServiceClientOptions.resolveOrigin('identity')).toBe(
            'http://svc-identity:3102'
        )

        process.env.DEPLOYER_PREFIX = '   '
        expect(bffServiceClientOptions.resolveOrigin('identity')).toBe(
            'http://svc-identity:3102'
        )
    })

    it('uses the prefixed service name when DEPLOYER_PREFIX is set', () => {
        process.env.DEPLOYER_PREFIX = 'acme'
        expect(bffServiceClientOptions.resolveOrigin('identity')).toBe(
            'http://svc-identity-acme:3102'
        )
        expect(
            describeCatalog().find((entry) => entry.name === 'identity')?.url
        ).toBe('http://svc-identity-acme:3102')
    })

    it('describes unprefixed catalog URLs when DEPLOYER_PREFIX is unset', () => {
        delete process.env.DEPLOYER_PREFIX
        expect(
            describeCatalog().find((entry) => entry.name === 'identity')?.url
        ).toBe('http://svc-identity:3102')
    })
})

describe('ServiceClientRegistry.bindEffect', () => {
    const originalFetch = globalThis.fetch

    afterEach(() => {
        globalThis.fetch = originalFetch
    })

    it('returns a lazy Effect and resolves the result only when run', async () => {
        const sent: Record<string, string>[] = []
        recordFetch(sent)

        const effect = new ServiceClientRegistry(bffServiceClientOptions)
            .bindEffect('health', pingContract)
            .ping({})

        expect(sent).toEqual([])
        await expect(Effect.runPromise(effect)).resolves.toEqual({ ok: true })
        expect(sent).toHaveLength(1)
    })

    it('reads per-call headers on the same cached Effect client', async () => {
        const sent: Record<string, string>[] = []
        recordFetch(sent)

        const registry = new ServiceClientRegistry(bffServiceClientOptions)
        const client = registry.bindEffect('health', pingContract)
        expect(registry.bindEffect('health', pingContract)).toBe(client)

        await runWithServiceAuth({ cookie: 'session=first' }, () =>
            Effect.runPromise(client.ping({}))
        )
        await runWithServiceAuth(
            { cookie: 'session=second', sessionToken: 'session-token-1' },
            () => Effect.runPromise(client.ping({}))
        )

        expect(sent[0]).toMatchObject({ cookie: 'session=first' })
        expect(sent[0]?.[SESSION_TOKEN_HEADER]).toBeUndefined()
        expect(sent[1]).toMatchObject({
            cookie: 'session=second',
            [SESSION_TOKEN_HEADER]: 'session-token-1',
        })
    })
})

describe('ServiceClientRegistry.systemActorEffectFor', () => {
    const originalFetch = globalThis.fetch

    afterEach(() => {
        globalThis.fetch = originalFetch
    })

    it('sends the signed system-actor claim beside the caller headers', async () => {
        const sent: Record<string, string>[] = []
        recordFetch(sent)

        await Effect.runPromise(
            new ServiceClientRegistry(bffServiceClientOptions)
                .systemActorEffectFor(
                    'health',
                    pingContract,
                    'system-actor-claim'
                )
                .ping({})
        )

        expect(sent[0]?.[SYSTEM_ACTOR_HEADER]).toBe('system-actor-claim')
    })

    it('forwards the explicit session-token header beside the system-actor claim and caller headers', async () => {
        const sent: Record<string, string>[] = []
        recordFetch(sent)

        await runWithServiceAuth(
            {
                cookie: 'session=abc',
                authorization: 'Bearer auth',
                apiKey: 'dk_1',
                sessionToken: 'session-token-1',
            },
            () =>
                Effect.runPromise(
                    new ServiceClientRegistry(bffServiceClientOptions)
                        .systemActorEffectFor(
                            'health',
                            pingContract,
                            'system-actor-claim'
                        )
                        .ping({})
                )
        )

        expect(sent[0]).toMatchObject({
            [SYSTEM_ACTOR_HEADER]: 'system-actor-claim',
            [SESSION_TOKEN_HEADER]: 'session-token-1',
            cookie: 'session=abc',
            authorization: 'Bearer auth',
            'x-api-key': 'dk_1',
        })
    })

    it('builds a fresh client for each token instead of caching one', async () => {
        const sent: Record<string, string>[] = []
        recordFetch(sent)

        const registry = new ServiceClientRegistry(bffServiceClientOptions)

        await Effect.runPromise(
            registry
                .systemActorEffectFor('health', pingContract, 'claim-one')
                .ping({})
        )
        await Effect.runPromise(
            registry
                .systemActorEffectFor('health', pingContract, 'claim-two')
                .ping({})
        )

        expect(sent.map((headers) => headers[SYSTEM_ACTOR_HEADER])).toEqual([
            'claim-one',
            'claim-two',
        ])
    })
})

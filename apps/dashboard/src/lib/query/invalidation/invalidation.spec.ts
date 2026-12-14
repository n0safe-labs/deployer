import { describe, expect, it, vi } from 'vitest'

import type { QueryKey } from '@tanstack/react-query'

import {
    defineInvalidations,
    dedupeQueryKeys,
    withInvalidationOnSuccess,
    wrapWithInvalidations,
    type EnhancedLeaf,
    type InvalidationOnSuccessHandler,
    type KeysOf,
    type LeafMutationData,
    type MutationOnSuccess,
    type QueryClientLike,
} from './invalidation'

type FakeMutationOptions = {
    onSuccess?: MutationOnSuccess | undefined
    context?: unknown
    [key: string]: unknown
}

type ChainedHandler = (
    data: unknown,
    variables: unknown,
    ...rest: unknown[]
) => void

function fakeLeaf(name: string) {
    return {
        queryKey(opts?: { input?: unknown }) {
            return [name, opts?.input ?? null] as QueryKey
        },
        key() {
            return [name] as QueryKey
        },
        queryOptions(opts?: { input?: unknown }) {
            return { queryKey: [name, opts?.input ?? null], input: opts?.input }
        },
        mutationOptions(opts: FakeMutationOptions = {}) {
            return { name, ...opts }
        },
        call: async (input?: unknown) => ({ name, input }),
    }
}

// Type-level regression guard (never executed): both members must be
// callable directly on every EnhancedLeaf. If either regresses to
// optional, `bun check` fails here with TS2722, as at domain call-sites.
declare const enhancedLeafGuard: EnhancedLeaf<ReturnType<typeof fakeLeaf>>
const enhancedLeafGuardCheck = () => {
    enhancedLeafGuard.withInvalidationOnSuccess()(null, null)
    enhancedLeafGuard.mutationOptions({})
    const withInvalidation: EnhancedLeaf<
        ReturnType<typeof fakeLeaf>
    >['withInvalidationOnSuccess'] = enhancedLeafGuard.withInvalidationOnSuccess
    const mutationOptions: EnhancedLeaf<
        ReturnType<typeof fakeLeaf>
    >['mutationOptions'] = enhancedLeafGuard.mutationOptions
    return [withInvalidation, mutationOptions]
}
void enhancedLeafGuardCheck

// Type-level regression guard (never executed): a leaf whose
// `mutationOptions` result carries a typed `onSuccess` must thread its
// `data` type into `withInvalidationOnSuccess` — the callback's `data`
// is inferred (not `unknown`), and the returned handler is assignable
// to `MutationOnSuccess<{ id: string }>`. If `LeafMutationData`
// regresses to `unknown`, `data.id` / the assignment below fail.
type TypedOnSuccess = (
    data: { id: string },
    variables: { flag: string }
) => unknown

interface TypedLeaf {
    queryKey(): QueryKey
    key(): QueryKey
    mutationOptions(opts?: { onSuccess?: TypedOnSuccess }): {
        onSuccess?: TypedOnSuccess
    }
    call(): Promise<{ id: string }>
}

declare const typedEnhancedLeaf: EnhancedLeaf<TypedLeaf>
declare const derivedLeafData: LeafMutationData<TypedLeaf>
const _typedLeafGuardCheck = () => {
    const handler = typedEnhancedLeaf.withInvalidationOnSuccess(
        (data) => data.id
    )
    const handlerAsMutation: MutationOnSuccess<{ id: string }> = handler
    const typedCallback: MutationOnSuccess<{ id: string }> = (data) => data.id
    const handlerFromTyped =
        typedEnhancedLeaf.withInvalidationOnSuccess(typedCallback)
    const handlerResult: InvalidationOnSuccessHandler<{ id: string }> =
        handlerFromTyped
    const derivedAsData: { id: string } = derivedLeafData
    return [
        handler,
        handlerAsMutation,
        typedCallback,
        handlerFromTyped,
        handlerResult,
        derivedAsData,
    ]
}

function fakeEndpoints() {
    return {
        list: fakeLeaf('list'),
        detail: fakeLeaf('detail'),
        create: fakeLeaf('create'),
        remove: fakeLeaf('remove'),
    }
}

function fakeQueryClient(order: string[] = []) {
    const calls: QueryKey[] = []
    const client: QueryClientLike = {
        invalidateQueries(filters: { queryKey: QueryKey }) {
            calls.push(filters.queryKey)
            order.push(`invalidate:${JSON.stringify(filters.queryKey)}`)
            return Promise.resolve()
        },
    }
    return { client, calls, order }
}

const listKey = ['list', null] as QueryKey

describe('defineInvalidations', () => {
    it('returns the config map unchanged', () => {
        const endpoints = fakeEndpoints()
        const config = { create: () => [['create']] as QueryKey[] }
        expect(defineInvalidations(endpoints, config)).toBe(config)
    })

    it('builds dual keys: callable, with the leaf utils still attached', () => {
        const endpoints = fakeEndpoints()
        let capturedKeys: KeysOf<typeof endpoints> | undefined
        const invalidations = defineInvalidations(endpoints, {
            create: ({ keys }) => {
                capturedKeys = keys
                return [keys.list()]
            },
        })
        const { client } = fakeQueryClient()
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)
        enhanced.create.withInvalidationOnSuccess?.()(null, null)

        expect(capturedKeys?.list()).toEqual(['list', null])
        expect(capturedKeys?.detail({ input: { id: 'b1' } })).toEqual([
            'detail',
            { id: 'b1' },
        ])
        expect(capturedKeys?.list.queryKey()).toEqual(['list', null])
        expect(capturedKeys?.list.queryKey({ input: { id: 'b2' } })).toEqual([
            'list',
            { id: 'b2' },
        ])
        expect(capturedKeys?.list.key()).toEqual(['list'])
        expect(capturedKeys?.detail.key()).toEqual(['detail'])
        expect(
            capturedKeys?.list.queryOptions?.({ input: { id: 'b3' } })
        ).toEqual({ queryKey: ['list', { id: 'b3' }], input: { id: 'b3' } })
        // The dual entry lives on a copy: the original leaf is untouched.
        expect(typeof capturedKeys?.list).toBe('function')
        expect(typeof endpoints.list).toBe('object')
    })

    it('falls back to key() when the leaf has no queryKey', () => {
        const endpoints = {
            only: {
                key: () => ['only'] as QueryKey,
                mutationOptions: (opts: FakeMutationOptions = {}) => ({
                    ...opts,
                }),
            },
        }
        const { client, calls } = fakeQueryClient()
        const invalidations = defineInvalidations(endpoints, {
            only: ({ keys }) => [keys.only()],
        })
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)
        enhanced.only.withInvalidationOnSuccess?.()(null, null)
        expect(calls).toEqual([['only']])
    })

    it('throws a clear TypeError only when called on an endpoint with neither queryKey nor key', () => {
        const endpoints = { bare: { call: async () => null } }
        const user = vi.fn()
        const { client, calls } = fakeQueryClient()
        const invalidations = defineInvalidations(endpoints, {
            bare: ({ keys }) => [keys.bare()],
        })
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)
        const handler = enhanced.bare.withInvalidationOnSuccess?.(user)
        expect(() => handler?.(null, null)).toThrow(TypeError)
        expect(() => handler?.(null, null)).toThrow(/neither queryKey nor key/)
        expect(calls).toEqual([])
        expect(user).not.toHaveBeenCalled()
    })
})

describe('dedupeQueryKeys', () => {
    it('removes duplicates, preserving first-seen order', () => {
        const keys = [['a'], ['b'], ['a'], ['a', 1], ['b']] as QueryKey[]
        expect(dedupeQueryKeys(keys)).toEqual([['a'], ['b'], ['a', 1]])
    })

    it('treats null and undefined as empty', () => {
        expect(dedupeQueryKeys(undefined)).toEqual([])
        expect(dedupeQueryKeys(null)).toEqual([])
    })
})

describe('wrapWithInvalidations', () => {
    it('invalidates before the user onSuccess, dedupes, and forwards every argument', () => {
        const endpoints = fakeEndpoints()
        const { client, calls, order } = fakeQueryClient()
        const user = vi.fn(
            (data: unknown, variables: unknown, ...rest: unknown[]) => {
                order.push('user')
                return { data, variables, rest }
            }
        )
        const invalidations = defineInvalidations(endpoints, {
            create: ({ input, keys }) => {
                const variables = input as { id: string }
                return [
                    keys.detail({ input: { id: variables.id } }),
                    keys.list(),
                    keys.detail({ input: { id: variables.id } }),
                ]
            },
        })
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)
        const data = { id: 'b1', name: 'Nightly' }
        const variables = { id: 'b1' }
        const context = { mutationKey: ['create'] }
        enhanced.create.withInvalidationOnSuccess?.(user)(
            data,
            variables,
            context,
            'extra'
        )

        expect(calls).toEqual([['detail', { id: 'b1' }], listKey])
        expect(order).toEqual([
            `invalidate:${JSON.stringify(['detail', { id: 'b1' }])}`,
            `invalidate:${JSON.stringify(listKey)}`,
            'user',
        ])
        expect(user).toHaveBeenCalledTimes(1)
        expect(user).toHaveBeenCalledWith(data, variables, context, 'extra')
    })

    it('still invalidates when the user onSuccess is absent', () => {
        const endpoints = fakeEndpoints()
        const { client, calls } = fakeQueryClient()
        const invalidations = defineInvalidations(endpoints, {
            remove: ({ keys }) => [keys.list()],
        })
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)
        const handler = enhanced.remove.withInvalidationOnSuccess?.()
        expect(handler).toBeTypeOf('function')
        handler?.(null, { id: 'b9' })
        expect(calls).toEqual([listKey])
    })

    it('treats a config returning undefined or null as no keys, and still calls the user', () => {
        const endpoints = fakeEndpoints()
        const { client, calls } = fakeQueryClient()
        const user = vi.fn()
        const invalidations = defineInvalidations(endpoints, {
            create: () => undefined,
            remove: () => null,
        })
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)
        enhanced.create.withInvalidationOnSuccess?.(user)(null, null)
        enhanced.remove.withInvalidationOnSuccess?.(user)(null, null)
        expect(calls).toEqual([])
        expect(user).toHaveBeenCalledTimes(2)
    })

    it('treats a config returning a non-array as no keys', () => {
        const endpoints = fakeEndpoints()
        const { client, calls } = fakeQueryClient()
        const user = vi.fn()
        const invalidations = defineInvalidations(endpoints, {
            create: () => 'oops' as unknown as QueryKey[],
        })
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)
        enhanced.create.withInvalidationOnSuccess?.(user)(null, null)
        expect(calls).toEqual([])
        expect(user).toHaveBeenCalledTimes(1)
    })

    it('propagates a throwing config before the user onSuccess runs', () => {
        const endpoints = fakeEndpoints()
        const { client, calls } = fakeQueryClient()
        const user = vi.fn()
        const invalidations = defineInvalidations(endpoints, {
            create: () => {
                throw new Error('boom')
            },
        })
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)
        const handler = enhanced.create.withInvalidationOnSuccess?.(user)
        expect(() => handler?.(null, null)).toThrow('boom')
        expect(calls).toEqual([])
        expect(user).not.toHaveBeenCalled()
    })

    it('does not let a rejecting invalidateQueries block or fail the user onSuccess', () => {
        const endpoints = fakeEndpoints()
        const user = vi.fn()
        const client: QueryClientLike = {
            invalidateQueries() {
                return Promise.reject(new Error('refetch failed'))
            },
        }
        const invalidations = defineInvalidations(endpoints, {
            create: ({ keys }) => [keys.list()],
        })
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)
        const handler = enhanced.create.withInvalidationOnSuccess?.(user)
        expect(() => handler?.(null, null)).not.toThrow()
        expect(user).toHaveBeenCalledTimes(1)
    })

    it('chains mutationOptions through the original leaf options', () => {
        const endpoints = fakeEndpoints()
        const { client, calls, order } = fakeQueryClient()
        const user = vi.fn(() => {
            order.push('user')
        })
        const invalidations = defineInvalidations(endpoints, {
            create: ({ keys }) => [keys.list()],
        })
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)
        const opts = enhanced.create.mutationOptions?.({
            onSuccess: user,
            context: { trace: 't1' },
        })

        expect(opts).toMatchObject({ name: 'create', context: { trace: 't1' } })
        const chained = opts?.onSuccess as ChainedHandler | undefined
        expect(chained).toBeTypeOf('function')
        expect(chained).not.toBe(user)
        chained?.({ id: 'b1' }, { name: 'Nightly' })
        expect(calls).toEqual([listKey])
        expect(order).toEqual([`invalidate:${JSON.stringify(listKey)}`, 'user'])
        expect(user).toHaveBeenCalledWith({ id: 'b1' }, { name: 'Nightly' })
        // The wrapper replaces the original entry points; originals stay put.
        expect(enhanced.create.mutationOptions).not.toBe(
            endpoints.create.mutationOptions
        )
        expect(endpoints.create).not.toHaveProperty('withInvalidationOnSuccess')
    })

    it('falls back to opts-with-chained-onSuccess when the leaf has no mutationOptions', () => {
        const endpoints = {
            plain: {
                queryKey(opts?: { input?: unknown }) {
                    return ['plain', opts?.input ?? null] as QueryKey
                },
                key() {
                    return ['plain'] as QueryKey
                },
            },
        }
        const { client, calls, order } = fakeQueryClient()
        const user = vi.fn(() => {
            order.push('user')
        })
        const invalidations = defineInvalidations(endpoints, {
            plain: ({ keys }) => [keys.plain()],
        })
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)
        expect(enhanced.plain.withInvalidationOnSuccess).toBeTypeOf('function')

        const opts = enhanced.plain.mutationOptions?.({
            onSuccess: user,
            context: 'ctx',
        })
        expect(opts).toMatchObject({ context: 'ctx' })
        const chained = opts?.onSuccess as ChainedHandler | undefined
        expect(chained).toBeTypeOf('function')
        expect(chained).not.toBe(user)
        chained?.(null, null)
        expect(calls).toEqual([['plain', null]])
        expect(order).toEqual([
            `invalidate:${JSON.stringify(['plain', null])}`,
            'user',
        ])
    })

    it('gives unconfigured entries always-present passthrough members', () => {
        const endpoints = fakeEndpoints()
        const { client, calls } = fakeQueryClient()
        const user = vi.fn()
        const invalidations = defineInvalidations(endpoints, {
            create: ({ keys }) => [keys.list()],
        })
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)

        expect(typeof enhanced.list.withInvalidationOnSuccess).toBe('function')
        expect(typeof enhanced.list.mutationOptions).toBe('function')
        expect(enhanced.list).not.toBe(endpoints.list)
        // Exact reference passthrough when the leaf has mutationOptions.
        expect(enhanced.list.mutationOptions).toBe(
            endpoints.list.mutationOptions
        )
        expect(enhanced.list.queryKey?.()).toEqual(['list', null])

        // The leaf's own mutationOptions runs unwrapped: same result
        // shape, and the returned onSuccess is the user's own function.
        const opts = enhanced.list.mutationOptions({ onSuccess: user })
        expect(opts).toMatchObject({ name: 'list' })
        const onSuccess = opts.onSuccess as ChainedHandler | undefined
        expect(onSuccess).toBe(user)
        onSuccess?.(null, null)
        expect(user).toHaveBeenCalledTimes(1)
        expect(calls).toEqual([])

        // withInvalidationOnSuccess forwards every argument to the user
        // only, discards the return, and never touches the query client.
        const passthroughUser = vi.fn(() => ({ discarded: true }))
        const data = { id: 'b1' }
        const variables = { name: 'Nightly' }
        const context = { mutationKey: ['list'] }
        enhanced.list.withInvalidationOnSuccess(passthroughUser)(
            data,
            variables,
            context,
            'extra'
        )
        expect(passthroughUser).toHaveBeenCalledTimes(1)
        expect(passthroughUser).toHaveBeenCalledWith(
            data,
            variables,
            context,
            'extra'
        )
        expect(calls).toEqual([])

        // No-arg form returns a callable handler that no-ops safely.
        const noopHandler = enhanced.list.withInvalidationOnSuccess()
        expect(noopHandler).toBeTypeOf('function')
        expect(() => noopHandler(data, variables, context)).not.toThrow()
        expect(calls).toEqual([])
    })

    it('gives unconfigured leaves without mutationOptions a user-only fallback', () => {
        const endpoints = {
            plain: {
                queryKey(opts?: { input?: unknown }) {
                    return ['plain', opts?.input ?? null] as QueryKey
                },
                key() {
                    return ['plain'] as QueryKey
                },
            },
        }
        const { client, calls } = fakeQueryClient()
        const user = vi.fn()
        const invalidations = defineInvalidations(endpoints, {})
        const enhanced = wrapWithInvalidations(endpoints, invalidations, client)

        expect(typeof enhanced.plain.withInvalidationOnSuccess).toBe('function')
        expect(typeof enhanced.plain.mutationOptions).toBe('function')

        const opts = enhanced.plain.mutationOptions({
            onSuccess: user,
            context: 'ctx',
        })
        expect(opts).toMatchObject({ context: 'ctx' })
        const onSuccess = opts.onSuccess as ChainedHandler | undefined
        expect(onSuccess).toBeTypeOf('function')
        expect(onSuccess).not.toBe(user)
        onSuccess?.(null, null, 'extra-result')
        expect(user).toHaveBeenCalledTimes(1)
        expect(user).toHaveBeenCalledWith(null, null, 'extra-result')
        expect(calls).toEqual([])

        const passthroughUser = vi.fn()
        enhanced.plain.withInvalidationOnSuccess(passthroughUser)(
            null,
            null,
            'extra-result'
        )
        expect(passthroughUser).toHaveBeenCalledTimes(1)
        expect(passthroughUser).toHaveBeenCalledWith(null, null, 'extra-result')
        expect(calls).toEqual([])
        expect(() =>
            enhanced.plain.withInvalidationOnSuccess()(null, null)
        ).not.toThrow()
        expect(calls).toEqual([])
    })
})

describe('withInvalidationOnSuccess (standalone)', () => {
    it('dedupes in order, invalidates before the user, and forwards every argument', () => {
        const { client, calls, order } = fakeQueryClient()
        const user = vi.fn(
            (data: unknown, variables: unknown, ...rest: unknown[]) => {
                order.push('user')
                return { data, variables, rest }
            }
        )
        const handler = withInvalidationOnSuccess(
            client,
            [['a'], ['b'], ['a'], ['a', 1], ['b']] as QueryKey[],
            user
        )
        const data = { id: 'b1' }
        const variables = { flag: 'x' }
        const context = { mutationKey: ['auth'] }
        handler(data, variables, context, 'extra')

        expect(calls).toEqual([['a'], ['b'], ['a', 1]])
        expect(order).toEqual([
            `invalidate:${JSON.stringify(['a'])}`,
            `invalidate:${JSON.stringify(['b'])}`,
            `invalidate:${JSON.stringify(['a', 1])}`,
            'user',
        ])
        expect(user).toHaveBeenCalledTimes(1)
        expect(user).toHaveBeenCalledWith(data, variables, context, 'extra')
    })

    it('resolves function-form keys at success time, not at creation', () => {
        const { client, calls, order } = fakeQueryClient()
        const user = vi.fn(() => {
            order.push('user')
        })
        const keysFn = vi.fn(() => [['fn'], ['list', null]] as QueryKey[])
        const handler = withInvalidationOnSuccess(client, keysFn, user)
        expect(keysFn).not.toHaveBeenCalled()
        expect(calls).toEqual([])

        handler(null, null)

        expect(keysFn).toHaveBeenCalledTimes(1)
        expect(calls).toEqual([['fn'], ['list', null]])
        expect(order).toEqual([
            `invalidate:${JSON.stringify(['fn'])}`,
            `invalidate:${JSON.stringify(['list', null])}`,
            'user',
        ])
        expect(user).toHaveBeenCalledTimes(1)
    })

    it('tolerates null/undefined keys (value and function forms) and a missing user handler', () => {
        const { client, calls } = fakeQueryClient()
        const user = vi.fn()
        withInvalidationOnSuccess(client, null, user)(null, null)
        withInvalidationOnSuccess(client, undefined, user)(null, null)
        withInvalidationOnSuccess(client, () => undefined, user)(null, null)
        withInvalidationOnSuccess(client, () => null, user)(null, null)
        expect(calls).toEqual([])
        expect(user).toHaveBeenCalledTimes(4)

        const noUser = withInvalidationOnSuccess(client, [['a']] as QueryKey[])
        expect(() => {
            noUser(null, null)
        }).not.toThrow()
        expect(calls).toEqual([['a']])
    })

    it('swallows a throwing invalidateQueries per call and still calls the user', () => {
        const attempts: QueryKey[] = []
        const order: string[] = []
        const client: QueryClientLike = {
            invalidateQueries(filters: { queryKey: QueryKey }) {
                attempts.push(filters.queryKey)
                order.push(`invalidate:${JSON.stringify(filters.queryKey)}`)
                if (attempts.length === 1) {
                    throw new Error('sync boom')
                }
                return Promise.resolve()
            },
        }
        const user = vi.fn(() => {
            order.push('user')
        })
        const handler = withInvalidationOnSuccess(
            client,
            [['first'], ['second']] as QueryKey[],
            user
        )
        expect(() => {
            handler(null, null)
        }).not.toThrow()
        expect(attempts).toEqual([['first'], ['second']])
        expect(order).toEqual([
            `invalidate:${JSON.stringify(['first'])}`,
            `invalidate:${JSON.stringify(['second'])}`,
            'user',
        ])
        expect(user).toHaveBeenCalledTimes(1)
    })

    it('swallows a throwing keys function and still calls the user', () => {
        const { client, calls } = fakeQueryClient()
        const user = vi.fn()
        const handler = withInvalidationOnSuccess(
            client,
            () => {
                throw new Error('keys boom')
            },
            user
        )
        expect(() => {
            handler({ id: 'b1' }, null, 'ctx')
        }).not.toThrow()
        expect(calls).toEqual([])
        expect(user).toHaveBeenCalledTimes(1)
        expect(user).toHaveBeenCalledWith({ id: 'b1' }, null, 'ctx')
    })

    it('propagates a throwing user handler after invalidating', () => {
        const { client, calls } = fakeQueryClient()
        const user = vi.fn(() => {
            throw new Error('user boom')
        })
        const handler = withInvalidationOnSuccess(
            client,
            [['a']] as QueryKey[],
            user
        )
        expect(() => {
            handler(null, null)
        }).toThrow('user boom')
        expect(calls).toEqual([['a']])
        expect(user).toHaveBeenCalledTimes(1)
    })
})

/**
 * @fileoverview Auto-generate TanStack Query hooks from ORPC routers
 *
 * Architecture note:
 * - Runtime helpers live in `./core/*`
 * - Type contracts live in `./types/*` (via `./types` barrel)
 * - This file orchestrates generation and preserves the public API surface
 */

import {
    createLiveQueryHook,
    createMutationHook,
    createQueryHook,
    createStreamedQueryHook,
    type ExtractMutationInput,
    type ExtractMutationOutput,
} from '@deployer/orpc-utils/hooks/core/hook-factories'
import {
    detectOperationType,
    inferInvalidations,
} from '@deployer/orpc-utils/hooks/core/operation-detection'

import type { QueryKey } from '@tanstack/react-query'

import type {} from '@deployer/orpc-utils/hooks/types/index'
import type {
    InvalidationConfig,
    MutationProcedureNames,
    RouterHooks,
    RouterHooksOptions,
} from '@deployer/orpc-utils/hooks/types/index'

import { isObjectLike } from '@n0safe-labs/type-guards'

// Re-export runtime helpers/types for stable public API
export {
    createQueryHook,
    createMutationHook,
    createStreamedQueryHook,
    createLiveQueryHook,
} from '@deployer/orpc-utils/hooks/core/hook-factories'
export type {
    ExtractInput,
    ExtractOutput,
    ExtractMutationInput,
    ExtractMutationOutput,
    StreamedQueryOptions,
    LiveQueryOptions,
} from '@deployer/orpc-utils/hooks/core/hook-factories'

export {
    detectOperationType,
    inferInvalidations,
    isEventIteratorOutput,
} from '@deployer/orpc-utils/hooks/core/operation-detection'
export type { OperationType } from '@deployer/orpc-utils/hooks/core/operation-detection'

// Re-export all generate-hooks public types from dedicated type module
export type {
    HookNames,
    RouterHooks,
    RouterHooksOptions,
    InvalidationConfig,
    QueryProcedureNames,
    MutationProcedureNames,
    IsGetMethod,
    IsNonGetMethod,
    ExtractContractInput,
    ExtractContractOutput,
    GeneratedQueryHook,
    GeneratedMutationHook,
    GeneratedLiveQueryHook,
    GeneratedStreamedQueryHook,
    ExtractCustomHooksKeys,
    ExtractCustomHookInput,
    ExtractCustomHookOutput,
    CustomInvalidationContext,
} from '@deployer/orpc-utils/hooks/types/index'

/**
 * Generate all hooks for an ORPC router with automatic cache invalidation.
 */

/**
 * Type guard that narrows `unknown` to a record-like object so we can
 * index it with string keys. Used in place of `as Record<string, unknown>`
 * to avoid the runtime lie.
 */
export function createRouterHooks<
    TContract extends object,
    TRouter extends object = TContract,
>(
    router: TRouter,
    options: RouterHooksOptions<TContract, TRouter>
): RouterHooks<TContract, TRouter> {
    const hooks: Record<string, unknown> = {}
    type RouterKey = Extract<keyof TRouter, string>
    const procedureNames = Object.keys(router) as RouterKey[]

    const queryKeys: Record<string, unknown> = {
        all: [options.baseKey ?? 'orpc'] as const,
    }

    const queries: RouterKey[] = []
    const mutations: RouterKey[] = []
    const streamingProcedures: RouterKey[] = []
    const skippedProcedures: RouterKey[] = []

    procedureNames.forEach((name) => {
        const procedure = router[name] as unknown
        const operationType = detectOperationType(procedure, name)
        // Narrow to a record so the client-surface property probes below are typed
        // (unknown properties), not a bare `object` which rejects member access.
        const typedProcedure: Record<string, unknown> = isObjectLike(procedure)
            ? procedure
            : {}

        switch (operationType) {
            case 'query':
                if (typedProcedure.queryOptions) {
                    queries.push(name)
                }
                break
            case 'mutation':
                if (typedProcedure.mutationOptions) {
                    mutations.push(name)
                }
                break
            case 'streaming':
                if (typedProcedure.queryOptions) {
                    queries.push(name)
                }
                if (
                    typedProcedure.experimental_streamedOptions ||
                    typedProcedure.experimental_liveOptions ||
                    typedProcedure.queryOptions
                ) {
                    streamingProcedures.push(name)
                }
                break
            case 'unsupported':
                skippedProcedures.push(name)
                break
        }
    })

    if (options.debug) {
        console.log('Generating hooks for router:', {
            queries,
            mutations,
            streamingProcedures,
            skippedProcedures,
            totalProcedures: procedureNames.length,
        })

        if (skippedProcedures.length > 0) {
            console.warn(
                `Skipped ${String(skippedProcedures.length)} procedure(s) without RouteBuilder metadata:`,
                skippedProcedures,
                '\nHooks are only generated for contracts created via RouteBuilder.'
            )
        }
    }

    queries.forEach((name) => {
        const hookName =
            options.hookNaming?.(name) ??
            `use${name.charAt(0).toUpperCase()}${name.slice(1)}`
        const procedure = router[name] as {
            queryOptions: unknown
            queryKey: unknown
        }
        hooks[hookName] = createQueryHook(procedure)

        queryKeys[name] = (input?: unknown) => {
            if (!procedure.queryKey)
                return [...(queryKeys.all as readonly string[]), name]
            return typeof procedure.queryKey === 'function'
                ? (
                      procedure.queryKey as (opts: {
                          input: unknown
                      }) => QueryKey
                  )({ input })
                : (procedure.queryKey as QueryKey)
        }

        if (options.debug) {
            console.log(`Generated query hook: ${hookName}`)
            console.log(`Generated query key factory: queryKeys.${name}`)
        }
    })

    streamingProcedures.forEach((name) => {
        const capitalizedName = name.charAt(0).toUpperCase() + name.slice(1)

        const liveHookName =
            options.hookNaming?.(`live${capitalizedName}`) ??
            `useLive${capitalizedName}`
        hooks[liveHookName] = createLiveQueryHook(
            router[name] as {
                experimental_liveOptions?: unknown
                queryOptions?: unknown
                queryKey?: unknown
            }
        )

        const streamedHookName =
            options.hookNaming?.(`streamed${capitalizedName}`) ??
            `useStreamed${capitalizedName}`
        hooks[streamedHookName] = createStreamedQueryHook(
            router[name] as {
                experimental_streamedOptions?: unknown
                queryOptions?: unknown
                queryKey?: unknown
            }
        )

        if (options.debug) {
            console.log(`Generated streaming hooks for "${name}":`)
            console.log(`  - ${liveHookName} (live mode - replaces data)`)
            console.log(
                `  - ${streamedHookName} (streamed mode - accumulates chunks)`
            )
        }
    })

    mutations.forEach((name) => {
        const hookName =
            options.hookNaming?.(name) ??
            `use${name.charAt(0).toUpperCase()}${name.slice(1)}`

        const explicitInvalidations =
            options.invalidations?.[
                name as unknown as MutationProcedureNames<TContract, TRouter>
            ]
        const inferredQueryNames = inferInvalidations(name, queries)

        const getInvalidateQueries = (
            data: unknown,
            variables: unknown,
            context: unknown
        ) => {
            const results: {
                queryKey: unknown
                input?: unknown
                scope?: 'all' | 'exact'
            }[] = []

            const add = (
                queryName: string,
                input: unknown,
                scope: 'all' | 'exact'
            ) => {
                const queryProcedure = (
                    router as Record<string, { queryKey?: unknown } | undefined>
                )[queryName]
                if (!queryProcedure?.queryKey) {
                    if (options.debug) {
                        console.warn(
                            `Query procedure "${queryName}" not found for invalidation`
                        )
                    }
                    return
                }
                results.push({
                    queryKey: queryProcedure.queryKey,
                    input,
                    scope,
                })
            }

            if (Array.isArray(explicitInvalidations)) {
                explicitInvalidations.forEach((queryName) => {
                    add(String(queryName), undefined, 'all')
                })
                return results
            }

            if (typeof explicitInvalidations === 'function') {
                const mapping = (
                    explicitInvalidations as (
                        data: unknown,
                        variables: unknown,
                        context: unknown
                    ) => Record<string, unknown>
                )(data, variables, context)
                Object.entries(mapping).forEach(([queryName, input]) => {
                    add(queryName, input, input === undefined ? 'all' : 'exact')
                })
                return results
            }

            inferredQueryNames.forEach((queryName) => {
                add(queryName, undefined, 'all')
            })

            return results
        }

        const mutationProcedure = router[name] as {
            mutationOptions: unknown
            queryKey?: unknown
        }
        hooks[hookName] = createMutationHook(
            mutationProcedure,
            name,
            getInvalidateQueries as (
                data: ExtractMutationOutput<typeof mutationProcedure>,
                variables: ExtractMutationInput<typeof mutationProcedure>,
                context: unknown
            ) => {
                queryKey: unknown
                input?: unknown
                scope?: 'all' | 'exact'
            }[],
            options.useQueryClient
        )

        if (options.debug) {
            console.log(`Generated mutation hook: ${hookName}`, {
                invalidates: explicitInvalidations ?? inferredQueryNames,
            })
        }
    })

    hooks.queryKeys = queryKeys

    return hooks as RouterHooks<TContract, TRouter>
}

/**
 * Helper to create typed invalidation config for ORPC/custom hooks.
 */
export function defineInvalidations<
    TContract extends object,
    TRouter extends object = TContract,
    TCustom extends Record<string, unknown> = Record<string, never>,
>(
    _sourcesOrRouter: TRouter | { contract?: TRouter; custom?: TCustom },
    config: InvalidationConfig<TContract, TRouter, TCustom>
): InvalidationConfig<TContract, TRouter, TCustom> {
    return config
}

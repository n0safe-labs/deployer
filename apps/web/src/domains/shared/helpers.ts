/**
 * ORPC-Native Contract Factory for Custom Endpoints
 *
 * Uses ORPC's native createProcedureUtils to ensure perfect alignment with ORPC behavior.
 * This helper wraps custom handlers (like Better Auth SDK calls) to expose the same
 * TanStack Query integration as native ORPC contracts.
 *
 * Key Benefits:
 * - Uses ORPC's internal implementation (createProcedureUtils)
 * - Always stays in sync with ORPC behavior
 * - Supports Zod validation for type safety
 * - Full TypeScript type inference
 * - Automatic Better Auth error handling with typed errors
 *
 * Usage:
 * ```typescript
 * // With Zod schema (recommended for validation)
 * const login = custom({
 *   input: z.object({ email: z.string(), password: z.string() }),
 *   keys: ['auth', 'login'],
 *   handler: async (data) => handleBetterAuthResult(authClient.signIn.email(data)),
 * })
 *
 * // Without schema (automatic type inference from handler)
 * const session = custom({
 *   keys: ['auth', 'session'],
 *   handler: async () => handleBetterAuthResult(authClient.getSession()),
 * })
 *
 * // Usage (identical to ORPC contracts)
 * const { data } = useQuery(login.queryOptions({ input: { email: '...', password: '...' } }))
 * const result = await login.call({ email: '...', password: '...' })
 * ```
 */

import { createRouterUtils, type ProcedureUtils } from '@orpc/tanstack-query'

/**
 * The empty context (`{}`) oRPC uses for procedures that declare none.
 *
 * `Record<string, never>` is NOT equivalent: it carries an index signature,
 * which `MaybeOptionalOptions`' emptiness test reads as a non-empty option bag.
 */
// eslint-disable-next-line @typescript-eslint/no-generated-empty-object-type -- `{}` is the semantic; `Record<string, never>` changes the emptiness test
type EmptyContext = Record<never, never>

/**
 * Public surface of a single auto-generated procedure utility.
 *
 * oRPC v2 wraps the class in an internal `Public<T> = Pick<T, keyof T>` helper
 * (not exported) to strip `protected`/`private` members. Reproduced here so the
 * helpers can name their return type.
 */
type ProcedureUtilsPublic<TInput, TOutput, TError> = Pick<
    ProcedureUtils<EmptyContext, TInput, TOutput, TError>,
    keyof ProcedureUtils<EmptyContext, TInput, TOutput, TError>
>
import {
    enhanceSingleEndpoint,
    type EndpointWithCache,
} from './cache-operations'

import type { BetterFetchResponse } from '@better-fetch/fetch'
import type { Client } from '@orpc/client'
import type { useQueryClient } from '@tanstack/react-query'
import type { MutationOptions, QueryKey, DataTag } from '@tanstack/react-query'
import type { z } from 'zod'
type MaybeOptionalOptions<TOptions> = EmptyContext extends TOptions
    ? [options?: TOptions]
    : [options: TOptions]

// ============================================================================
// ERROR HANDLING UTILITIES
// ============================================================================

/**
 * Thrower class - wraps an error without throwing immediately
 * Allows returning errors from handlers, which custom() will catch and throw properly.
 * This enables proper error type inference in TanStack Query's error generics.
 *
 * The __brand property is a unique symbol that discriminates Thrower at the type level,
 * allowing TypeScript to properly track the TError generic through the entire chain:
 * Thrower<TError> → MapFunction<TOutput, TError> → custom() → queryOptions
 *
 * @example
 * ```typescript
 * // Instead of throwing:
 * if (response.error) throw new Error(response.error.message)
 *
 * // Return Thrower:
 * if (response.error) return new Thrower(response.error)
 * ```
 */

/**
 * Type guard for `{ message: string }` — narrows `unknown` to an
 * object with a string `message` field without a cast.
 */
function isObjectWithMessage(value: object): value is { message: string } {
    return 'message' in value && typeof value.message === 'string'
}

export class Thrower<TError = unknown> extends Error {
    /**
     * Unique brand property for type-level discrimination
     * Enables TypeScript to properly infer TError through the entire chain.
     * Using a branded property that TypeScript can track through the generic TError.
     */
    readonly __brand: 'Thrower' = 'Thrower' as const

    constructor(public readonly error: TError) {
        // Create error message from the wrapped error
        const message =
            error instanceof Error
                ? error.message
                : typeof error === 'object' &&
                    error !== null &&
                    isObjectWithMessage(error)
                  ? error.message
                  : String(error)

        super(message)
        this.name = 'Thrower'
    }

    /**
     * Type guard to check if a value is a Thrower instance
     * Checks both instanceof and the brand symbol
     */
    static is<TError = unknown>(value: unknown): value is Thrower<TError> {
        return value instanceof Thrower && '__brand' in value
    }
}

/**
 * Better Auth Error
 * Extends Error with Better Auth specific error information
 */
export class BetterAuthError extends Error {
    constructor(
        message: string,
        public readonly status?: number,
        public readonly code?: string,
        public readonly statusText?: string
    ) {
        super(message)
        this.name = 'BetterAuthError'
    }
}

/**
 * Type guard to check if Better Fetch response is an error
 * Better Auth uses BetterFetchResponse<T, E, false> which is Data<T> | Error$1<E>
 * - Data<T> has { data: T, error: null }
 * - Error$1<E> has { data: null, error: { status, statusText, message?, ... } }
 */
export function isBetterAuthError(
    result: unknown
): result is { data: null; error: { status: number; statusText: string } } {
    if (result === null || typeof result !== 'object') return false
    // After the `in` check, TypeScript knows the property exists but not
    // its type. Use a type guard to narrow without a cast.
    if (!('data' in result)) return false
    if (!('error' in result)) return false
    return result.data === null && result.error !== null
}

/**
 * Handle Better Auth SDK result and throw typed error if present
 * This ensures TanStack Query/Mutation gets properly typed errors
 *
 * Supports both Promise and non-Promise inputs with proper type inference:
 * - Promise input → Promise output
 * - Direct value input → Direct value output
 *
 * Uses Better Auth's actual BetterFetchResponse<T, E, Throw> type which is:
 * - When Throw=true: { data: T, error: null }
 * - When Throw=false: { data: T | null, error: null | { status, statusText, message?, code?, ... } }
 *
 * @example
 * // Async usage
 * const session = custom({
 *   keys: ['auth', 'session'],
 *   handler: async () => handleBetterAuthResult(authClient.getSession()),
 * })
 *
 * // Sync usage
 * const result = handleBetterAuthResult(syncBetterAuthCall())
 */
export function handleBetterAuthResult<T, E = unknown>(
    result: Promise<BetterFetchResponse<T, E, boolean>>
): Promise<T>
export function handleBetterAuthResult<T, E = unknown>(
    result: BetterFetchResponse<T, E, boolean>
): T
export function handleBetterAuthResult<T, E = unknown>(
    result:
        | Promise<BetterFetchResponse<T, E, boolean>>
        | BetterFetchResponse<T, E, boolean>
): Promise<T> | T {
    // Handle Promise case
    if (result instanceof Promise) {
        return result.then((resolved) => {
            if (isBetterAuthError(resolved)) {
                const err = resolved.error as {
                    status: number
                    statusText: string
                    message?: string
                    code?: string
                }
                throw new BetterAuthError(
                    err.message ?? err.statusText,
                    err.status,
                    err.code,
                    err.statusText
                )
            }
            return (resolved as { data: T; error: null }).data
        })
    }

    // Handle sync case
    if (isBetterAuthError(result)) {
        const err = result.error as {
            status: number
            statusText: string
            message?: string
            code?: string
        }
        throw new BetterAuthError(
            err.message ?? err.statusText,
            err.status,
            err.code,
            err.statusText
        )
    }

    return (result as { data: T; error: null }).data
}

/**
 * Create a MapFunction that handles Better Auth responses
 * Supports chaining with other map transformations
 *
 * Works with Better Auth SDK return types (BetterFetchResponse<T, E, false>)
 * which always returns a union of Data<T> | Error$1<E>
 *
 * Returns:
 * - Data if response is successful
 * - Thrower<E> if response has error (which custom() will catch and throw)
 *
 * This allows proper error type inference throughout the chain:
 * mapBetterAuth() → Thrower<E> → custom() extracts E → queryOptions error typing
 *
 * @example
 * ```typescript
 * // Simple usage
 * const login = custom({
 *   input: loginSchema,
 *   keys: ['auth', 'login'],
 *   handler: async (input) => authClient.signIn.email(input),
 *   map: mapBetterAuth(),
 * })
 *
 * // Chaining with other transformations
 * const createUser = custom({
 *   input: createUserSchema,
 *   keys: ['admin', 'createUser'],
 *   handler: async (input) => authClient.admin.createUser(input),
 *   map: mapBetterAuth(() => {
 *     // Other setup code can run here
 *   }),
 * })
 *
 * // Error is now properly typed in useQuery/useMutation
 * const { data, error } = useQuery(
 *   login.queryOptions({ input: { email: '...', password: '...' } })
 * )
 * // error is properly typed as the Better Auth error type
 * ```
 */
/**
 * Better Auth response mapper with automatic type inference and optional transformation
 *
 * This is a higher-order function that returns a map function.
 * Allows chaining additional transformations on the extracted data.
 *
 * Removes null from both success and error types:
 * - Success: data is guaranteed non-null (no error occurred)
 * - Error: error is guaranteed non-null (thrown in onError callback)
 *
 * @example
 * ```typescript
 * // Simple extraction
 * const login = custom({
 *   handler: authClient.signIn.email,
 *   map: mapBetterAuth(), // Types inferred automatically!
 * })
 *
 * // With transformation
 * const createUser = custom({
 *   handler: authClient.admin.createUser,
 *   map: mapBetterAuth((user) => ({
 *     ...user,
 *     displayName: `${user.name} (${user.email})`
 *   }))
 * })
 * ```
 */
export function mapBetterAuth<TTransformed = never>(
    transform?: (extracted: never) => TTransformed | Promise<TTransformed>
) {
    return <THandlerOutput>(
        output: THandlerOutput
    ): THandlerOutput extends { data: infer D; error: infer E | null }
        ? [TTransformed] extends [never]
            ? NonNullable<D> | Thrower<NonNullable<E>>
            : TTransformed | Thrower<NonNullable<E>>
        : [TTransformed] extends [never]
          ? NonNullable<THandlerOutput> | Thrower<BetterAuthError>
          : TTransformed | Thrower<BetterAuthError> => {
        // Check if the Better Auth response has an error
        if (isBetterAuthError(output)) {
            type ErrorType = THandlerOutput extends { error: infer E | null }
                ? NonNullable<E>
                : BetterAuthError
            return new Thrower(output.error as ErrorType) as never
        }

        // Extract the data (non-null in success case)
        type DataType = THandlerOutput extends { data: infer D }
            ? NonNullable<D>
            : NonNullable<THandlerOutput>
        const data = (output as { data: DataType; error: null }).data

        // Apply transformation if provided
        if (transform) {
            const result = transform(data as never)
            // Handle async transformations
            if (result instanceof Promise) {
                return result as never
            }
            return result as never
        }

        return data as never
    }
}

// ============================================================================
// TYPES
// ============================================================================

/**
 * Function that maps/transforms handler output
 * Used to discriminate between success and error cases
 * Can return Thrower<TError> to trigger error throwing in custom()
 *
 * @example
 * ```typescript
 * // Map Better Auth response to data or Thrower
 * map: (output) => {
 *   if (output.error) return new Thrower(output.error)
 *   return output.data
 * }
 *
 * // Transform and validate
 * map: (output) => {
 *   const validated = validate(output)
 *   if (validated.error) return new Thrower(validated.error)
 *   return validated.data
 * }
 * ```
 */
type MapFunction<THandlerOutput, TMappedOutput, TError = unknown> = (
    output: THandlerOutput
) => TMappedOutput | Thrower<TError> | Promise<TMappedOutput | Thrower<TError>>

/**
 * Infer input type from handler function
 * Returns undefined for parameterless functions to avoid 'never' issues
 */
export type InferInput<T> = T extends () => unknown
    ? undefined
    : T extends (input: infer I) => unknown
      ? I
      : never

/**
 * Infer output type from handler function (handles both sync and async)
 */
export type InferOutput<T> = T extends (input: unknown) => infer R
    ? R extends Promise<infer O>
        ? O
        : R
    : never

/**
 * Handler function type that makes input optional when TInput is undefined
 */
type HandlerFunction<TInput, TOutput> = TInput extends undefined
    ? () => Promise<TOutput> | TOutput
    : (input: TInput) => Promise<TOutput> | TOutput

/**
 * Configuration for creating a custom contract with Zod schema
 */
interface CustomContractConfigWithSchema<
    TInputSchema extends z.ZodType,
    THandlerOutput,
    TMappedOutput,
    TError = Error,
> {
    /** Zod schema for input validation and type inference */
    input: TInputSchema

    /** Optional Zod schema for output validation (useful for Better Auth responses) */
    validation?: TInputSchema

    /** Cache keys - can be static array or dynamic function */
    keys: QueryKey | ((input: z.infer<TInputSchema>) => QueryKey)

    /** Handler function that executes the operation (can be sync or async) */
    handler: HandlerFunction<z.infer<TInputSchema>, THandlerOutput>

    /** Optional map function to transform handler output and discriminate success/error */
    map?: MapFunction<THandlerOutput, TMappedOutput, TError>

    // TanStack Query defaults (applied via ORPC's experimental_defaults)
    staleTime?: number
    gcTime?: number
    retry?: number | false | ((failureCount: number, error: TError) => boolean)
    enabled?: boolean
    refetchOnWindowFocus?: boolean
    refetchOnMount?: boolean
    refetchOnReconnect?: boolean
}

/**
 * Configuration for creating a custom contract without schema (manual types)
 */
interface CustomContractConfigWithoutSchema<
    TInput,
    THandlerOutput,
    TMappedOutput,
    TError = Error,
> {
    /** Optional Zod schema for input validation (not used for type inference) */
    input?: never

    /** Optional Zod schema for validation (can be used even without input schema) */
    validation?: z.ZodType

    /** Cache keys - can be static array or dynamic function */
    keys: QueryKey | ((input: TInput) => QueryKey)

    /** Handler function that executes the operation (can be sync or async) */
    handler: HandlerFunction<TInput, THandlerOutput>

    /** Optional map function to transform handler output and discriminate success/error */
    map?: MapFunction<THandlerOutput, TMappedOutput, TError>

    // TanStack Query defaults (applied via ORPC's experimental_defaults)
    staleTime?: number
    gcTime?: number
    retry?: number | false | ((failureCount: number, error: TError) => boolean)
    enabled?: boolean
    refetchOnWindowFocus?: boolean
    refetchOnMount?: boolean
    refetchOnReconnect?: boolean
}

// ============================================================================
// CUSTOM CONTRACT FACTORY (Uses ORPC Native Implementation)
// ============================================================================

/**
 * Create an ORPC-native contract for custom endpoints with Zod schema
 *
 * @example
 * const login = custom({
 *   input: z.object({ email: z.string(), password: z.string() }),
 *   keys: ['auth', 'login'],
 *   handler: async (data) => authClient.login(data), // data is typed!
 *   map: mapBetterAuth(), // Transforms BetterAuth response
 * })
 */
export function custom<
    TInputSchema extends z.ZodType,
    THandlerOutput,
    TMappedOutput = THandlerOutput,
    TError = Error,
>(
    config: CustomContractConfigWithSchema<
        TInputSchema,
        THandlerOutput,
        TMappedOutput,
        TError
    >
): EndpointWithCache<
    ProcedureUtilsPublic<z.infer<TInputSchema>, TMappedOutput, TError>
>

/**
 * Create an ORPC-native contract with automatic type inference from handler
 *
 * @example
 * const session = custom({
 *   keys: ['auth', 'session'],
 *   handler: async () => authClient.getSession(), // Types inferred automatically!
 * })
 *
 * @example
 * const check = custom({
 *   keys: ['auth', 'check'],
 *   handler: () => true, // Sync handlers work too!
 * })
 */
export function custom<THandler extends (input: unknown) => unknown>(config: {
    input?: never
    keys: QueryKey | ((input: InferInput<THandler>) => QueryKey)
    handler: THandler
    staleTime?: number
    gcTime?: number
    retry?: number | false | ((failureCount: number, error: Error) => boolean)
    enabled?: boolean
    refetchOnWindowFocus?: boolean
    refetchOnMount?: boolean
    refetchOnReconnect?: boolean
}): EndpointWithCache<
    ProcedureUtilsPublic<InferInput<THandler>, InferOutput<THandler>, Error>
>

/**
 * Create an ORPC-native contract for custom endpoints with explicit generics
 *
 * @example
 * const session = custom<never, BetterAuthResponse, Session>({
 *   keys: ['auth', 'session'],
 *   handler: async () => authClient.getSession(),
 *   map: mapBetterAuth(), // Maps to Session type
 * })
 */
export function custom<
    TInput = never,
    THandlerOutput = unknown,
    TMappedOutput = THandlerOutput,
    TError = Error,
>(
    config: CustomContractConfigWithoutSchema<
        TInput,
        THandlerOutput,
        TMappedOutput,
        TError
    >
): EndpointWithCache<ProcedureUtilsPublic<TInput, TMappedOutput, TError>>

/**
 * Implementation - Uses ORPC's native createProcedureUtils
 */
export function custom<
    TInput,
    THandlerOutput,
    TMappedOutput = THandlerOutput,
    TError = Error,
>(
    config:
        | CustomContractConfigWithoutSchema<
              TInput,
              THandlerOutput,
              TMappedOutput,
              TError
          >
        | CustomContractConfigWithSchema<
              z.ZodType,
              THandlerOutput,
              TMappedOutput,
              TError
          >
): ProcedureUtilsPublic<TInput, TMappedOutput, TError> {
    // Type guard to check if config has Zod schema
    const hasSchema = (
        cfg: typeof config
    ): cfg is CustomContractConfigWithSchema<
        z.ZodType,
        THandlerOutput,
        TMappedOutput,
        TError
    > => {
        return 'input' in cfg && cfg.input !== undefined
    }

    // Determine the base path for ORPC
    // If keys is a function, we use an empty array as the base path
    // The actual keys will be computed at call time
    const basePath = (typeof config.keys === 'function' ? [] : config.keys).map(
        (v) => JSON.stringify(v)
    )

    // Create ORPC Client-compatible function with optional Zod validation and map function
    // Client signature: (...rest: ClientRest<TContext, TInput>) => Promise<TOutput>
    // For the empty (EmptyContext) context, this is: (input?: TInput, options?) => Promise<TOutput>
    // When map is provided, TOutput becomes TMappedOutput
    const client: Client<EmptyContext, TInput, TMappedOutput, TError> = (
        ...args: unknown[]
    ) => {
        const input = args[0] as TInput

        // Validate with Zod if schema provided
        if (hasSchema(config)) {
            const result = config.input.safeParse(input)
            if (!result.success) {
                throw new Error(
                    `Input validation failed: ${result.error.message}`
                )
            }
            // Use validated data - wrap in Promise.resolve to handle sync handlers
            const handlerResult = config.handler(result.data)
            return Promise.resolve(handlerResult).then(async (output) => {
                // If map function provided, use it to transform output
                if (config.map) {
                    const mapped = await config.map(output)
                    // If map returns Thrower, throw it so TanStack Query types the error
                    if (Thrower.is(mapped)) {
                        // eslint-disable-next-line @typescript-eslint/only-throw-error
                        throw mapped.error
                    }
                    return mapped
                }
                return output as unknown as TMappedOutput
            })
        }

        // No validation - execute directly and wrap in Promise.resolve to handle sync handlers
        const handlerResult = config.handler(input)
        return Promise.resolve(handlerResult).then(async (output) => {
            // If map function provided, use it to transform output
            if (config.map) {
                const mapped = await config.map(output)
                // If map returns Thrower, throw it so TanStack Query types the error
                if (Thrower.is(mapped)) {
                    // eslint-disable-next-line @typescript-eslint/only-throw-error
                    throw mapped.error
                }
                return mapped
            }
            return output as unknown as TMappedOutput
        })
    }

    // Use ORPC's native createProcedureUtils - this ensures perfect alignment!
    const hasAnyOptions =
        config.staleTime !== undefined ||
        config.gcTime !== undefined ||
        config.retry !== undefined ||
        config.enabled !== undefined ||
        config.refetchOnWindowFocus !== undefined ||
        config.refetchOnMount !== undefined ||
        config.refetchOnReconnect !== undefined

    if (hasAnyOptions) {
        // Build options object - cast entire options object to satisfy ORPC's complex type
        const options = {
            path: basePath,
            experimental_defaults: {
                queryOptions: {
                    ...(config.staleTime !== undefined && {
                        staleTime: config.staleTime,
                    }),
                    ...(config.gcTime !== undefined && {
                        gcTime: config.gcTime,
                    }),
                    ...(config.retry !== undefined && { retry: config.retry }),
                    ...(config.enabled !== undefined && {
                        enabled: config.enabled,
                    }),
                    ...(config.refetchOnWindowFocus !== undefined && {
                        refetchOnWindowFocus: config.refetchOnWindowFocus,
                    }),
                    ...(config.refetchOnMount !== undefined && {
                        refetchOnMount: config.refetchOnMount,
                    }),
                    ...(config.refetchOnReconnect !== undefined && {
                        refetchOnReconnect: config.refetchOnReconnect,
                    }),
                },
            },
        }

        // If keys is a function, we need to wrap the utils to compute keys at call time
        const utils = createRouterUtils(
            client,
            options as unknown as Parameters<typeof createRouterUtils>[1]
        )

        // If keys is dynamic, wrap the queryKey method
        if (typeof config.keys === 'function') {
            utils.queryKey = (...args: unknown[]) => {
                const options = args[0] as { input?: TInput } | undefined
                const input = options?.input
                const dynamicKeys = (
                    config.keys as (input: TInput) => QueryKey
                )(input as TInput)
                return dynamicKeys as unknown as ReturnType<
                    typeof utils.queryKey
                >
            }
        }

        return utils
    }

    const utils = createRouterUtils(client, {
        path: basePath,
    })

    // If keys is dynamic, wrap the queryKey method
    if (typeof config.keys === 'function') {
        utils.queryKey = (...args: unknown[]) => {
            const options = args[0] as { input?: TInput } | undefined
            const input = options?.input
            const dynamicKeys = (
                config.keys as (input: TInput) => readonly string[]
            )(input as TInput)
            return dynamicKeys as unknown as ReturnType<typeof utils.queryKey>
        }
    }

    return enhanceSingleEndpoint(utils)
}

// ============================================================================
// TYPE INFERENCE HELPERS (for better DX)
// ============================================================================

/**
 * Helper to create typed custom contract with automatic inference
 *
 * @example
 * // Async handler
 * const session = customTyped({
 *   keys: ['auth', 'session'],
 *   handler: async () => authClient.getSession(), // Types inferred automatically
 * })
 *
 * // Sync handler
 * const check = customTyped({
 *   keys: ['test', 'check'],
 *   handler: () => true, // Also works!
 * })
 */
export function customTyped<
    THandler extends (input: unknown) => unknown,
>(config: {
    input?: never
    keys: QueryKey | ((input: InferInput<THandler>) => QueryKey)
    handler: THandler
    staleTime?: number
    gcTime?: number
    retry?: number | false | ((failureCount: number, error: Error) => boolean)
    enabled?: boolean
    refetchOnWindowFocus?: boolean
    refetchOnMount?: boolean
    refetchOnReconnect?: boolean
}): ProcedureUtilsPublic<InferInput<THandler>, InferOutput<THandler>, Error> {
    // Directly call custom - overload 2 will match since we have THandler and input?: never
    return custom(config)
}

// ============================================================================
// CACHE INVALIDATION UTILITIES
// ============================================================================

/**
 * Extract keys retrieval functions from an ORPC-compatible record
 *
 * Transforms each endpoint into a function that returns its query key.
 * This allows type-safe access to query keys for cache invalidation.
 * Uses MaybeOptionalOptions to match ORPC's queryKey signature exactly.
 *
 * @example
 * ```typescript
 * const authKeys = useKeysRetrieval(authEndpoints)
 * // authKeys = {
 * //   session: () => ['auth', 'session'],           // No input required
 * //   signIn: ({ input: ... }) => ['auth', 'signIn', input],  // Input optional
 * // }
 * ```
 */
export type ExtractKeys<TRecord extends Record<string, unknown>> = {
    [K in keyof TRecord]: TRecord[K] extends {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        call: Client<any, infer TInput, infer TOutput, infer TError>
    }
        ? (
              ...args: MaybeOptionalOptions<{
                  input?: TInput
                  queryKey?: QueryKey
              }>
          ) => DataTag<QueryKey, TOutput, TError>
        : never
}

/**
 * Helper to extract keys from an ORPC-compatible record
 *
 * @param record - Record of ORPC-compatible endpoints
 * @returns Object with same keys but functions that return QueryKey
 */
export function getKeysRetrieval<TRecord extends Record<string, unknown>>(
    record: TRecord
): ExtractKeys<TRecord> {
    const keys = {} as ExtractKeys<TRecord>

    for (const key in record) {
        const endpoint = record[key]
        if (
            endpoint &&
            typeof endpoint === 'object' &&
            'queryKey' in endpoint
        ) {
            const queryKeyFn = (
                endpoint as { queryKey: (...args: unknown[]) => QueryKey }
            ).queryKey
            keys[key] = queryKeyFn as ExtractKeys<TRecord>[typeof key]
        }
    }

    return keys
}

/**
 * Extract the input type from an ORPC endpoint's call/queryOptions function
 *
 * ORPC endpoints can have:
 * - call(input: InputType): Promise<Output>
 * - queryOptions(options: { input: InputType }): QueryOptions
 * - mutationOptions(): MutationOptions (input is separate in useMutation)
 *
 * We extract from the `call` signature which always has the input as first param
 */
export type ExtractMutationInput<TEndpoint> = TEndpoint extends {
    call: (input: infer I) => unknown
}
    ? I
    : never

/**
 * Extract invalidation ref functions from an ORPC-compatible record
 *
 * Mirrors `ExtractKeys` but returns `InvalidationRef` instead of `DataTag<QueryKey, ...>`.
 * This gives `invalidations.X()` the same per-endpoint input signature as `keys.X()`.
 *
 * @example
 * ```typescript
 * // invalidations.trustKeyringStatus()  → same input signature as keys.trustKeyringStatus()
 * // invalidations.trustKeyringStatus({ input: { ... } })  → strongly typed
 * ```
 */
export type ExtractInvalidations<TRecord extends Record<string, unknown>> = {
    [K in keyof TRecord]: TRecord[K] extends {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        call: Client<any, infer TInput, any, any>
    }
        ? (
              ...args: MaybeOptionalOptions<{
                  input?: TInput
                  queryKey?: QueryKey
              }>
          ) => InvalidationRef
        : never
}

/**
 * Configuration for cache invalidation - definition format
 *
 * Maps each mutation endpoint to a function that returns the query keys to invalidate.
 * The function receives a context object with input and keys properties.
 */
export type InvalidationConfig<TRecord extends Record<string, unknown>> = {
    [K in keyof TRecord]?: (context: {
        input: ExtractMutationInput<TRecord[K]>
        keys: ExtractKeys<TRecord>
        invalidations: ExtractInvalidations<TRecord>
    }) => (QueryKey | InvalidationRef)[]
}

/**
 * Callable invalidation config - usage format
 *
 * After wrapping with defineInvalidations, each function only needs the input parameter.
 * The keys are automatically bound. Only includes the keys that were actually defined.
 *
 * When the config function uses `invalidations.X()` (graph mode), the system
 * automatically resolves transitive dependencies with cycle detection.
 */
export type CallableInvalidationConfig<
    TRecord extends Record<string, unknown>,
    TConfig extends InvalidationConfig<TRecord>,
> = {
    [
        K in keyof TConfig as TConfig[K] extends undefined ? never : K
    ]: TConfig[K] extends (...args: unknown[]) => unknown
        ? TConfig[K] extends (context: { input: infer I }) => unknown
            ? (input: I) => QueryKey[]
            : (input: never) => QueryKey[]
        : never
}

/**
 * Define cache invalidation configuration for ORPC-compatible endpoints
 *
 * Creates a callable invalidation config where each mutation is mapped to the query keys
 * it should invalidate. The returned config can be used with wrapWithInvalidations or
 * called directly for cross-domain invalidations.
 *
 * @param record - Record of ORPC-compatible endpoints
 * @param config - Invalidation configuration mapping mutations to query keys
 * @returns A callable config where each function only needs the input parameter
 *
 * **Invalidation Patterns:**
 *
 * 1. **Same-domain invalidation** - Use keys from the same endpoint record:
 * ```typescript
 * const authInvalidations = defineInvalidations(authEndpoints, {
 *   signIn: ({ input, keys }) => [keys.session()],
 *   signOut: ({ input, keys }) => [keys.session()],
 * })
 * ```
 *
 * 2. **Graph-based invalidation (cascading)** - Use `invalidations.X()` to create
 *    automatic transitive dependencies with cycle detection:
 * ```typescript
 * const meshInvalidations = defineInvalidations(meshEndpoints, {
 *   trustKeyringRotate: ({ invalidations, keys }) => [
 *     invalidations.trustKeyringStatus(),    // ← cascading ref
 *     invalidations.trustKeyringSecrets(),   // ← cascading ref
 *     keys.trustKeyringConvergenceStatus(),  // ← direct key (no cascade)
 *   ],
 *   // Mutations using keys referencing the same node are automatically followed
 *   updateNodeConfig: ({ keys }) => [
 *     keys.getNodeConfig(),
 *     keys.trustKeyringStatus(),  // ← this creates an edge: trustKeyringStatus → updateNodeConfig
 *   ],
 * })
 * ```
 *
 * 3. **Cross-domain invalidation** - Import and call other domain's invalidation configs:
 * ```typescript
 * import { authInvalidations } from '@/domains/auth/invalidations'
 * import { userInvalidations } from '@/domains/user/invalidations'
 *
 * const projectInvalidations = defineInvalidations(projectEndpoints, {
 *   create: ({ input, keys }) => [
 *     keys.list(),
 *     authInvalidations.session({}),
 *   ],
 * })
 * ```
 *
 * 4. **Manual query key invalidation** - Use raw query keys when needed:
 * ```typescript
 * const inviteInvalidations = defineInvalidations(inviteEndpoints, {
 *   accept: ({ input, keys }) => [
 *     keys.accept(),
 *     ['project'],
 *     ['user', input.userId],
 *   ],
 * })
 * ```
 *
 * **Usage in hooks:**
 * ```typescript
 * const enhancedAuth = wrapWithInvalidations(authEndpoints, authInvalidations)
 *
 * export function useSignIn() {
 *   return useMutation(
 *     authEndpoints.signIn.mutationOptions({
 *       onSuccess: enhancedAuth.signIn.withInvalidationOnSuccess()
 *     })
 *   )
 * }
 * ```
 */
export function defineInvalidations<
    TRecord extends Record<string, unknown>,
    TConfig extends InvalidationConfig<TRecord>,
>(
    record: TRecord,
    config: TConfig
): CallableInvalidationConfig<TRecord, TConfig> {
    const keys = getKeysRetrieval(record)

    // ─── Detect graph mode: check if any config function uses `invalidations` ──
    const hasGraphRefs = Object.values(config).some((fn: unknown) => {
        if (typeof fn !== 'function') return false
        return fn.toString().includes('invalidations')
    })

    // ─── Build reference graph (graph mode only) ─────────────────────────
    let refGraph: Record<string, Set<string>> | undefined
    if (hasGraphRefs) {
        const graph: Record<string, Set<string>> = {}
        refGraph = graph

        for (const mutationName in config) {
            const fn = config[mutationName]
            if (typeof fn !== 'function') continue

            const refDetector = buildInvalidationProxy<TRecord>(
                (name: string) => {
                    ;(graph[name] ??= new Set()).add(mutationName)
                }
            )

            try {
                fn({
                    invalidations: refDetector,
                    keys: buildKeysProxy() as unknown as ExtractKeys<TRecord>,
                    input: buildTruthyInputProxy() as never,
                })
            } catch {
                // Dry-run failures → partial graph is still correct, just less aggressive
            }
        }
    }

    // ─── Create callable functions ────────────────────────────────────────
    const callableConfig: Record<string, unknown> = {}

    for (const key in config) {
        const invalidationFn = config[key]
        if (!invalidationFn) continue

        if (hasGraphRefs && refGraph) {
            // ── Graph mode: capture refs with per-call input and resolve with BFS ──
            callableConfig[key] = (runtimeInput: unknown) => {
                const capturedRefs = new Map<string, InvalidationRef>()
                const invalidations = buildInvalidationProxy<TRecord>(
                    (name: string, refInput?: unknown) => {
                        const ref = invalidationRef(name, refInput)
                        capturedRefs.set(refVisitKey(name, refInput), ref)
                    }
                )

                const items = invalidationFn({
                    invalidations,
                    keys,
                    input: runtimeInput as never,
                })

                const directKeys: QueryKey[] = []
                for (const item of items) {
                    if (isInvalidationRef(item)) {
                        capturedRefs.set(
                            refVisitKey(item.name, item.input),
                            item
                        )
                    } else {
                        directKeys.push(item)
                    }
                }

                const resolvedKeys = resolveLinkedInvalidations(
                    [...capturedRefs.values()],
                    refGraph,
                    keys,
                    config as unknown as Record<
                        keyof TRecord,
                        (ctx: {
                            input: unknown
                            keys: ExtractKeys<TRecord>
                            invalidations: ExtractInvalidations<TRecord>
                        }) => (QueryKey | InvalidationRef)[]
                    >,
                    runtimeInput
                )

                return [...directKeys, ...resolvedKeys]
            }
        } else {
            // ── Standard mode (backward compatible) ──
            callableConfig[key] = (input: unknown) => {
                const dummyInvalidations = buildInvalidationProxy<TRecord>(
                    () => {
                        /* empty */
                    }
                )
                return invalidationFn({
                    input: input as never,
                    keys,
                    invalidations: dummyInvalidations,
                }) as unknown as QueryKey[]
            }
        }
    }

    return callableConfig as CallableInvalidationConfig<TRecord, TConfig>
}

/**
 * Enhanced endpoint with invalidation methods
 */
type EnhancedEndpoint<TEndpoint, TCallableInvalidationFn> = TEndpoint & {
    applyInvalidation: TCallableInvalidationFn extends (
        input: infer I
    ) => QueryKey[]
        ? (
              queryClient: ReturnType<typeof useQueryClient>,
              input: I
          ) => Promise<void>
        : never
    withInvalidationOnSuccess: TEndpoint extends {
        mutationOptions: (...args: never[]) => infer TMutationOptions
    }
        ? TMutationOptions extends { onSuccess?: infer TOnSuccess }
            ? TOnSuccess extends (...args: never[]) => unknown
                ? (callback?: TOnSuccess) => TOnSuccess
                : never
            : never
        : never
}

/**
 * Enhanced endpoints record with invalidation methods
 */
type EnhancedEndpoints<
    TRecord extends Record<string, unknown>,
    TCallableInvalidations,
> = {
    [K in keyof TRecord]: K extends keyof TCallableInvalidations
        ? NonNullable<TCallableInvalidations[K]> extends (
              ...args: never[]
          ) => unknown
            ? EnhancedEndpoint<
                  TRecord[K],
                  NonNullable<TCallableInvalidations[K]>
              >
            : TRecord[K]
        : TRecord[K]
}

/**
 * Wrap endpoints with automatic invalidation methods
 *
 * Enhances each endpoint with:
 * - `applyInvalidation(queryClient, input)`: Manual invalidation call
 * - `withInvalidationOnSuccess(callback?)`: Returns an onSuccess handler with automatic invalidation
 *
 * @param endpoints - Record of ORPC-compatible endpoints
 * @param invalidations - Invalidation configuration
 * @returns Enhanced endpoints with invalidation methods
 *
 * @example
 * ```typescript
 * // Define invalidations
 * const authInvalidations = defineInvalidations(authEndpoints, {
 *   signIn: ({ keys }) => [keys.session()],
 *   signOut: ({ keys }) => [keys.session()],
 * })
 *
 * // Wrap endpoints
 * const enhancedAuth = wrapWithInvalidations(authEndpoints, authInvalidations)
 *
 * // Use with automatic invalidation
 * export function useSignIn() {
 *   return useMutation(
 *     authEndpoints.signIn.mutationOptions({
 *       onSuccess: enhancedAuth.signIn.withInvalidationOnSuccess()
 *     })
 *   )
 * }
 *
 * // Use with custom callback
 * export function useSignIn() {
 *   return useMutation(
 *     authEndpoints.signIn.mutationOptions({
 *       onSuccess: enhancedAuth.signIn.withInvalidationOnSuccess((data, variables) => {
 *         console.log('Sign in successful:', data)
 *       })
 *     })
 *   )
 * }
 *
 * // Manual invalidation (advanced use case)
 * export function useSignIn() {
 *   const queryClient = useQueryClient()
 *   return useMutation(
 *     authEndpoints.signIn.mutationOptions({
 *       onSuccess: (data, input) => {
 *         enhancedAuth.signIn.applyInvalidation(queryClient, input)
 *       }
 *     })
 *   )
 * }
 * ```
 */
export function wrapWithInvalidations<
    TRecord extends Record<string, unknown>,
    TConfig extends InvalidationConfig<TRecord>,
>(
    endpoints: TRecord,
    invalidations: TConfig | CallableInvalidationConfig<TRecord, TConfig>
): EnhancedEndpoints<TRecord, CallableInvalidationConfig<TRecord, TConfig>> {
    const keys = getKeysRetrieval(endpoints)
    const enhanced: Record<string, unknown> = {}

    for (const endpointName in endpoints) {
        const endpoint = endpoints[endpointName]
        // Dynamic index on a generic union — cast is required
        const rawInvalidationFn = (invalidations as Record<string, unknown>)[
            endpointName
        ]

        if (rawInvalidationFn && typeof rawInvalidationFn === 'function') {
            // Check if this is already a callable (1 param) or raw config (expects an object context)
            // A raw config destructures the first parameter (e.g., `({ input, keys })` or `({ invalidations, keys })`)
            const fnString = rawInvalidationFn.toString()
            const isRawConfig = /^\s*\(\s*\{/.test(
                fnString.split('=>')[0] ?? ''
            )

            // Create unified invalidation function that takes just input
            const invalidationFn = isRawConfig
                ? (input: unknown) =>
                      (
                          rawInvalidationFn as (context: {
                              input: unknown
                              keys: ExtractKeys<TRecord>
                          }) => QueryKey[]
                      )({ input, keys })
                : (rawInvalidationFn as (input: unknown) => QueryKey[])

            // Extract input type
            type InputType = Parameters<typeof invalidationFn>[0]

            // Add both invalidation methods
            enhanced[endpointName] = {
                ...(endpoint as object),
                applyInvalidation: async (
                    queryClient: ReturnType<typeof useQueryClient>,
                    input: unknown
                ) => {
                    const keysToInvalidate = invalidationFn(input)

                    for (const queryKey of keysToInvalidate) {
                        await queryClient.invalidateQueries({
                            queryKey: queryKey,
                        })
                    }
                },
                withInvalidationOnSuccess: <
                    TData = unknown,
                    TError = unknown,
                    TOnMutateResult = unknown,
                >(
                    callback?: NonNullable<
                        MutationOptions<
                            TData,
                            TError,
                            InputType,
                            TOnMutateResult
                        >['onSuccess']
                    >
                ): NonNullable<
                    MutationOptions<
                        TData,
                        TError,
                        InputType,
                        TOnMutateResult
                    >['onSuccess']
                > => {
                    return async (data, variables, onMutateResult, context) => {
                        // Schedule the refetches, never await them: pending ends
                        // when the write settles, not when the list catches up
                        // (wave-4/20 §3.1, MF-18). The keys are declared by the
                        // writer; the toast and the spinner do not wait on them.
                        const keysToInvalidate = invalidationFn(variables)

                        for (const queryKey of keysToInvalidate) {
                            void context.client.invalidateQueries({
                                queryKey: queryKey as never,
                            })
                        }

                        // Call user's callback if provided
                        if (callback) {
                            await callback(
                                data,
                                variables,
                                onMutateResult,
                                context
                            )
                        }
                    }
                },
            }
        } else {
            // No invalidation configured, pass through as-is
            enhanced[endpointName] = endpoint
        }
    }

    return enhanced as EnhancedEndpoints<
        TRecord,
        CallableInvalidationConfig<TRecord, TConfig>
    >
}

// ============================================================================
// INTERNAL: Graph-based invalidation helpers
// ============================================================================

/**
 * Build a unique key for a ref visit, combining the endpoint name with its input.
 *
 * Two calls to the same endpoint with different inputs produce different keys,
 * so they are treated as separate graph nodes during BFS resolution.
 */
function refVisitKey(name: string, input?: unknown): string {
    return input !== undefined
        ? `${name}::${JSON.stringify(input)}`
        : `${name}::`
}

/**
 * Tagged object that represents an invalidation reference to another node.
 *
 * When `invalidations.X()` is called inside a `defineInvalidations` config,
 * it returns an `InvalidationRef` that the system tracks to build a dependency graph.
 * The graph is resolved at runtime with cycle detection.
 *
 * The optional `input` carries the per-call input payload so that the same endpoint
 * invoked with different inputs is treated as a distinct graph node.
 */
export interface InvalidationRef {
    readonly __tag: 'invalidation-ref'
    readonly name: string
    readonly input?: unknown
}

/**
 * Type guard to check if a value is an InvalidationRef
 */
export function isInvalidationRef(value: unknown): value is InvalidationRef {
    return (
        typeof value === 'object' &&
        value !== null &&
        '__tag' in value &&
        (value as { __tag: string }).__tag === 'invalidation-ref'
    )
}

/**
 * Create an invalidation reference to a named node with an optional input.
 */
function invalidationRef(name: string, input?: unknown): InvalidationRef {
    return { __tag: 'invalidation-ref', name, input }
}

/**
 * Build an invalidation ref proxy from the record keys.
 *
 * Returns `ExtractInvalidations<TRecord>` so that `invalidations.X()` has
 * the same strongly-typed input signature as `keys.X()`.
 * Captures the call arguments as the ref's `input` for per-input dedup.
 */
function buildInvalidationProxy<TRecord extends Record<string, unknown>>(
    onRef: (name: string, input?: unknown) => void
): ExtractInvalidations<TRecord> {
    return new Proxy<ExtractInvalidations<TRecord>>(
        {} as ExtractInvalidations<TRecord>,
        {
            get:
                (_target, name: string) =>
                (...args: unknown[]) => {
                    const options = args[0] as { input?: unknown } | undefined
                    const refInput = options?.input
                    onRef(name, refInput)
                    return invalidationRef(name, refInput)
                },
        }
    )
}

/**
 * Build a keys proxy that returns sentinel values (for dry-run).
 */
function buildKeysProxy(): Record<string, (...args: unknown[]) => QueryKey> {
    return new Proxy<Record<string, (...args: unknown[]) => QueryKey>>(
        {},
        {
            get: () => () => ['__dry_run__'],
        }
    )
}

/**
 * Build an input proxy that returns truthy for any property access.
 */
function buildTruthyInputProxy(): Record<string, unknown> {
    return new Proxy<Record<string, unknown>>(
        {},
        {
            get: () => true,
            has: () => true,
        }
    )
}

/**
 * Resolve linked invalidations via BFS graph walk with input-aware cycle detection.
 *
 * For each ref (endpoint name + per-call input):
 * 1. Resolve to its query key using the ref's input
 * 2. Find all mutations that reference this endpoint via `invalidations.X()`
 * 3. Call those mutations and collect new refs (with their own inputs)
 * 4. Recurse with deduplication via a visited Set keyed on `{name}::{serializedInput}`
 *
 * This ensures:
 * - Same endpoint + same input → skipped (precise dedup)
 * - Same endpoint + different input → processed separately (distinct query key)
 * - A → B → A (same input) → cycle halted because A+input is already visited
 * - A → B → A (different input) → processed because it's a fresh (A, input) pair
 */
function resolveLinkedInvalidations<TRecord extends Record<string, unknown>>(
    refs: InvalidationRef[],
    refGraph: Record<string, Set<string>>,
    keys: ExtractKeys<TRecord>,
    config: Record<
        keyof TRecord,
        (ctx: {
            input: unknown
            keys: ExtractKeys<TRecord>
            invalidations: ExtractInvalidations<TRecord>
        }) => (QueryKey | InvalidationRef)[]
    >,
    originalInput: unknown
): QueryKey[] {
    const visitedRefs = new Set<string>()
    const resolvedKeys: QueryKey[] = []
    const seenKeys = new Set<string>() // Serialized key dedup
    const queue: { name: string; input?: unknown }[] = refs.map((r) => ({
        name: r.name,
        input: r.input,
    }))

    while (queue.length > 0) {
        const entry = queue.shift()
        if (!entry) break
        const { name: nodeName, input: refInput } = entry
        const visitKey = refVisitKey(nodeName, refInput)
        if (visitedRefs.has(visitKey)) continue
        visitedRefs.add(visitKey)

        // ── Resolve node with its per-call input ──
        const keyFn = (keys as Record<string, unknown>)[nodeName]
        if (typeof keyFn === 'function') {
            const resolvedKey =
                refInput !== undefined
                    ? (keyFn as (...args: unknown[]) => QueryKey)({
                          input: refInput,
                      })
                    : (keyFn as () => QueryKey)()
            const keyStr = JSON.stringify(resolvedKey)
            if (!seenKeys.has(keyStr)) {
                seenKeys.add(keyStr)
                resolvedKeys.push(resolvedKey)
            }
        }

        // ── Find all mutations that reference this endpoint via invalidations.X() ──
        const dependantMutations = refGraph[nodeName]
        if (!dependantMutations || dependantMutations.size === 0) continue

        for (const mutName of dependantMutations) {
            const mutVisitKey = refVisitKey(mutName, originalInput)
            if (visitedRefs.has(mutVisitKey)) continue

            const mutFn = config[mutName]
            if (typeof mutFn !== 'function') continue

            // Call the mutation's invalidation function with a proxy that captures
            // per-call inputs
            const capturedRefs = new Array<InvalidationRef>()

            const mutInvalidations = buildInvalidationProxy<TRecord>(
                (name: string, callInput?: unknown) => {
                    const ref = invalidationRef(name, callInput)
                    capturedRefs.push(ref)
                }
            )

            let mutItems: (QueryKey | InvalidationRef)[]
            try {
                mutItems = mutFn({
                    invalidations: mutInvalidations,
                    keys,
                    input: originalInput,
                })
            } catch {
                continue // Skip this mutation if it fails
            }

            // Process mutation's items: add direct keys, enqueue new refs
            for (const item of mutItems) {
                if (isInvalidationRef(item)) {
                    const itemVisitKey = refVisitKey(item.name, item.input)
                    // Only push if this (name, input) pair hasn't been visited or queued
                    if (!visitedRefs.has(itemVisitKey)) {
                        queue.push({ name: item.name, input: item.input })
                    }
                } else {
                    const key = item
                    const keyStr = JSON.stringify(key)
                    if (!seenKeys.has(keyStr)) {
                        seenKeys.add(keyStr)
                        resolvedKeys.push(key)
                    }
                }
            }

            // Enqueue newly discovered refs from proxy captures
            for (const ref of capturedRefs) {
                const refVisitKey_ = refVisitKey(ref.name, ref.input)
                if (!visitedRefs.has(refVisitKey_)) {
                    queue.push({ name: ref.name, input: ref.input })
                }
            }
        }
    }

    return resolvedKeys
}

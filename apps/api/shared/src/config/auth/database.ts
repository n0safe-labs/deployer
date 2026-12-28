/**
 * The Promise-awaitable Drizzle database shape for the auth boundary.
 *
 * Better Auth's `drizzleAdapter` and the hooks wired directly into it (audit
 * sink, step-up sink/guard, SSO loader, session-token credential reader,
 * authz-epoch reader/bumper) `await` every Drizzle query builder. Production
 * uses `awaitableAuthDatabase(globalDatabase)`: a thenable facade over the ONE
 * Effect Drizzle handle, where every awaited builder runs through the Effect
 * pool via `runPromiseUnwrapped`. The facade is the ONLY Promise seam; queries
 * still execute on the app's Effect `GlobalDatabase` handle.
 *
 * `AuthDatabase` aliases the Better Auth drizzle adapter's database type: this
 * boundary is only ever the `awaitableAuthDatabase` facade over the Effect
 * handle, never a standalone Promise-based pool.
 */
import { Effect } from 'effect'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import type { GlobalDatabase } from '../../core/modules/database/global/global-database/global-database.service'
import type { BetterAuthDatabase } from '@deployer/auth/server'

export type AuthDatabase = BetterAuthDatabase

const isObject = (value: unknown): value is object =>
    (typeof value === 'object' && value !== null) || typeof value === 'function'

/**
 * A non-Effect intermediate query builder (select/insert/update/relational
 * builder before its terminal method) still needs its chain methods wrapped so
 * the builder it eventually returns is thenable. Plain values (`_`, `$client`,
 * schema/table objects, SQL fragments) stay unwrapped.
 */
const looksLikeBuilder = (value: object): boolean => {
    const candidate = value as Record<string, unknown>
    return (
        typeof candidate['from'] === 'function' ||
        typeof candidate['values'] === 'function' ||
        typeof candidate['set'] === 'function' ||
        typeof candidate['where'] === 'function' ||
        typeof candidate['findFirst'] === 'function' ||
        typeof candidate['findMany'] === 'function' ||
        (typeof candidate['select'] === 'function' &&
            typeof candidate['insert'] === 'function')
    )
}

const unsupportedTransaction = (): never => {
    throw new Error(
        'AuthDatabase.transaction callbacks are unsupported: Better Auth drizzleAdapter transaction remains disabled; every query runs directly on the Effect database handle'
    )
}

/**
 * Wrap an Effect Drizzle handle in a thenable Promise facade for Better Auth.
 *
 * Builder methods chain and return wrapped builders. Reading `then` /
 * `catch` / `finally` on an Effect-backed builder runs its Effect once through
 * `runPromiseUnwrapped`, rejecting with the original failure. Relational
 * `query.<model>.findFirst/findMany(...)` builders are wrapped the same way.
 * `transaction` is intentionally unsupported: the drizzle adapter leaves
 * `transaction: false`, and a Promise transaction callback cannot bridge the
 * Effect transaction without a scope-aware adapter we do not enable.
 */
export const awaitableAuthDatabase = (database: GlobalDatabase): AuthDatabase => {
    const wrappers = new WeakMap<object, object>()

    function wrapResult(value: unknown): unknown {
        if (!isObject(value)) return value
        const existing = wrappers.get(value)
        if (existing !== undefined) return existing
        if (Effect.isEffect(value) || looksLikeBuilder(value)) {
            return wrapBuilder(value)
        }
        return value
    }

    function wrapBuilder(target: object): object {
        const cached = wrappers.get(target)
        if (cached !== undefined) return cached

        const effectful = Effect.isEffect(target)
        const effect = target as unknown as Effect.Effect<
            unknown,
            unknown,
            never
        >
        let running: Promise<unknown> | undefined
        const run = (): Promise<unknown> => {
            running ??= runPromiseUnwrapped(effect)
            return running
        }

        const wrapped = new Proxy(target, {
            get(t, prop) {
                if (prop === 'then') {
                    if (!effectful) return undefined
                    return (
                        onFulfilled?: (value: unknown) => unknown,
                        onRejected?: (reason: unknown) => unknown
                    ) => run().then(onFulfilled, onRejected)
                }
                if (prop === 'catch') {
                    if (!effectful) return undefined
                    return (onRejected?: (reason: unknown) => unknown) =>
                        run().catch(onRejected)
                }
                if (prop === 'finally') {
                    if (!effectful) return undefined
                    return (onFinally?: () => void) => run().finally(onFinally)
                }

                const value: unknown = Reflect.get(t, prop, t)
                if (typeof value !== 'function') return value
                return (...args: unknown[]): unknown => {
                    const result: unknown = Reflect.apply(value, t, args)
                    return wrapResult(result)
                }
            },
        })
        wrappers.set(target, wrapped)
        wrappers.set(wrapped, wrapped)
        return wrapped
    }

    const query = (database as unknown as { readonly query?: unknown }).query
    const wrappedQuery = isObject(query)
        ? new Proxy(query, {
              get(t, prop) {
                  if (prop === 'then') return undefined
                  const value: unknown = Reflect.get(t, prop, t)
                  if (typeof value === 'function') {
                      return (...args: unknown[]): unknown =>
                          wrapResult(Reflect.apply(value, t, args))
                  }
                  return wrapResult(value)
              },
          })
        : query

    return new Proxy(database, {
        get(t, prop) {
            if (prop === 'then') return undefined
            if (prop === 'transaction') return unsupportedTransaction
            if (prop === 'query') return wrappedQuery
            if (prop === '_' || prop === '$client') {
                return Reflect.get(t, prop, t)
            }

            const value: unknown = Reflect.get(t, prop, t)
            if (typeof value !== 'function') return value
            return (...args: unknown[]): unknown => {
                const result: unknown = Reflect.apply(value, t, args)
                return wrapResult(result)
            }
        },
    }) as unknown as AuthDatabase
}

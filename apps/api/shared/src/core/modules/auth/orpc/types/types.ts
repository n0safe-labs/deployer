import { AppError } from '@n0safe-labs/errors'

import type { Auth } from '../../../../../auth'
import type { SessionUserWithRole } from '../../utils/auth-utils'

/**
 * Brand symbol for authenticated context
 */
declare const AuthenticatedBrand: unique symbol

/**
 * Minimal ORPC context requiring only auth utilities.
 * Use this for middlewares that only need auth context (most access control).
 */
export type ORPCContextWithAuthOnly<TLoggedIn extends boolean = boolean> = {
    auth: ORPCAuthContext<TLoggedIn>
    [key: string]: unknown
    [key: symbol]: unknown
}

/**
 * Full ORPC context with request and auth utilities.
 * Use this for middlewares that need access to the raw request.
 */
export type ORPCContextWithAuth<TLoggedIn extends boolean = boolean> = {
    request: Request
    [key: string]: unknown
    [key: symbol]: unknown
} & ORPCContextWithAuthOnly<TLoggedIn>

/**
 * Auth context available in ORPC handlers
 *
 * For access control, use plugin-based middlewares:
 * - `adminMiddlewares.requireRole(roles)` - Require specific admin role(s)
 * - `adminMiddlewares.requirePermission(permission)` - Require specific permission
 *
 * @template TLoggedIn - Whether user is logged in (boolean by default, true for authenticated contexts)
 */
export type ORPCAuthContext<TLoggedIn extends boolean = boolean> = {
    /** Whether user is authenticated */
    readonly isLoggedIn: TLoggedIn

    /** User session (null if not authenticated) */
    readonly session: TLoggedIn extends true
        ? Auth['$Infer']['Session']['session']
        : TLoggedIn extends false
          ? null
          : Auth['$Infer']['Session']['session'] | null

    /** User object (null if not authenticated) */
    readonly user: TLoggedIn extends true
        ? SessionUserWithRole
        : TLoggedIn extends false
          ? null
          : SessionUserWithRole | null

    /**
     * Require authentication - throws if user is not logged in
     *
     * Use this for programmatic auth checks in handlers when you need to
     * ensure authentication after some business logic.
     *
     * @throws ORPCError with UNAUTHORIZED code if not authenticated
     * @returns Object with non-null session and user
     */
    requireAuth(): {
        session: NonNullable<ORPCAuthContext<true>['session']>
        user: NonNullable<ORPCAuthContext<true>['user']>
    }

    /** Internal brand for type narrowing (not accessible at runtime) */
    [AuthenticatedBrand]?: TLoggedIn extends true ? true : boolean
}

/**
 * Authenticated auth context type (guaranteed non-null user and session)
 * This is the type after requireAuth() middleware has been applied
 */
export type ORPCAuthenticatedContext = {
    /** Internal brand for type narrowing */
    [AuthenticatedBrand]: true
} & ORPCAuthContext<true>

/**
 * Type assertion helper for authenticated context.
 *
 * Call this after you have verified `auth.isLoggedIn` at runtime to
 * narrow the type to `ORPCAuthenticatedContext` (which guarantees
 * non-null `session` and `user`).
 *
 * This is a **trusted narrowing** — the `as` cast is unavoidable here
 * because TypeScript can't track the conditional mapped types through
 * runtime checks. We encapsulate it in a single exported function
 * rather than scattering `as ORPCAuthenticatedContext` at every call
 * site.
 *
 * @example
 * ```ts
 * .handler(({ context }) => {
 *   const auth = assertAuthenticated(context.auth);
 *   const userId = auth.user.id; // No null check needed
 * })
 * ```
 */
export function assertAuthenticated(
    auth: ORPCAuthContext
): ORPCAuthenticatedContext {
    if (!auth.isLoggedIn || !auth.session || !auth.user) {
        throw new AppError(
            'Auth context is not authenticated',
            'INTERNAL_ERROR'
        )
    }
    return auth as ORPCAuthenticatedContext
}

/**
 * Brand symbol for the auth middleware chain.
 * `requireAuth()` checks for this symbol to verify that `authMiddleware`
 * was called before it in the middleware chain.
 */
export declare const AUTH_MIDDLEWARE_BRAND: unique symbol

/**
 * Runtime value of the auth middleware brand.
 * Set by authMiddleware, checked by requireAuth.
 */
export const AUTH_MIDDLEWARE_BRAND_VALUE = Symbol('orpc.auth-middleware')

/**
 * Context with the auth middleware brand applied.
 * Used as the output type of authMiddleware and the input type of requireAuth().
 */
export type ORPCContextWithAuthBrand = {
    readonly [AUTH_MIDDLEWARE_BRAND]: typeof AUTH_MIDDLEWARE_BRAND
} & ORPCContextWithAuthOnly

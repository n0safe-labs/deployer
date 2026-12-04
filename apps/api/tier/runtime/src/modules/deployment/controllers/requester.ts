import { ORPCError } from '@orpc/client'

import type { PlatformRole } from '@deployer/auth'

/** The roles the deployment-control procedures accept as a platform operator. */
export const DEPLOYMENT_CONTROL_PLATFORM_ROLES: readonly PlatformRole[] = [
    'superAdmin',
    'admin',
    'operator',
]

/**
 * The authenticated caller of a Promise handler.
 *
 * `requireAuth()` has already refused a caller without a session; this restates it
 * for the type system, because the `procedure()` wrapper does not carry that
 * middleware's narrowing the way `implement()` did.
 */
export function callerId(context: {
    readonly auth: { readonly user: { readonly id: string } | null }
}): string {
    if (context.auth.user === null)
        throw new ORPCError('UNAUTHORIZED', {
            message: 'Authentication required',
        })
    return context.auth.user.id
}

/** The platform role on the session, or null when the caller has none of the control roles. */
export function platformRoleOf(context: unknown): PlatformRole | null {
    const authContext =
        context && typeof context === 'object' && 'auth' in context
            ? (context as { auth?: { user?: { role?: unknown } | null } }).auth
            : undefined

    const role = authContext?.user?.role
    return typeof role === 'string' &&
        DEPLOYMENT_CONTROL_PLATFORM_ROLES.includes(role as PlatformRole)
        ? (role as PlatformRole)
        : null
}

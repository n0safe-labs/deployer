/**
 * What a contract PROMISES versus what a controller actually SERVES.
 *
 * ── WHY THIS IS SHARED AND NOT LOCAL TO THE BFF ─────────────────────────────
 * The BFF composes every service's contract, so the composed router is the public
 * promise. Each service serves its own share of it. A guard for either half needs the
 * same two walks — the contract's routes and the controller's Nest metadata — and a
 * copy per app is how the two definitions of "a route" drift apart.
 *
 * ── WHY METADATA, NOT A BOOTED SERVER ───────────────────────────────────────
 * `@Implement(procedure)` applies the Nest route decorator, so the path and method a
 * controller will answer are already recorded on the method before any module is built.
 * Reading them is enough to compare surfaces; booting the app adds a database and a
 * listening socket to a check that is about neither.
 */
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'

/** One `METHOD /path`, with every parameter erased to `{}`. */
export type ContractRoute = {
    /** The dotted procedure name, for a readable failure. */
    readonly name: string
    readonly method: string
    /** Full path, prefix included, parameters erased. */
    readonly path: string
}

type OpenApiMeta = {
    readonly prefix?: string
    readonly path?: string
    readonly method?: string
}

/** `/a/{id}/b` and `/a/:id/b` are the same route; trailing slashes are not routes. */
export function normalizeRoutePath(path: string): string {
    const normalized = path
        .replace(/\{[^}]+\}/g, '{}')
        .replace(/:[A-Za-z0-9_]+/g, '{}')
        .replace(/\/+/g, '/')
        .replace(/\/$/, '')
    return normalized.startsWith('/') ? normalized : `/${normalized}`
}

/** `METHOD /path`, the key both sides are compared on. */
export function routeKey(route: ContractRoute): string {
    return `${route.method} ${normalizeRoutePath(route.path)}`
}

/**
 * Every route a composed oRPC contract declares.
 *
 * The OpenAPI metadata lives on each procedure (`path`, `method`) and, for the namespace
 * prefix, on the router that mounts it. A walk has to CARRY the prefix down, or `/user` +
 * `list` becomes `GET list`.
 */
export function collectContractRoutes(
    node: unknown,
    prefix = '',
    trail: readonly string[] = [],
    seen = new Set<unknown>()
): ContractRoute[] {
    if (
        node === null ||
        (typeof node !== 'object' && typeof node !== 'function') ||
        seen.has(node)
    )
        return []
    seen.add(node)

    const meta = (
        node as { '~orpc'?: { meta?: { '~openapi'?: OpenApiMeta } } }
    )['~orpc']?.meta?.['~openapi']
    const effectivePrefix = meta?.prefix ?? prefix

    if (meta?.method !== undefined) {
        return [
            {
                name: trail.join('.'),
                method: meta.method,
                path: `${effectivePrefix}${meta.path ?? ''}`,
            },
        ]
    }

    return Object.entries(node).flatMap(([key, child]) =>
        key === '~orpc'
            ? []
            : collectContractRoutes(
                  child,
                  effectivePrefix,
                  [...trail, key],
                  seen
              )
    )
}

/** `@nestjs/common`'s `RequestMethod`, by its numeric value. */
const HTTP_METHODS = [
    'GET',
    'POST',
    'PUT',
    'DELETE',
    'PATCH',
    'ALL',
    'OPTIONS',
    'HEAD',
    'SEARCH',
] as const

type ControllerClass = { readonly prototype: object }

/**
 * Every route a controller class will answer, read from Nest's own metadata.
 *
 * A method with no path metadata is not a route (a private helper), so it is skipped
 * rather than counted — the surface is what HTTP exposes, not what the class declares.
 */
export function collectControllerRoutes(
    controllers: readonly ControllerClass[]
): ContractRoute[] {
    const routes: ContractRoute[] = []

    for (const controller of controllers) {
        // The controller-level prefix is metadata on the CLASS; Nest concatenates it.
        // Reading only the method path turns `/bff/dashboard/overview` into
        // `/dashboard/overview` and every comparison fails for the wrong reason.
        const classPath: unknown = Reflect.getMetadata(
            PATH_METADATA,
            controller
        )
        const prefix = typeof classPath === 'string' ? classPath : ''

        for (const key of Object.getOwnPropertyNames(controller.prototype)) {
            if (key === 'constructor') continue
            const handler = (controller.prototype as Record<string, unknown>)[
                key
            ]
            if (typeof handler !== 'function') continue

            const path: unknown = Reflect.getMetadata(PATH_METADATA, handler)
            const method: unknown = Reflect.getMetadata(
                METHOD_METADATA,
                handler
            )
            if (typeof path !== 'string' || typeof method !== 'number') continue

            routes.push({
                name: `${(controller as { name?: string }).name ?? 'Controller'}.${key}`,
                method: HTTP_METHODS[method] ?? String(method),
                path: `${prefix}/${path}`,
            })
        }
    }

    return routes
}

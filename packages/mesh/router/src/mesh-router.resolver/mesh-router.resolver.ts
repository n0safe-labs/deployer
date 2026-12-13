import { Context } from 'effect'

import {
    isMeshController,
    MeshController,
    type MeshProcedureMeta,
} from '../mesh-controller/mesh-controller'

import type { MeshRouter, MeshRouterBuildOptions } from '../mesh-router.options'

export type MeshRouters = {
    /** Served on the peer door: every contract group except `node`. */
    readonly peer: MeshRouter
    /**
     * Served on the local service door: only the procedures the module allowlists (`serviceProcedures`), so a service on
     * the node cannot rotate the credential, issue a join token or configure the node. Without an allowlist it is the full
     * local router, which is the pre-split behaviour.
     */
    readonly node: MeshRouter
    /** Served on the local admin door: every procedure the agent serves locally (the service ones plus the admin-only). */
    readonly admin: MeshRouter
}

/** What the resolver does: build the routers once, from the host's discovery entries plus the app's contract. */
export type MeshRouterResolverShape = {
    readonly resolve: () => MeshRouters
}

/**
 * The discovered classes the routers are built from, as plain data.
 *
 * A host adapter (the Nest module, the node agent) reads its framework's discovery once per `resolve()` — hence the
 * thunk on the resolver: discovery is deferred until the routers are actually built, not when the resolver is
 * constructed. `controllers` are the classes registered as controllers, each with the instance the host created for it
 * and whether that instance is a singleton; `providers` are the classes registered as providers, reduced to the name
 * and the mesh marker the refusal below needs.
 */
export type MeshRouterEntries = {
    readonly controllers: readonly {
        readonly metatype: unknown
        readonly instance: unknown
        readonly singleton: boolean
    }[]
    readonly providers: readonly {
        readonly name: string
        readonly isMeshController: boolean
    }[]
}

/**
 * The implementation the tag's `live` points at.
 *
 * A named class declared before the tag: the static initializer runs when the
 * tag class is defined, so the implementation must already exist.
 */
class MeshRouterResolverImpl implements MeshRouterResolverShape {
    constructor(
        private readonly deps: {
            readonly entries: () => MeshRouterEntries
            readonly options: MeshRouterBuildOptions
        }
    ) {}

    resolve(): MeshRouters {
        return buildMeshRouters(this.deps.entries(), this.deps.options)
    }
}

/**
 * The service AND its implementation, in one class.
 *
 * `MeshRouterResolver` is a `Context.Service` (the declaration); `static live` is the implementation class, built from
 * a thunk that supplies the discovery entries and the build options. There is no `@Injectable` class to instantiate
 * and no method injected through a constructor: a host provides the tag with `useFactory: () => new
 * MeshRouterResolver.live({ entries, options })`, and every consumer injects the tag and calls `resolve()` once at
 * boot.
 */
export class MeshRouterResolver extends Context.Service<
    MeshRouterResolver,
    MeshRouterResolverShape
>()('mesh/RouterResolver') {
    static readonly live = MeshRouterResolverImpl
}

/**
 * Builds the three mesh routers from the classes that extend `MeshController`.
 *
 * Only controllers are read. A mesh procedure class is delivered in `entries.controllers` precisely so the
 * endpoint-requirement audit sees it like any other controller: the `R` of every method named in its
 * `static procedures` is checked at the root by `assertRequirementsMet`. Each declared method is called once to obtain
 * its procedure, and the result is placed at `router[door][group][key]`. Every contract procedure must then be
 * reachable, or the boot fails naming it.
 */
export function buildMeshRouters(
    entries: MeshRouterEntries,
    options: MeshRouterBuildOptions
): MeshRouters {
    const peer: MeshRouter = {}
    const node: MeshRouter = {}
    const seen = new Set<string>()
    const read = new Set<unknown>()

    // A mesh procedure class must be a CONTROLLER (and not a provider): that is what puts its methods' requirements
    // under `assertRequirementsMet`. Declaring one as a provider is a boot error, not a silent gap in the gate.
    for (const provider of entries.providers) {
        if (provider.isMeshController) {
            throw new Error(
                `${provider.name} extends MeshController but is a provider; declare it in this module's "controllers" (without @Implement) so the requirement gate audits it`
            )
        }
    }

    for (const entry of entries.controllers) {
        const metatype = entry.metatype
        if (!isMeshController(metatype)) continue
        if (read.has(metatype)) continue
        read.add(metatype)

        const name = controllerName(metatype)
        if (
            !entry.singleton ||
            entry.instance === null ||
            entry.instance === undefined
        ) {
            throw new Error(
                `${name} extends MeshController but is not a singleton controller: a mesh procedure class holds no request state`
            )
        }

        const router = (meta: MeshProcedureMeta) =>
            meta.door === 'peer' ? peer : node
        const instance = entry.instance as Record<string, unknown>
        const declared = (metatype as typeof MeshController).procedures
        if (Object.keys(declared).length === 0) {
            throw new Error(
                `${name} extends MeshController but declares no procedures: add static readonly procedures = declareProcedures({ … })`
            )
        }
        for (const [method, meta] of Object.entries(declared)) {
            place(
                instance,
                name,
                method,
                { ...meta, key: meta.key ?? method },
                router(meta),
                seen
            )
        }
    }

    const localRouter: MeshRouter = { ...peer }
    for (const [group, procedures] of Object.entries(node)) {
        const collided = Object.keys(procedures).filter(
            (key) => localRouter[group]?.[key] !== undefined
        )
        if (collided.length > 0) {
            throw new Error(
                `The node door redeclares ${collided.map((key) => `${group}.${key}`).join(', ')}: a node procedure cannot shadow a peer one`
            )
        }
        localRouter[group] = { ...localRouter[group], ...procedures }
    }

    validate(localRouter, options, 'admin', [])
    validate(peer, options, 'peer', ['node'])

    return {
        peer,
        node: serviceRouter(localRouter, options),
        admin: localRouter,
    }
}

/** The class name a boot error names, for a metatype the host handed over as unknown. */
function controllerName(metatype: unknown): string {
    if (typeof metatype === 'function' && 'name' in metatype) {
        const name = (metatype as { readonly name?: unknown }).name
        if (typeof name === 'string' && name !== '') return name
    }
    return String(metatype)
}

/**
 * The service door: the allowlisted local procedures, and nothing else. An id that the agent does not serve is a boot
 * error — a typo would otherwise leave a caller with a door that answers NOT_FOUND at runtime.
 */
function serviceRouter(
    local: MeshRouter,
    options: MeshRouterBuildOptions
): MeshRouter {
    const allowed = options.serviceProcedures
    if (allowed === undefined) return local
    const service: MeshRouter = {}
    for (const id of allowed) {
        const separator = id.indexOf('.')
        const group = id.slice(0, separator)
        const key = id.slice(separator + 1)
        const procedure = separator === -1 ? undefined : local[group]?.[key]
        if (procedure === undefined) {
            throw new Error(
                `serviceProcedures names ${id}, which no MeshController declares: list "group.key" of a procedure in a class's static procedures`
            )
        }
        service[group] = { ...service[group], [key]: procedure }
    }
    return service
}

/** Calls the method once and stores the procedure it returns, refusing a key served twice. */
function place(
    instance: Record<string, unknown>,
    className: string,
    method: string,
    meta: MeshProcedureMeta,
    router: MeshRouter,
    seen: Set<string>
): void {
    const key = meta.key ?? method
    const id = `${meta.door}/${meta.group}/${key}`
    if (seen.has(id))
        throw new Error(
            `The mesh transport serves ${id} twice: check ${className}.${method}`
        )
    seen.add(id)

    const procedure = instance[method]
    if (typeof procedure !== 'function') {
        throw new Error(
            `${className}.${method} is declared in static procedures but is not a method`
        )
    }
    const group = router[meta.group] ?? {}
    router[meta.group] = group
    group[key] = (procedure as () => unknown).call(instance)
}

/**
 * A procedure declared in the contract but absent from a router is unreachable, and nothing says so at runtime: fail at
 * boot with its door and name.
 */
function validate(
    router: MeshRouter,
    options: MeshRouterBuildOptions,
    door: string,
    skip: readonly string[]
): void {
    const contract = options.contract as Record<string, unknown>
    for (const [group, procedures] of Object.entries(contract)) {
        if (
            skip.includes(group) ||
            typeof procedures !== 'object' ||
            procedures === null
        )
            continue
        const served = router[group]
        const missing = Object.keys(procedures).filter(
            (key) => typeof served?.[key] !== 'object'
        )
        if (missing.length === 0) continue
        throw new Error(
            `The ${door} door serves no ${missing.map((key) => `${group}.${key}`).join(', ')}: declare it in the static procedures of a MeshController class listed in this module's "controllers"`
        )
    }
}

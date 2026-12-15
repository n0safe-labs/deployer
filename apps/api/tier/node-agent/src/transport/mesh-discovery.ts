import { isMeshController, type MeshRouterEntries } from '@deployer/mesh-router'

import type { DiscoveryService } from '@nestjs/core'


/**
 * The Nest discovery behind the mesh routers, as the entries thunk the resolver reads.
 *
 * This is the discovery half of the former nest mesh package's resolver, moved into the app that owns Nest: only
 * controllers whose metatype extends `MeshController` are handed over, each with the instance Nest created for it and
 * whether its dependency tree is static (`singleton` — the core refuses a non-singleton or uninstantiated one, by
 * name). Providers are enumerated whole but reduced to `{ name, isMeshController }`, which is all the core's
 * provider refusal needs.
 *
 * The thunk defers every read until it is invoked — `resolve()`, at bootstrap — never at module-construction time,
 * so the wrappers it maps are the ones Nest has fully instantiated by then.
 */
export function meshEntries(
    discovery: DiscoveryService
): () => MeshRouterEntries {
    return () => ({
        controllers: discovery
            .getControllers()
            .filter((wrapper) => isMeshController(wrapper.metatype))
            .map((wrapper) => ({
                metatype: wrapper.metatype as unknown,
                instance: wrapper.instance as unknown,
                singleton: wrapper.isDependencyTreeStatic(),
            })),
        providers: discovery.getProviders().map((wrapper) => ({
            name: metatypeName(wrapper.metatype),
            isMeshController: isMeshController(wrapper.metatype),
        })),
    })
}

/** The class name a provider refusal names, for a metatype Nest may not have given a class at all. */
function metatypeName(metatype: unknown): string {
    if (typeof metatype === 'function') {
        const name = (metatype as { readonly name?: unknown }).name
        if (typeof name === 'string') return name
    }
    return 'unknown'
}
